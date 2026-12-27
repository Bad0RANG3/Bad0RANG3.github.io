/**
 * Site-relative route table.
 *
 * Every internal URL is declared here so pages, feeds, and the web manifest
 * share one source of truth. Values stay site-relative on purpose; pass them
 * through `withBase` from src/lib/urls.ts at the point where a URL is rendered
 * so project Pages deployments keep working.
 */
export const ROUTES = {
  HOME: '/',
  POSTS: '/posts',
  PROJECTS: '/projects',
  THOUGHTS: '/thoughts',
  TOOLS: '/tools',
  ARCHIVE: '/archive',
  ABOUT: '/about',
  TAGS: '/tags',
  CATEGORIES: '/categories',
  SERIES: '/series',
  EXPLORE: '/explore',
  PRIVACY: '/privacy',
  SEARCH_INDEX: '/search-index.json',
  RSS: '/rss.xml',
  ATOM: '/atom.xml',
  JSON_FEED: '/feed.json',
  THOUGHTS_RSS: '/thoughts/rss.xml',
  MANIFEST: '/manifest.webmanifest',
  SERVICE_WORKER: '/sw.js',
} as const;

/** Builds paths for content addressed by a runtime value. */
export const postPath = (slug: string) =>
  `${ROUTES.POSTS}/${encodeURIComponent(slug)}/`;

export const tagPath = (tag: string) =>
  `${ROUTES.TAGS}/${encodeURIComponent(tag)}/`;

export const categoryPath = (category: string) =>
  `${ROUTES.CATEGORIES}/${encodeURIComponent(category)}/`;

export const seriesPath = (series: string) =>
  `${ROUTES.SERIES}/${encodeURIComponent(series)}/`;

export const toolPath = (tool: string) =>
  `${ROUTES.TOOLS}/${encodeURIComponent(tool)}/`;

/** Fragment id of a single thought on the /thoughts/ page. */
export const thoughtAnchor = (slug: string) =>
  `thought-${encodeURIComponent(slug)}`;
