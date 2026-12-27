/**
 * Markdown-native replacements for the hand-written HTML blocks that used to
 * live in post bodies.
 *
 * Before this plugin, the two Synthion essays carried raw
 * `<div class="lyric-block">` paragraphs and `<figure class="album-cover">`
 * tags, and the VS Code guide carried 23 `<details><summary>` accordions. Raw
 * HTML is opaque to the rest of the chain: `remark-responsive-images` cannot
 * add a `srcset` to an `<img>` it never sees as a node, `validate:content`
 * cannot check the path, and a typo ships as literal text.
 *
 * Authoring shape — all three are container directives, so the content between
 * the fences is ordinary Markdown (lists, links, code, images):
 *
 *     :::lyric
 *     To be who I wanna be | 成为我想成为的人，
 *     Is to write my own reality | 就是亲手写下自己的现实，
 *     :::
 *
 *     :::lyric{lang=ja}
 *     雪は積もる | 白雪仍在堆积，
 *     :::
 *
 *     :::album[cyanotype — Synthion]
 *     ![cyanotype — Synthion](/cyanotype.webp)
 *     :::
 *
 *     :::details[报错：`gcc` 找不到]
 *     原因：PATH 里没有。
 *     :::
 *
 * The emitted markup keeps the class names `src/styles/prose.css` already
 * styles (`.lyric-block`, `.lyric-en`/`.lyric-ja`/`.lyric-cn`, `.prose details`,
 * `figure.album-cover`), so the redesign changes the source, not the look.
 *
 * Ordering in `astro.config.mjs`: this runs after `remark-directive` (which
 * produces the nodes) and before `remark-figure-images` and
 * `remark-responsive-images`, so the album image is still an mdast `image` and
 * picks up its `srcset` like any inline picture.
 */
import { getPublicImageSize } from '../src/lib/images';

const LYRIC_SOURCES = new Set(['en', 'ja', 'ko']);

/** One [label] paragraph is how `remark-directive` exposes `[caption]`. */
function takeLabel(node) {
  const head = Array.isArray(node.children) ? node.children[0] : undefined;
  if (head?.type === 'paragraph' && head.data?.directiveLabel) {
    node.children = node.children.slice(1);
    return head;
  }
  return undefined;
}

function directiveLine(node) {
  const opening = node.position?.start ?? node.data?.position?.start;
  return opening ? `line ${opening.line}` : 'unknown line';
}

function findImage(node) {
  let found;
  const walk = (current) => {
    if (found || !current || typeof current !== 'object') return;
    if (current.type === 'image') {
      found = current;
      return;
    }
    if (Array.isArray(current.children)) current.children.forEach(walk);
  };
  walk(node);
  return found;
}

/** Flattens one directive body into the `original | translation` verse pairs. */
function lyricPairs(node) {
  const pairs = [];
  for (const child of node.children ?? []) {
    if (child.type !== 'paragraph') continue;
    for (const raw of plainText(child).split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const [source, translation = ''] = line.split(/\s*\|\s*/);
      pairs.push({ source: source.trim(), translation: translation.trim() });
    }
  }
  return pairs;
}

function element(tagName, properties, children) {
  return { type: 'element', tagName, properties: properties ?? {}, children: children ?? [] };
}

function text(value) {
  return { type: 'text', value };
}

/**
 * `:::lyric` — a verse block. The first column is the sung line, the second is
 * the translation; the source language picks the class and, for Japanese and
 * Korean, the `lang` attribute the reader's font stack needs.
 */
function lyricBlock(node) {
  const language = String(node.attributes?.lang ?? 'en').toLowerCase();
  const source = LYRIC_SOURCES.has(language) ? language : 'en';
  const sourceTag = source === 'en' ? 'i' : 'span';
  const sourceProperties = { className: [`lyric-${source}`] };
  if (source !== 'en') sourceProperties.lang = source;

  const paragraphs = lyricPairs(node).map(({ source: original, translation }) => {
    const children = [element(sourceTag, sourceProperties, [text(original)])];
    if (translation) {
      children.push(element('br'), element('span', { className: ['lyric-cn'] }, [text(translation)]));
    }
    return element('p', {}, children);
  });

  return {
    type: 'containerDirective',
    name: 'lyric',
    data: {
      hName: 'div',
      hProperties: { className: ['lyric-block'] },
      hChildren: paragraphs,
    },
    children: [],
  };
}

/**
 * `:::album` — the cover card: one Markdown image plus a caption. The image
 * keeps its intrinsic size so the card reserves its box before the bytes land,
 * exactly like `remark-figure-images` does for a plain screenshot.
 */
