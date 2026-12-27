import { SITE } from '../config/site';
import { copyText } from '../lib/clipboard';
import { readJsonArray, writeJson } from '../lib/storage';

const initArticleTools = () => {
  document.querySelectorAll<HTMLElement>('[data-article-tools]').forEach((root) => {
    if (root.dataset.bound === '1') return;
    root.dataset.bound = '1';
    const slug = root.dataset.slug || '';
    const key = SITE.BOOKMARKS_STORAGE_KEY;
    const read = (): string[] => readJsonArray<string>(key);
    const save = (items: string[]) => writeJson(key, items);
    const bookmark = root.querySelector('[data-bookmark]');
    const bookmarkIcon = root.querySelector('[data-bookmark-icon]');
    const label = root.querySelector('[data-bookmark-label]');
    const sync = () => {
      const active = read().includes(slug);
      bookmark?.setAttribute('aria-pressed', String(active));
      bookmark?.classList.toggle('text-primary', active);
      if (bookmarkIcon) bookmarkIcon.textContent = active ? '★' : '☆';
      if (label) label.textContent = active ? '已收藏' : '收藏';
    };
    bookmark?.addEventListener('click', () => {
      const items = read();
      save(items.includes(slug) ? items.filter((item) => item !== slug) : [...items, slug]);
      sync();
    });
    root.querySelector('[data-share-link]')?.addEventListener('click', async () => {
      const copyLabel = root.querySelector('[data-copy-link-label]');
      try {
        if (navigator.share) await navigator.share({ title: root.dataset.title || document.title, url: window.location.href });
        else {
          // `copyText` falls back to the selection trick, so an insecure origin
          // or a refused permission no longer reports "请手动复制".
          const copied = await copyText(window.location.href);
          if (copyLabel) copyLabel.textContent = copied ? '已复制链接' : '请手动复制';
        }
      } catch (error) {
        // Dismissing the native share sheet rejects with AbortError; that is
        // the reader changing their mind, not a failure worth reporting.
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (copyLabel) copyLabel.textContent = '请手动复制';
      }
      window.setTimeout(() => { if (copyLabel) copyLabel.textContent = '分享'; }, 1800);
    });
    sync();
  });
};

document.addEventListener('astro:page-load', initArticleTools);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initArticleTools, { once: true });
else initArticleTools();

