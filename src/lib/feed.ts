import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { getPublishedPosts, type Post } from './content';
import { postPath } from '../config/routes';
import { siteUrl } from './urls';

// Feed readers resolve relative URLs inconsistently, so root-relative href/src/srcset
// values in rendered Markdown are rewritten to absolute URLs.
const siteOrigin = new URL(siteUrl('/')).origin;

const absolutizeSrcSet = (value: string) => value
  .split(',')
  .map((candidate) => candidate.trim().replace(/^(\S+)/, (url) => (url.startsWith('/') && !url.startsWith('//') ? `${siteOrigin}${url}` : url)))
  .join(', ');

const absolutize = (html: string) => html
  .replace(/\s(href|src|poster)=(["'])\/(?!\/)/g, ` $1=$2${siteOrigin}/`)
  .replace(/\ssrcset=(["'])([^"']*)\1/g, (_match, quote: string, value: string) => ` srcset=${quote}${absolutizeSrcSet(value)}${quote}`);

// Strip highlighter spans and copy bars that only make sense with the site's CSS/JS.
const stripCodeMarkup = (html: string) => html
  .replace(/<div class="code-(?:block|tabs)-bar"[\s\S]*?<\/div>(?=\s*(?:<pre\b|<div class="code-tabs-panels"))/g, '')
  .replace(
    /<pre\b[^>]*>([\s\S]*?)<\/pre>/g,
    (_match, body: string) => `<pre><code>${body.replace(/<[^>]*>/g, '')}</code></pre>`,
  );

const FEED_ATTRIBUTES = new Set([
  'href', 'src', 'srcset', 'alt', 'title', 'width', 'height',
  'colspan', 'rowspan', 'scope', 'start', 'reversed', 'datetime', 'lang', 'dir',
  'rel', 'target', 'type', 'value', 'checked', 'disabled',
]);

const ATTRIBUTE_PATTERN = /([:\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
const TAG_PATTERN = /<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;

const tidyTag = (name: string, raw: string) => {
  const selfClose = raw.trimEnd().endsWith('/') ? '/' : '';
  const kept: string[] = [];
  for (const attribute of (selfClose ? raw.trimEnd().slice(0, -1) : raw).matchAll(ATTRIBUTE_PATTERN)) {
    const key = attribute[1].toLowerCase();
    if (!FEED_ATTRIBUTES.has(key)) continue;
    const value = attribute[2] ?? attribute[3] ?? attribute[4];
    kept.push(value === undefined ? key : `${key}="${value}"`);
  }
  return `<${name}${kept.length ? ` ${kept.join(' ')}` : ''}${selfClose}>`;
};

const stripPresentation = (html: string) => html.replace(
  TAG_PATTERN,
  (_match, name: string, raw: string) => tidyTag(name, raw),
);

/** Returns clean full-article HTML suitable for RSS, Atom, and JSON Feed readers. */
const feedMarkup = (html: string) => absolutize(stripPresentation(stripCodeMarkup(html)));

interface RenderedFeedPost {
  post: Post;
  url: string;
  html: string;
  modified: Date;
}

/** Renders any content entry through AstroContainer and cleans presentation markup for feeds. */
export async function renderFeedEntry(
  container: AstroContainer,
  entry: { render(): Promise<{ Content: Parameters<AstroContainer['renderToString']>[0] }> },
): Promise<string> {
  const { Content } = await entry.render();
  return feedMarkup(await container.renderToString(Content));
}

/** Shared build-time pipeline for RSS, Atom, and JSON Feed so all three stay consistent. */
export async function renderFeedPosts(): Promise<{ items: RenderedFeedPost[]; latest: Date | undefined }> {
  const posts = await getPublishedPosts();
  const container = await AstroContainer.create();
  const latest = posts.reduce<Date | undefined>((acc, post) => {
    const date = post.data.updatedDate ?? post.data.date;
    return !acc || date > acc ? date : acc;
  }, undefined);
  const items = await Promise.all(posts.map(async (post) => ({
    post,
    url: siteUrl(postPath(post.slug)),
    html: await renderFeedEntry(container, post),
    modified: post.data.updatedDate ?? post.data.date,
  })));
  return { items, latest };
}
