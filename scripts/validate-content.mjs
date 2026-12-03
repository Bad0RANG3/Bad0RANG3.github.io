import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { parseFlags } from './lib/args.mjs';
import { isValidDate } from './lib/content.mjs';
import { walk } from './lib/fs.mjs';
import { fromRoot, rootDir } from './lib/paths.mjs';

const contentDir = fromRoot('src', 'content');
const publicDir = fromRoot('public');
const imageExtensions = new Set(['.avif', '.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp']);
const defaultMaxImageSize = 5 * 1024 * 1024;

function usage() {
  console.log(`
Validate Astro content frontmatter and local Markdown assets.

Usage:
  pnpm validate:content
  pnpm validate:content -- --max-image-size=5242880 [--warn-as-error]

The default local-image limit is 5 MiB.
`);
}

function unquote(value) {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) return trimmed.slice(1, -1).replace(/''/g, "'");
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try { return JSON.parse(trimmed); } catch { return trimmed.slice(1, -1); }
  }
  return trimmed;
}

function parseInlineArray(value) {
  const inner = value.trim().slice(1, -1).trim();
  if (!inner) return [];
  return inner.split(',').map((entry) => unquote(entry));
}

function parseFrontmatter(source) {
  const text = source.replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return { error: 'Frontmatter must begin with a standalone --- line.' };
  const closingIndex = lines.findIndex((line, index) => index > 0 && line === '---');
  if (closingIndex === -1) return { error: 'Frontmatter is missing its closing --- line.' };

  const data = {};
  let activeArray;
  for (let index = 1; index < closingIndex; index += 1) {
    const line = lines[index];
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const itemMatch = line.match(/^\s+-\s+(.*)$/);
    if (itemMatch) {
      if (!activeArray) return { error: `Unexpected list item on frontmatter line ${index + 1}.` };
      data[activeArray].push(unquote(itemMatch[1]));
      continue;
    }
    const fieldMatch = line.match(/^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$/);
    if (!fieldMatch) return { error: `Unsupported frontmatter syntax on line ${index + 1}: ${line}` };
    const [, key, rawValue = ''] = fieldMatch;
    if (Object.hasOwn(data, key)) return { error: `Duplicate frontmatter key "${key}" on line ${index + 1}.` };
    if (!rawValue.trim()) {
      data[key] = [];
      activeArray = key;
    } else {
      data[key] = rawValue.trim().startsWith('[') && rawValue.trim().endsWith(']') ? parseInlineArray(rawValue) : unquote(rawValue);
      activeArray = undefined;
    }
  }
  return { data, body: lines.slice(closingIndex + 1).join('\n') };
}

function asBoolean(value) { return value === true || value === 'true'; }
function isNonEmptyString(value) { return typeof value === 'string' && value.trim().length > 0; }
function collectionId(collection, filename) {
  return path.relative(path.join(contentDir, collection), filename).replace(/\\/g, '/').replace(/\.(md|mdx)$/i, '');
}
function stripTarget(target) { return target.trim().replace(/^<|>$/g, '').split(/[?#]/, 1)[0]; }
function isExternal(target) { return /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target); }
function resolveLocalAsset(target, sourceFile) {
  const cleaned = stripTarget(target);
  if (!cleaned || cleaned.startsWith('#') || isExternal(cleaned) || cleaned.startsWith('data:')) return undefined;
  if (cleaned.startsWith('/')) return path.resolve(publicDir, `.${cleaned}`);
  return path.resolve(path.dirname(sourceFile), cleaned);
}
async function existsAsFile(filename) {
  try { return (await stat(filename)).isFile(); } catch { return false; }
}
function collectMarkdownTargets(source) {
  const targets = [];
  for (const match of source.matchAll(/!\[[^\]]*\]\((<[^>]+>|[^\s)]+)(?:\s+[^)]*)?\)/g)) targets.push({ target: match[1], kind: 'image' });
  for (const match of source.matchAll(/(?<!!)\[[^\]]*\]\((<[^>]+>|[^\s)]+)(?:\s+[^)]*)?\)/g)) targets.push({ target: match[1], kind: 'link' });
  for (const match of source.matchAll(/<img\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1[^>]*>/gi)) targets.push({ target: match[2], kind: 'image' });
  return targets;
}

/**
 * Drops code before assets are resolved: a fenced block or an inline span that
 * documents `![说明](/image.webp)` is showing syntax, not requesting a file, and
 * checking it turned every example in a tutorial into a missing image.
 */
