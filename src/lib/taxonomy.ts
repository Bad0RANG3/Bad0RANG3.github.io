import { byDateDesc, getPostLatestDate, getPublishedPosts, type Post } from './content';

/**
 * Category, tag, series, and archive groupings built from published posts.
 * Every helper shares one Map-based grouper so index pages and per-value
 * routes stay consistent without duplicating bucket logic.
 */

const SERIES_ORDER_FALLBACK = Number.MAX_SAFE_INTEGER;
const byLocale = (a: string, b: string) => a.localeCompare(b, 'zh-CN');

function groupPosts(
  posts: Post[],
  keysOf: (post: Post) => readonly string[],
  sortPosts: (a: Post, b: Post) => number = byDateDesc,
  sortGroups: (a: [string, Post[]], b: [string, Post[]]) => number = (a, b) =>
    b[1].length - a[1].length || byLocale(a[0], b[0]),
): { name: string; posts: Post[] }[] {
  const groups = new Map<string, Post[]>();
  for (const post of posts) {
    for (const key of keysOf(post)) {
      const bucket = groups.get(key);
      if (bucket) bucket.push(post);
      else groups.set(key, [post]);
    }
  }
  return [...groups.entries()]
    .sort(sortGroups)
    .map(([name, items]) => ({ name, posts: items.sort(sortPosts) }));
}

export async function getPostsByCategory(category: string): Promise<Post[]> {
  return (await getPublishedPosts()).filter((post) => post.data.category === category);
}

export async function getAllCategories(): Promise<string[]> {
  const posts = await getPublishedPosts();
  return [...new Set(posts.map((post) => post.data.category).filter((item): item is string => Boolean(item)))]
    .sort(byLocale);
}

export async function getCategoryGroups(): Promise<{ name: string; posts: Post[] }[]> {
  return groupPosts(await getPublishedPosts(), (post) => (post.data.category ? [post.data.category] : []));
}

export async function getPostsByTag(tag: string): Promise<Post[]> {
  return (await getPublishedPosts()).filter((post) => post.data.tags.includes(tag));
}

export async function getAllTags(): Promise<string[]> {
  const posts = await getPublishedPosts();
  return [...new Set(posts.flatMap((post) => post.data.tags))].sort(byLocale);
}

export async function getTagGroups(): Promise<{ name: string; posts: Post[] }[]> {
  return groupPosts(await getPublishedPosts(), (post) => post.data.tags);
}

export async function getSeriesGroups(): Promise<{ name: string; posts: Post[] }[]> {
  return groupPosts(
    await getPublishedPosts(),
    (post) => (post.data.series ? [post.data.series] : []),
    (a, b) => (a.data.seriesOrder ?? SERIES_ORDER_FALLBACK) - (b.data.seriesOrder ?? SERIES_ORDER_FALLBACK) || byDateDesc(a, b),
    (a, b) => byLocale(a[0], b[0]),
  );
}

export async function getArchiveGroups(): Promise<{ year: string; posts: Post[] }[]> {
  return groupPosts(
    await getPublishedPosts(),
    (post) => [String(getPostLatestDate(post).getUTCFullYear())],
    byDateDesc,
    ([a], [b]) => Number(b) - Number(a),
  ).map(({ name, posts }) => ({ year: name, posts }));
}
