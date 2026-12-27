import type { APIRoute } from 'astro';
import { SITE, siteConfig } from '../config/site';
import { ROUTES } from '../config/routes';
import { renderFeedPosts } from '../lib/feed';
import { siteUrl } from '../lib/urls';

export const prerender = true;

export const GET: APIRoute = async () => {
  const homePageUrl = siteUrl(ROUTES.HOME);
  const { items: rendered, latest } = await renderFeedPosts();

  const items = rendered.map(({ post, url, html, modified }) => ({
    id: url,
    url,
    external_url: post.data.canonical,
    title: post.data.title,
    content_html: html,
    content_text: post.data.description,
    summary: post.data.description,
    date_published: post.data.date.toISOString(),
    date_modified: modified.toISOString(),
    ...(post.data.cover ? { image: siteUrl(post.data.cover) } : {}),
    ...(post.data.tags.length > 0 ? { tags: post.data.tags } : {}),
    ...(post.data.category ? { _category: post.data.category } : {}),
  }));

  const feed = {
    version: 'https://jsonfeed.org/version/1.1',
    title: siteConfig.title,
    home_page_url: homePageUrl,
    feed_url: siteUrl(ROUTES.JSON_FEED),
    description: siteConfig.description,
    language: SITE.LANG,
    icon: siteUrl(siteConfig.author.avatar),
    favicon: siteUrl('/ico.ico'),
    authors: [{
      name: siteConfig.author.name,
      url: siteUrl(`${ROUTES.ABOUT}/`),
      avatar: siteUrl(siteConfig.author.avatar),
    }],
    ...(latest ? { expired: false, _updated: latest.toISOString() } : {}),
    items,
  };

  return new Response(JSON.stringify(feed, null, 2), {
    headers: {
      'Content-Type': 'application/feed+json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
