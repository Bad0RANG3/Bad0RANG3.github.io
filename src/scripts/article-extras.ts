/**
 * Lazily loaded article extras: the bookmark and share chips, and the comment
 * embed. Both wait for the reader to reach them — the chips sit beside the
 * title, and the comments only mount when they scroll near the footer — so
 * neither belongs in the first paint. See `article.ts` for the schedule.
 *
 * The screenshot lightbox is deliberately *not* here: a click on an image has
 * to answer on that click, not after a chunk arrives, so it stays eager.
 *
 * Each module registers its own `astro:page-load` hook, which is what makes
 * importing them enough.
 */
import './article-tools';
import './comments';

export {};
