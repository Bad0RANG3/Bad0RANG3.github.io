/**
 * Removes the markup Shiki emits that the site never uses.
 *
 * On a code-heavy article the highlighter was the single largest source of
 * bytes: the maimai DX reference carried 4 700 `<span>` elements, 84 KiB of
 * them pure `style="color:#RRGGBB"` attribute text, plus one inline
 * `background-color`/`color`/`overflow-x` triple restated on every one of its
 * 141 `<pre>` blocks. None of it was load-bearing:
 *
 *   1. The `<pre>` style is theme decoration. `prose.css` already paints the
 *      panel with `--code-block-bg` and `article.css` already scrolls it, so
 *      the inline copy only forced an `!important` on both.
 *   2. `#e6edf3` is the theme's default foreground and 39 % of all tokens on
 *      the worst page restate it. `pre` already inherits
 *      `--code-block-text`, which is within two points of the same colour.
 *   3. Colours are a closed set of eight, so a short class compresses and
 *      caches better than a hex literal repeated thousands of times.
 *   4. `<span class="line">` is Shiki's per-line hook. No rule in the
 *      stylesheet targets `.line`, no post uses line highlighting or line
 *      numbers, and the line breaks are real text nodes, so unwrapping it
 *      leaves `white-space: pre` to reproduce the layout exactly.
 *
 * Measured on `posts/maimai-dx-hdd-setup`: 481 415 → 385 598 B of HTML, 121.76
 * → 116.9 KiB gzip (88.8 KiB brotli) with the identical rendered result. The
 * mapping is derived from the single `shikiConfig.theme` in `astro.config.mjs`;
 * swapping the theme without updating `TOKEN_CLASS` leaves unknown colours
 * inline (never uncoloured), so the failure mode is a bigger payload rather
 * than a wrong page.
 */

/**
 * `github-dark-default` foreground colours, in the order the theme declares
 * them. Anything not listed here keeps its inline style.
 */
const TOKEN_CLASS = new Map([
  ['#8b949e', 'tk-comment'],
  ['#ff7b72', 'tk-keyword'],
  ['#79c0ff', 'tk-constant'],
  ['#ffa657', 'tk-variable'],
  ['#d2a8ff', 'tk-function'],
  ['#7ee787', 'tk-tag'],
  ['#a5d6ff', 'tk-string'],
  ['#ffa198', 'tk-invalid'],
  ['#f0f6fc', 'tk-cr'],
  ['#161b22', 'tk-ignored'],
]);

/** The theme's default foreground — restated by most tokens, owned by `pre`. */
const DEFAULT_FOREGROUND = '#e6edf3';

const colorPattern = /color:\s*(#[0-9a-fA-F]{3,8})/;
const italicPattern = /font-style:\s*italic/;
const boldPattern = /font-weight:\s*(?:bold|[6-9]00)/;

function classFor(style) {
  const color = colorPattern.exec(style)?.[1]?.toLowerCase();
  if (!color) return null;
  if (color === DEFAULT_FOREGROUND) return '';
  const base = TOKEN_CLASS.get(color);
  if (!base) return null;
  let name = base;
  if (italicPattern.test(style)) name += ' tk-i';
  if (boldPattern.test(style)) name += ' tk-b';
  return name;
}

/** Depth-first walk over a hast subtree, rewriting token spans in place. */
function slim(node) {
  if (!Array.isArray(node.children)) return;

  const children = [];
  for (const child of node.children) {
    if (child.type !== 'element') {
      children.push(child);
      continue;
    }

    if (child.tagName !== 'span') {
      // `<code>` and friends: recurse, keep.
      slim(child);
      children.push(child);
      continue;
    }

    const properties = child.properties ?? {};
    const classes = classList(properties);
    const isLine = classes?.length === 1 && classes[0] === 'line';

    if (isLine) {
      // Unwrap the line hook; its own children keep whatever slimming they need.
      slim(child);
      children.push(...child.children);
      continue;
    }

    const style = properties.style;
    if (typeof style === 'string') {
      const mapped = classFor(style);
      if (mapped === '') {
        // Default foreground: let `pre` provide it and drop the wrapper.
        slim(child);
        children.push(...child.children);
        continue;
      }
      if (mapped) {
        delete properties.style;
        properties.className = mapped.split(' ');
      }
    } else if (Object.keys(properties).length === 0) {
      // A spelling-only tier leaves bare spans that no rule can address.
      slim(child);
      children.push(...child.children);
      continue;
    }

    slim(child);
    children.push(child);
  }

  node.children = children;
}

/** Shiki writes `className`; Prettier-style hast uses the bare `class` name. */
function classList(properties) {
  if (!properties) return null;
  const value = properties.className ?? properties.class;
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') return value.split(/\s+/).filter(Boolean);
  return null;
}

export default function shikiSlimCode() {
  return {
    name: 'b0:slim-code',
    pre(node) {
      // The panel colour, text colour and horizontal scroll are all owned by
      // `src/styles/prose.css`; the inline copy only existed to be overridden.
      if (node.properties) delete node.properties.style;
      const classes = classList(node.properties);
      if (classes) {
        // The theme name is fixed by `astro.config.mjs` and no rule matches it.
        const kept = classes.filter((name) => name !== 'github-dark-default');
        if (kept.join(' ') !== classes.join(' ')) {
          node.properties.className = kept;
          delete node.properties.class;
        }
      }
      slim(node);
    },
  };
}
