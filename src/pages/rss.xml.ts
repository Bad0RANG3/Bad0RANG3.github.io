import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { SITE, siteConfig } from '../config/site';
import { postPath, ROUTES } from '../config/routes';
import { renderFeedPosts } from '../lib/feed';
import { siteUrl, withBase } from '../lib/urls';

export async function GET(_context: APIContext) {
  const { items: rendered, latest } = await renderFeedPosts();
  const items = rendered.map(({ post, html }) => ({
    title: post.data.title,
    description: post.data.description,
    pubDate: post.data.date,
    link: withBase(postPath(post.slug)),
    categories: post.data.tags,
    content: html,
  }));

  return rss({
    title: siteConfig.title,
    description: siteConfig.description,
    site: siteUrl(ROUTES.HOME),
    items,
    customData: `<language>${SITE.LANG.toLowerCase()}</language>${latest ? `<lastBuildDate>${latest.toUTCString()}</lastBuildDate>` : ''}`,
  });
}
