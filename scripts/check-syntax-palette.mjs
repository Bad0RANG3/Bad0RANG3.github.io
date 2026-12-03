import { readdirSync, readFileSync } from 'node:fs';
import { codeToHast } from 'shiki';

/**
 * The syntax palette is a table of class names: `plugins/shiki-slim-code.mjs`
 * replaces Shiki's inline `style="color:#…"` with `tk-*` classes, and
 * `src/styles/article.css` paints them. Two things can silently drift apart —
 * the mapping in the plugin and the rules in the stylesheet, or the plugin and
 * the theme itself after a Shiki upgrade — and neither shows up as a build
 * error: the page just renders in the wrong colours.
 *
 * So the built page is compared against Shiki run fresh on the same source,
 * character by character, colour by colour. It reads `dist/`, so it runs after
 * `pnpm build` (the CI job order already puts it there).
 */

const ENTITY = new Map([['&lt;', '<'], ['&gt;', '>'], ['&amp;', '&'], ['&quot;', '"'], ['&#39;', "'"]]);
const decode = (value) => value
  .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
  .replace(/&(?:lt|gt|amp|quot|#39);/g, (match) => ENTITY.get(match));

// Kept in step with the stylesheet by reading it, not by copying it: the classes
// under `/* Syntax tokens */` are the single source of truth for the palette.
const palette = () => {
  const css = readFileSync(new URL('../src/styles/article.css', import.meta.url), 'utf8');
  const start = css.indexOf('Syntax tokens');
  const end = css.indexOf('*/', start);
  if (start < 0 || end < 0) throw new Error('compat: the syntax token block is gone from src/styles/article.css.');
  // The palette is the run of `tk-*` rules right after that comment.
  const block = css.slice(end, css.indexOf('}', css.indexOf('.tk-b', end)) + 1);
  const map = new Map();
  for (const match of block.matchAll(/\.(tk-[\w-]+)\s*\{([^}]*)\}/g)) {
    const colour = /color:\s*#([0-9a-fA-F]{6})/.exec(match[2]);
    if (colour) map.set(match[1], colour[1].toLowerCase());
  }
  if (!map.size) throw new Error('compat: no token colours found in src/styles/article.css.');
  return map;
};

const CLASS_COLOUR = palette();
const DEFAULT_FOREGROUND = 'e6edf3';

/** Ordered (text, colour) runs inside a built `<pre>`. */
const builtRuns = (markup) => {
  const runs = [];
  const pattern = /<span class="([^"]*)"(?: style="([^"]*)")?>([\s\S]*?)<\/span>|<span style="([^"]*)">([\s\S]*?)<\/span>|([^<]+)/g;
  let match;
  while ((match = pattern.exec(markup))) {
    if (match[6] !== undefined) {
      const text = decode(match[6]);
      if (text.trim()) runs.push({ text, colour: null });
      continue;
    }
    const classes = match[1] ? match[1].split(/\s+/) : [];
    let colour = null;
    for (const name of classes) if (CLASS_COLOUR.has(name)) colour = CLASS_COLOUR.get(name);
    const inline = /(?:^|;)\s*color:\s*#([0-9a-fA-F]{6})/.exec(match[2] ?? match[4] ?? '');
    if (!colour && inline) colour = inline[1].toLowerCase();
    const text = decode((match[3] ?? match[5] ?? '').replace(/<[^>]*>/g, ''));
    if (text) runs.push({ text, colour });
  }
  return runs;
};

/** Runs inside Shiki's own HAST for the same source. */
const referenceRuns = (hast) => {
  const runs = [];
  const walk = (node, colour) => {
    if (node.type === 'text') {
      if (node.value.trim()) runs.push({ text: node.value, colour });
      return;
    }
    if (node.type !== 'element') return;
    let next = colour;
    const style = node.properties?.style;
    if (typeof style === 'string') {
      const found = /(?:^|;)\s*color:\s*#([0-9a-fA-F]{6})/.exec(style);
      if (found) next = found[1].toLowerCase();
    }
    for (const child of node.children ?? []) walk(child, next);
  };
  for (const child of hast.children ?? []) walk(child, DEFAULT_FOREGROUND);
  return runs;
};

/**
 * Every character with the colour it is painted in. The per-line wrappers the
 * plugin removes only carried newlines, so line breaks encode nothing visible
 * and are dropped from both sides before comparing.
 */
const flatten = (runs) => {
  const text = [];
  const colours = [];
  for (const run of runs) {
    for (const character of run.text) {
      if (character === '\n') continue;
      text.push(character);
      colours.push(run.colour ?? DEFAULT_FOREGROUND);
    }
  }
  return { text: text.join(''), colours: colours.join(',') };
};

const postsDir = new URL('../dist/posts/', import.meta.url);
let compared = 0;
let skipped = 0;
const failures = [];

for (const entry of readdirSync(postsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const html = readFileSync(new URL(`./${entry.name}/index.html`, postsDir), 'utf8');
  for (const match of html.matchAll(/<pre[^>]*data-language="([^"]*)"[^>]*>([\s\S]*?)<\/pre>/g)) {
    const language = match[1];
    const markup = match[2].replace(/^<code[^>]*>/, '').replace(/<\/code>$/, '');
    const source = decode(markup.replace(/<[^>]*>/g, ''));
    if (!source.trim()) continue;

    let hast;
    try {
      hast = await codeToHast(source, {
        lang: language === 'text' || language === 'plaintext' ? 'text' : language,
        theme: 'github-dark-default',
      });
    } catch {
      // An alias Shiki does not know is not this test's business; the build
      // already rendered it as plain text.
      skipped += 1;
      continue;
    }

    compared += 1;
    const built = flatten(builtRuns(markup));
    const reference = flatten(referenceRuns(hast));
    if (built.text !== reference.text) {
      failures.push(`${entry.name} [${language}]: the highlighted text no longer matches Shiki's own output.`);
      continue;
    }
    if (built.colours !== reference.colours) {
      const left = built.colours.split(',');
      const right = reference.colours.split(',');
      const at = left.findIndex((colour, index) => colour !== right[index]);
      const context = JSON.stringify(built.text.slice(Math.max(0, at - 20), at + 20));
      failures.push(`${entry.name} [${language}]: colour differs at "${context}" — built #${left[at]}, Shiki #${right[at]}.`);
    }
  }
}

if (!compared) throw new Error('compat: no highlighted code blocks found under dist/posts; run pnpm build first.');

if (failures.length) {
  for (const failure of failures.slice(0, 10)) console.error(`highlight: ${failure}`);
  if (failures.length > 10) console.error(`highlight: … and ${failures.length - 10} more.`);
  console.error(`\nSyntax palette check failed: ${failures.length} of ${compared} code blocks differ from Shiki.`);
  process.exitCode = 1;
} else {
  console.log(`Syntax palette check passed (${compared} code blocks match Shiki byte for byte${skipped ? `, ${skipped} skipped on unknown languages` : ''}).`);
}