function albumBlock(node) {
  const label = takeLabel(node);
  const image = findImage(node);
  if (!image) {
    throw new Error(`:::album on ${directiveLine(node)} needs a Markdown image, e.g. ![alt](/cover.webp).`);
  }

  const alt = typeof image.alt === 'string' ? image.alt : '';
  const caption = (label ? plainText(label) : '') || image.title || alt;

  image.data = image.data ?? {};
  image.data.hProperties = {
    ...image.data.hProperties,
    ...(image.url.startsWith('/') ? dimensions(image.url) : {}),
    loading: 'lazy',
    decoding: 'async',
  };

  const children = [image];
  if (caption) {
    children.push({ type: 'paragraph', data: { hName: 'figcaption' }, children: [text(caption)] });
  }

  return {
    type: 'containerDirective',
    name: 'album',
    data: {
      hName: 'figure',
      hProperties: { className: ['album-cover', ...(node.attributes?.class ? [node.attributes.class] : [])] },
    },
    children,
  };
}

function dimensions(url) {
  const size = getPublicImageSize(url);
  return size ? { width: size.width, height: size.height } : {};
}

function plainText(node) {
  return (node.children ?? []).map((child) => {
    if (child.type === 'text' || child.type === 'inlineCode') return child.value;
    return plainText(child);
  }).join('');
}

/**
 * `:::details[label]` — the FAQ accordion. The label becomes `<summary>`, the
 * body stays Markdown, and `prose.css` styles it because the element names are
 * the same ones the hand-written `<details>` used.
 */
function detailsBlock(node) {
  const label = takeLabel(node);
  return {
    type: 'containerDirective',
    name: 'details',
    data: { hName: 'details' },
    children: [
      { type: 'paragraph', data: { hName: 'summary' }, children: label ? label.children : [] },
      ...node.children,
    ],
  };
}

const CALLOUT_LABELS = {
  note: '说明',
  tip: '提示',
  important: '重要',
  warning: '注意',
  caution: '警告',
};

/**
 * `:::note` / `:::tip` / `:::important` / `:::warning` / `:::caution` —
 * structured admonition blocks. An optional `[标题]` overrides the default label.
 */
function calloutBlock(type) {
  return (node) => {
    const label = takeLabel(node);
    const titleChildren = label ? label.children : [text(CALLOUT_LABELS[type])];
    return {
      type: 'containerDirective',
      name: type,
      data: {
        hName: 'aside',
        hProperties: { className: ['callout', `callout--${type}`] },
      },
      children: [
        { type: 'paragraph', data: { hName: 'p', hProperties: { className: ['callout__title'] } }, children: titleChildren },
        { type: 'calloutBody', data: { hName: 'div', hProperties: { className: ['callout__body'] } }, children: node.children },
      ],
    };
  };
}

const BUILDERS = {
  lyric: lyricBlock,
  album: albumBlock,
  details: detailsBlock,
  note: calloutBlock('note'),
  tip: calloutBlock('tip'),
  important: calloutBlock('important'),
  warning: calloutBlock('warning'),
  caution: calloutBlock('caution'),
};

/**
 * `remark-directive` also turns every `:name` into a text directive, which is
 * not what this site wants: prose legitimately contains `Re:MASTER`,
 * `注意:GitHub`, `src:main` and the renderer turns those into an empty element,
 * swallowing the words. Single-colon and double-colon directives are not
 * authoring syntax here, so they are put back as the exact bytes they were
 * written with (the offsets come from the node, the text from the file).
 */
function restoreLiteral(parent, source) {
  if (!Array.isArray(parent.children)) return;
  parent.children = parent.children.map((child) => {
    if (child?.type === 'textDirective' || child?.type === 'leafDirective') {
      const start = child.position?.start?.offset;
      const end = child.position?.end?.offset;
      const literal = start === undefined || end === undefined ? undefined : source.slice(start, end);
      return { type: 'text', value: literal ?? `${child.type === 'leafDirective' ? '::' : ':'}${child.name ?? ''}` };
    }
    restoreLiteral(child, source);
    return child;
  });
}

function transformChildren(parent) {
  if (!Array.isArray(parent.children)) return;
  parent.children = parent.children.map((child) => {
    if (child?.type === 'containerDirective') {
      const name = String(child.name ?? '').toLowerCase();
      const build = BUILDERS[name];
      if (!build) {
        const known = Object.keys(BUILDERS).map((entry) => `:::${entry}`).join(', ');
        throw new Error(`Unknown Markdown block :::${name} on ${directiveLine(child)}. Known blocks: ${known}.`);
      }
      const built = build(child);
      transformChildren(built);
      return built;
    }
    transformChildren(child);
    return child;
  });
}

export default function remarkMarkdownComponents() {
  return (tree, file) => {
    const source = String(file ?? '');
    restoreLiteral(tree, source);
    transformChildren(tree);
  };
}
