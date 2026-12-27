import type { APIRoute } from 'astro';
import { ROUTES } from '../config/routes';
import { SITE, siteConfig } from '../config/site';
import { withBase } from '../lib/urls';

export const prerender = true;

const manifest = {
  name: siteConfig.title,
  short_name: siteConfig.author.name,
  description: siteConfig.description,
  start_url: withBase(ROUTES.HOME),
  scope: withBase(ROUTES.HOME),
  display: 'standalone',
  background_color: SITE.THEME_COLOR,
  theme_color: SITE.THEME_COLOR,
  lang: SITE.LANG,
  dir: 'ltr',
  icons: [
    {
      src: withBase(siteConfig.ogImage),
      sizes: '1200x1200',
      type: 'image/webp',
      purpose: 'any maskable',
    },
    {
      // Chrome fetches this icon on every page load for the installability
      // check, so it stays at the smallest size that still satisfies the
      // 192px requirement instead of the 256px master.
      src: withBase('/HP-avatar-192.webp'),
      sizes: '192x192',
      type: 'image/webp',
      purpose: 'any',
    },
  ],
  shortcuts: [
    {
      name: '文章',
      short_name: '文章',
      url: withBase(ROUTES.POSTS),
    },
    {
      name: '项目',
      short_name: '项目',
      url: withBase(ROUTES.PROJECTS),
    },
  ],
} as const;

export const GET: APIRoute = () => {
  return new Response(JSON.stringify(manifest, null, 2), {
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