function stripCode(source) {
  return source
    .replace(/^([ \t]*)(```|~~~)[\s\S]*?^\1\2[ \t]*$/gm, '')
    .replace(/`[^`\n]*`/g, '');
}

// Blocks provided by plugins/remark-markdown-components.mjs. Anything else is a
// typo that the build would reject anyway; failing here names the file first.
const directiveBlocks = new Set(['lyric', 'album', 'details']);

// Hand-written HTML that a directive already covers. Not an error, because a
// post may legitimately need a tag no directive models — but it is the
// regression this site just paid for, so it is worth saying out loud.
const handWrittenHtml = [
  { pattern: /<div\b[^>]*class\s*=\s*["'][^"']*\blyric-block\b/i, hint: 'use :::lyric' },
  { pattern: /<figure\b[^>]*class\s*=\s*["'][^"']*\balbum-cover\b/i, hint: 'use :::album[caption]' },
  { pattern: /<details\b[^>]*>\s*<summary\b/i, hint: 'use :::details[label]' },
];

function checkDirectives(source) {
  const problems = [];
  const lines = source.split(/\r?\n/);
  let insideFence = false;
  for (const [index, line] of lines.entries()) {
    if (/^\s*(```|~~~)/.test(line)) {
      insideFence = !insideFence;
      continue;
    }
    if (insideFence) continue;
    const opening = line.match(/^:::([A-Za-z][\w-]*)/);
    if (opening && !directiveBlocks.has(opening[1])) {
      problems.push(`Unknown Markdown block :::"${opening[1]}" on line ${index + 1}. Known blocks: ${[...directiveBlocks].map((name) => `:::${name}`).join(', ')}.`);
    }
    if (/^:::/.test(line) === false) {
      for (const { pattern, hint } of handWrittenHtml) {
        if (pattern.test(line)) problems.push(`Hand-written HTML on line ${index + 1}; ${hint} instead.`);
      }
    }
  }
  return problems;
}

let options;

const errors = [];
const warnings = [];
const posts = [];
const seriesOrders = new Map();
function addError(file, message) { errors.push(`${path.relative(rootDir, file)}: ${message}`); }
function addWarning(file, message) { warnings.push(`${path.relative(rootDir, file)}: ${message}`); }

try {
  // Parsed inside the try so that a mistyped flag is reported through the same
  // error path as a failed validation, instead of as an uncaught stack trace.
  const parsed = parseFlags(process.argv.slice(2), { booleans: ['warn-as-error'], values: ['max-image-size'] });
  if (parsed.help) {
    usage();
    process.exit(0);
  }
  options = {
    maxImageSize: parsed.maxImageSize === undefined ? defaultMaxImageSize : Number(parsed.maxImageSize),
    warnAsError: parsed.warnAsError === true,
  };
  if (!Number.isSafeInteger(options.maxImageSize) || options.maxImageSize < 1) {
    throw new Error('--max-image-size must be a positive integer measured in bytes.');
  }

  const records = [];
  for (const collection of ['posts', 'thoughts']) {
    const directory = path.join(contentDir, collection);
    const filenames = (await walk(directory)).filter((filename) => /\.(md|mdx)$/i.test(filename));
    for (const filename of filenames) {
      const source = await readFile(filename, 'utf8');
      const parsed = parseFrontmatter(source);
      const id = collectionId(collection, filename);
      const record = { collection, filename, id, source, parsed };
      records.push(record);
      if (source.includes('\uFFFD')) addWarning(filename, 'Contains a Unicode replacement character (possible encoding damage).');
      if (parsed.error) {
        addError(filename, parsed.error);
        continue;
      }
      const { data } = parsed;
      if (!isValidDate(data.date)) addError(filename, 'date is required and must be a real YYYY-MM-DD date.');
      for (const problem of checkDirectives(parsed.body ?? source)) addError(filename, problem);
      if (collection === 'thoughts') continue;

      for (const field of ['title', 'description']) if (!isNonEmptyString(data[field])) addError(filename, `${field} is required and cannot be empty.`);
      if (!Array.isArray(data.tags) || data.tags.length === 0 || data.tags.some((tag) => !isNonEmptyString(tag))) addError(filename, 'tags is required and must contain at least one non-empty tag.');
      else if (new Set(data.tags.map((tag) => tag.trim())).size !== data.tags.length) addError(filename, 'tags must not contain duplicates.');

      if (data.updatedDate !== undefined) {
        if (!isValidDate(data.updatedDate)) addError(filename, 'updatedDate must be a real YYYY-MM-DD date.');
        else if (isValidDate(data.date) && data.updatedDate < data.date) addError(filename, 'updatedDate cannot be earlier than date.');
      }
      if (data.canonical !== undefined && (!isNonEmptyString(data.canonical) || !/^https?:\/\//i.test(data.canonical))) addError(filename, 'canonical must be an absolute http(s) URL.');
      if (data.lang !== undefined && !isNonEmptyString(data.lang)) addError(filename, 'lang cannot be empty.');

      if (data.cover !== undefined) {
        if (!isNonEmptyString(data.cover)) addError(filename, 'cover cannot be empty.');
        if (!isNonEmptyString(data.coverAlt)) addWarning(filename, 'cover has no coverAlt; add one for accessibility.');
        const coverFile = resolveLocalAsset(data.cover, filename);
        if (coverFile && !await existsAsFile(coverFile)) addError(filename, `cover file does not exist: ${data.cover}`);
      } else if (data.coverAlt !== undefined) addError(filename, 'coverAlt requires cover.');

      const hasSeries = isNonEmptyString(data.series);
      if (data.seriesOrder !== undefined) {
        const order = Number(data.seriesOrder);
        if (!hasSeries) addError(filename, 'seriesOrder requires series.');
        if (!Number.isInteger(order) || order < 1) addError(filename, 'seriesOrder must be a positive integer.');
        if (hasSeries && Number.isInteger(order) && order > 0) {
          const key = `${data.series}\u0000${order}`;
          if (seriesOrders.has(key)) addError(filename, `seriesOrder ${order} duplicates ${path.relative(rootDir, seriesOrders.get(key))} in series "${data.series}".`);
          else seriesOrders.set(key, filename);
        }
      }
      posts.push({ ...record, data, draft: asBoolean(data.draft) });
    }
  }

  const publicSlugFiles = new Map();
  for (const post of posts.filter((post) => !post.draft)) {
    const key = post.id.toLocaleLowerCase('en-US');
    if (publicSlugFiles.has(key)) addError(post.filename, `Duplicate public post slug "${post.id}"; first used by ${path.relative(rootDir, publicSlugFiles.get(key))}.`);
    else publicSlugFiles.set(key, post.filename);
  }

  // Astro slugifies collection entries, so the public URL never keeps the
  // filename's original casing. Compare against the real slug: a link written
  // as /posts/ArchLinuxinstallguide/ would pass a case-blind check here yet
  // 404 in production, because the generated route is lowercase.
  const publicPostIds = new Set(posts.filter((post) => !post.draft).map((post) => post.id.toLowerCase()));
  for (const record of records) {
    if (record.parsed.error) continue;
    const prose = stripCode(record.source);
    for (const { target, kind } of collectMarkdownTargets(prose)) {
      const cleaned = stripTarget(target);
      if (!cleaned || cleaned.startsWith('#') || isExternal(cleaned) || cleaned.startsWith('data:')) continue;
      const localAsset = resolveLocalAsset(target, record.filename);
      if (kind === 'image') {
        if (!localAsset || !await existsAsFile(localAsset)) {
          addError(record.filename, `Local image does not exist: ${target}`);
          continue;
        }
        const info = await stat(localAsset);
        if (info.size > options.maxImageSize) addError(record.filename, `Local image exceeds ${options.maxImageSize} bytes: ${target} (${info.size} bytes).`);
        continue;
      }
      const postMatch = cleaned.match(/^\/posts\/([^/]+)\/?$/i);
      if (postMatch) {
        const slug = decodeURIComponent(postMatch[1]);
        if (!publicPostIds.has(slug)) {
          const hint = publicPostIds.has(slug.toLowerCase()) ? ` (post URLs are case-sensitive; use "/posts/${slug.toLowerCase()}/")` : '';
          addError(record.filename, `Internal post link points to no public post: ${target}${hint}`);
        }
      } else if (/\.(?:md|mdx)$/i.test(cleaned)) {
        if (!localAsset || !await existsAsFile(localAsset)) addError(record.filename, `Relative Markdown link does not exist: ${target}`);
      } else if (cleaned.startsWith('/') && imageExtensions.has(path.extname(cleaned).toLowerCase())) {
        if (!localAsset || !await existsAsFile(localAsset)) addError(record.filename, `Local asset link does not exist: ${target}`);
      }
    }
  }
} catch (error) {
  console.error(`validate:content failed before validation completed: ${error.message}`);
  process.exit(1);
}

for (const warning of warnings) console.warn(`WARN  ${warning}`);
for (const error of errors) console.error(`ERROR ${error}`);
console.log(`Validated ${posts.length} post(s). ${errors.length} error(s), ${warnings.length} warning(s).`);
if (errors.length > 0 || (options.warnAsError && warnings.length > 0)) process.exitCode = 1;