import { getCollection, type CollectionEntry } from 'astro:content';

export type Post = CollectionEntry<'posts'>;

/** Newest first by original publish date, for callers that explicitly want publication order. */
export const byPublishedDesc = (a: Post, b: Post) => b.data.date.valueOf() - a.data.date.valueOf();

/** The date a post was last updated: explicit `updatedDate`, falling back to its publish date. */
export const getPostLatestDate = (post: Post): Date => post.data.updatedDate ?? post.data.date;

/** Newest first by last update, with deterministic ties so builds do not reshuffle equal dates. */
export const byDateDesc = (a: Post, b: Post) => {
  const byLatest = getPostLatestDate(b).valueOf() - getPostLatestDate(a).valueOf();
  if (byLatest !== 0) return byLatest;
  const byPublished = byPublishedDesc(a, b);
  if (byPublished !== 0) return byPublished;
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
};

export async function getPublishedPosts(): Promise<Post[]> {
  const posts = await getCollection('posts', ({ data }) => !data.draft);
  return posts.sort(byDateDesc);
}

export async function getFeaturedPosts(): Promise<Post[]> {
  const posts = await getPublishedPosts();
  return posts.filter((post) => post.data.featured);
}

export async function getThoughts() {
  const thoughts = await getCollection('thoughts');
  return thoughts.sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
}

/**
 * Word count for the reading-time label.
 *
 * Markdown markup is not prose, so three passes come off the body first: fenced
 * code, HTML tags (written strictly — a loose `<[^>]+>` swallowed whole
 * sentences wherever a bare `<` appeared in Chinese text), and the authoring
 * directive fences this site uses — `:::name`, an optional `{lang=ja}`-style
 * attribute block, and an optional `[label]`. A fence line becomes its `[label]`
 * text, which the reader does see in a `:::details` accordion and which must not
 * be joined to the neighbouring line, so it is replaced by a space; the `|` that
 * separates a lyric line from its translation disappears along with the table
 * pipes.
 */
export function getPostWordCount(post: Post): number {
  const body = post.body ?? '';
  return body
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g, '')
    .replace(/^:::(?:[\w-]+)?(?:\{[^}]*\})?(?:\[([\s\S]*?)\])?\s*$/gm, ' $1 ')
    .replace(/\|/g, '')
    .trim()
    .replace(/\s+/g, '')
    .length;
}

export function getPostReadingMinutes(post: Post): number {
  return Math.max(1, Math.ceil(getPostWordCount(post) / 420));
}
