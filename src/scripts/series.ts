import { SITE } from '../config/site';
import { readJsonArray } from '../lib/storage';

type HistoryEntry = { slug?: string; completed?: boolean };
type SeriesItem = { slug: string; url: string };

// Reading history is stored per browser only, so series progress hydrates client-side.
const syncSeriesProgress = () => {
  const root = document.querySelector<HTMLElement>('[data-series-progress]');
  if (!root) return;
  let items: SeriesItem[] = [];
  try {
    items = JSON.parse(root.dataset.seriesItems || '[]');
  } catch {
    return;
  }
  const slugs = items.map((item) => item.slug);
  const completed = new Set(
    readJsonArray<HistoryEntry>(SITE.READING_HISTORY_STORAGE_KEY)
      .filter((item) => item?.completed)
      .map((item) => String(item.slug)),
  );
  const read = slugs.filter((slug) => completed.has(slug));
  const count = root.querySelector('[data-series-count]');
  if (count) count.textContent = `${read.length} / ${slugs.length}`;
  root.querySelector('[data-series-bar]')?.setAttribute('aria-valuenow', String(read.length));
  const fill = root.querySelector<HTMLElement>('[data-series-fill]');
  if (fill && slugs.length) fill.style.width = `${(read.length / slugs.length) * 100}%`;
  const cta = document.querySelector<HTMLAnchorElement>('[data-series-cta]');
  if (cta && items.length > 0 && read.length > 0) {
    const nextIndex = items.findIndex((item) => !completed.has(item.slug));
    if (nextIndex >= 0) {
      cta.href = items[nextIndex].url;
      cta.textContent = `继续第 ${nextIndex + 1} 篇 →`;
    } else {
      cta.href = items[0].url;
      cta.textContent = '已读完 · 重温第一篇 →';
    }
  }
  document.querySelectorAll<HTMLElement>('[data-series-read]').forEach((badge) => {
    badge.hidden = !completed.has(badge.dataset.seriesRead || '');
  });
};

document.addEventListener('astro:page-load', syncSeriesProgress);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', syncSeriesProgress, { once: true });
else syncSeriesProgress();
