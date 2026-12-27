import type { APIRoute } from 'astro';
import { SITE, siteConfig } from '../config/site';
import { ROUTES } from '../config/routes';
import { renderFeedPosts } from '../lib/feed';
import { xmlEscape } from '../lib/format';
import { siteUrl } from '../lib/urls';

export const prerender = true;

export const GET: APIRoute = async () => {
  const homePageUrl = siteUrl(ROUTES.HOME);
  const { items, latest } = await renderFeedPosts();

  const entries = items.map(({ post, url, html, modified }) => {
    const categories = post.data.tags.map((tag) => `    <category term="${xmlEscape(tag)}" />`).join('\n');
    return `  <entry>
    <title>${xmlEscape(post.data.title)}</title>
    <id>${xmlEscape(url)}</id>
    <link href="${xmlEscape(url)}" />
    <published>${post.data.date.toISOString()}</published>
    <updated>${modified.toISOString()}</updated>
    <summary type="text">${xmlEscape(post.data.description)}</summary>
    <content type="html">${xmlEscape(html)}</content>
${categories}
    <author><name>${xmlEscape(siteConfig.author.name)}</name></author>
  </entry>`;
  }).join('\n');

  const feed = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${SITE.LANG}">
  <title>${xmlEscape(siteConfig.title)}</title>
  <subtitle>${xmlEscape(siteConfig.description)}</subtitle>
  <id>${xmlEscape(homePageUrl)}</id>
  <link href="${xmlEscape(homePageUrl)}" rel="alternate" />
  <link href="${xmlEscape(siteUrl(ROUTES.ATOM))}" rel="self" />
  <updated>${(latest ?? new Date()).toISOString()}</updated>
  <author><name>${xmlEscape(siteConfig.author.name)}</name><email>${xmlEscape(siteConfig.author.email)}</email></author>
${entries}
</feed>
`;

  return new Response(feed, {
    headers: {
      'Content-Type': 'application/atom+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
