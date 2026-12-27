import { navigate } from 'astro:transitions/client';
import { SITE } from '../config/site';
import { readJsonArray, removeStorage } from '../lib/storage';

type PostIndex = Record<string, { title: string; url: string }>;
type HistoryEntry = { slug: string; progress?: number; completed?: boolean };

const MAX_IN_PROGRESS = 6;
const CLEAR_CONFIRM_MS = 4000;

const renderItem = (post: { title: string; url: string }, meta: string) => {
  const item = document.createElement('li');
  const link = document.createElement('a');
  link.href = post.url;
  link.className = 'hard-card explore-shelf-item';
  const title = document.createElement('span');
  title.className = 'explore-shelf-item__title';
  title.textContent = post.title;
  link.append(title);
  if (meta) {
    const badge = document.createElement('span');
    badge.className = 'chip-signal shrink-0';
    badge.textContent = meta;
    link.append(badge);
  }
  item.append(link);
  return item;
};

const renderShelf = (root: HTMLElement, index: PostIndex) => {
  const shelf = root.querySelector<HTMLElement>('[data-shelf]');
  if (!shelf) return;
  const history = readJsonArray<HistoryEntry>(SITE.READING_HISTORY_STORAGE_KEY);
  const bookmarks = readJsonArray<string>(SITE.BOOKMARKS_STORAGE_KEY);
  const inProgress = history
    .filter((entry): entry is HistoryEntry => typeof entry?.slug === 'string' && Boolean(index[entry.slug]))
    .slice(0, MAX_IN_PROGRESS);
  const saved = bookmarks
    .filter((slug): slug is string => typeof slug === 'string' && Boolean(index[slug]))
    .reverse();

  const fill = (name: string, items: HTMLLIElement[]) => {
    const group = root.querySelector<HTMLElement>(`[data-shelf-group="${name}"]`);
    const list = root.querySelector(`[data-shelf-list="${name}"]`);
    if (!group || !list) return;
    list.replaceChildren(...items);
    group.hidden = items.length === 0;
  };
  fill('history', inProgress.map((entry) => renderItem(index[entry.slug], entry.completed ? '已读完' : `${Math.round((entry.progress ?? 0) * 100)}%`)));
  fill('bookmarks', saved.map((slug) => renderItem(index[slug], '')));
  shelf.hidden = inProgress.length === 0 && saved.length === 0;
};

const initExplore = () => {
  const root = document.querySelector<HTMLElement>('[data-explore]');
  if (!root || root.dataset.bound === '1') return;
  root.dataset.bound = '1';
  let index: PostIndex = {};
  try { index = JSON.parse(root.dataset.postIndex || '{}'); } catch {}

  renderShelf(root, index);
  const clearBtn = root.querySelector<HTMLButtonElement>('[data-shelf-clear]');
  let clearConfirmTimer = 0;
  const resetClearBtn = () => {
    window.clearTimeout(clearConfirmTimer);
    clearConfirmTimer = 0;
    if (!clearBtn) return;
    clearBtn.dataset.armed = 'false';
    clearBtn.textContent = '清除本地记录';
  };
  clearBtn?.addEventListener('click', () => {
    if (clearBtn.dataset.armed !== 'true') {
      clearBtn.dataset.armed = 'true';
      clearBtn.textContent = '再点一次确认清除';
      clearConfirmTimer = window.setTimeout(resetClearBtn, CLEAR_CONFIRM_MS);
      return;
    }
    resetClearBtn();
    removeStorage(SITE.READING_HISTORY_STORAGE_KEY);
    removeStorage(SITE.BOOKMARKS_STORAGE_KEY);
    renderShelf(root, index);
  });

  const urls = Object.values(index).map((post) => post.url);
  root.querySelector('#random-post')?.addEventListener('click', () => {
    if (urls.length) void navigate(urls[Math.floor(Math.random() * urls.length)]);
  });
};

document.addEventListener('astro:page-load', initExplore);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initExplore, { once: true });
else initExplore();
