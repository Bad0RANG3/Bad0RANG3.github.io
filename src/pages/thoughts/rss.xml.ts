import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { SITE, siteConfig } from '../../config/site';
import { ROUTES, thoughtAnchor } from '../../config/routes';
import { getThoughts } from '../../lib/content';
import { renderFeedEntry } from '../../lib/feed';
import { siteUrl, withBase } from '../../lib/urls';

const decodeEntities = (value: string) => value
  .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
  .replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');

export async function GET(_context: APIContext) {
  const thoughts = await getThoughts();
  const container = await AstroContainer.create();
  const latest = thoughts[0]?.data.date;

  const items = await Promise.all(thoughts.map(async (thought) => {
    const html = await renderFeedEntry(container, thought);
    return {
      title: `碎碎念 · ${thought.data.date.toISOString().slice(0, 10)}`,
      description: decodeEntities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim().slice(0, 140),
      pubDate: thought.data.date,
      // Fragment URLs must not receive a trailing slash, or jumping to #thought-* misses the id.
      link: `${withBase(ROUTES.THOUGHTS)}/#${thoughtAnchor(thought.slug)}`,
      content: html,
    };
  }));

  return rss({
    title: `${siteConfig.title} · 碎碎念`,
    description: '随手记录的想法、吐槽和日常。',
    site: siteUrl(ROUTES.HOME),
    trailingSlash: false,
    items,
    customData: `<language>${SITE.LANG.toLowerCase()}</language>${latest ? `<lastBuildDate>${latest.toUTCString()}</lastBuildDate>` : ''}`,
  });
}
