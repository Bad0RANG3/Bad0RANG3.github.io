// Site search. Loaded on demand by bootstrap.ts the first time a visitor opens
// search, so the controller stays out of every page's HTML and is cached like
// any other bundle. The dialog markup lives in SearchModal.astro and is
// replaced on each ClientRouter navigation; the fetched index lives here at
// module scope, so it is downloaded at most once per visit.
import { LAYOUT } from '../config/ui';
import { closeDialog, openDialog } from '../lib/compat';
import type { SearchDocument } from '../lib/search';

interface IndexedDocument extends SearchDocument {
  searchText: string;
  titleText: string;
  tagText: string;
  descriptionText: string;
  bodyText: string;
  badgesHtml: string;
  metaHtml: string;
}

interface SearchUi {
  modal: HTMLDialogElement;
  input: HTMLInputElement;
  results: HTMLElement;
  footer: HTMLElement;
  filters: HTMLElement | null;
}

const TYPE_LABELS: Record<string, string> = { all: '全部', post: '文章', thought: '碎碎念', project: '项目', tool: '工具' };
const MESSAGE_CLASS = 'px-4 py-8 text-center text-sm text-base-content/70';

let documents: IndexedDocument[] = [];
let loadPromise: Promise<void> | null = null;
let activeType = 'all';
let renderFrame = 0;

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tokens = (query: string) => query.toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0, 8);
const message = (html: string) => `<div class="${MESSAGE_CLASS}">${html}</div>`;

const buildMatcher = (queryTokens: string[]): RegExp | null => {
  if (!queryTokens.length) return null;
  const patterns = queryTokens.map(escapeRegExp).sort((a, b) => b.length - a.length);
  return new RegExp(patterns.join('|'), 'gi');
};

// Highlight in ONE pass over raw text with a matcher compiled once per render.
const highlight = (value: unknown, matcher: RegExp | null) => {
  const text = String(value ?? '');
  if (!matcher) return escapeHtml(text);
  matcher.lastIndex = 0;
  let html = '';
  let cursor = 0;
  for (let match = matcher.exec(text); match !== null; match = matcher.exec(text)) {
    const index = match.index;
    html += `${escapeHtml(text.slice(cursor, index))}<mark class="rounded bg-primary/20 px-0.5 text-inherit">${escapeHtml(match[0])}</mark>`;
    cursor = index + match[0].length;
    if (!match[0].length) break;
  }
  return html + escapeHtml(text.slice(cursor));
};

// Lower-cased haystacks and static badge/meta markup are computed once on load,
// never per keystroke × document.
const prepare = (item: SearchDocument): IndexedDocument => {
  const badges = [
    item.category ? `<span class="badge badge-sm">${escapeHtml(item.category)}</span>` : '',
    item.series ? `<span class="badge badge-sm">系列：${escapeHtml(item.series)}</span>` : '',
    ...(item.tags || []).slice(0, 4).map((tag) => `<span class="badge badge-ghost badge-xs">#${escapeHtml(tag)}</span>`),
  ].join('');
  const metaHtml = item.date
    ? `<time class="shrink-0 text-xs text-base-content/70" datetime="${escapeHtml(item.date)}">${escapeHtml(item.date)}</time>`
    : `<span class="shrink-0 text-xs text-base-content/70">${escapeHtml(TYPE_LABELS[item.type] ?? '')}</span>`;
  return {
    ...item,
    searchText: [item.title, item.description, item.body, ...(item.tags || []), item.category, item.series].filter(Boolean).join(' ').toLowerCase(),
    titleText: String(item.title || '').toLowerCase(),
    tagText: (item.tags || []).join(' ').toLowerCase(),
    descriptionText: String(item.description || '').toLowerCase(),
    bodyText: String(item.body || '').toLowerCase(),
    badgesHtml: badges,
    metaHtml,
  };
};

const score = (item: IndexedDocument, queryTokens: string[]) => queryTokens.reduce((total, token) => total
  + (item.titleText.includes(token) ? 20 : 0)
  + (item.tagText.includes(token) ? 12 : 0)
  + (item.descriptionText.includes(token) ? 8 : 0)
  + (item.searchText.includes(token) ? 2 : 0), item.featured ? 3 : 0);

const excerpt = (item: IndexedDocument, firstToken: string) => {
  if (!firstToken) return item.description;
  const source = item.body || item.description || '';
  const haystack = item.body ? item.bodyText : item.descriptionText;
  const index = haystack.indexOf(firstToken);
  if (index < 0) return item.description;
  const start = Math.max(0, index - 55);
  return `${start > 0 ? '…' : ''}${source.slice(start, index + 130)}${index + 130 < source.length ? '…' : ''}`;
};

const getUi = (): SearchUi | null => {
  const modal = document.getElementById('search-modal');
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');
  const footer = document.getElementById('search-footer');
  if (!(modal instanceof HTMLDialogElement) || !(input instanceof HTMLInputElement) || !results || !footer) return null;
  return { modal, input, results, footer, filters: document.getElementById('search-filters') };
};

const renderFilters = ({ filters }: SearchUi) => {
  if (!filters) return;
  const types = [...new Set(documents.map((item) => item.type).filter(Boolean))];
  filters.hidden = types.length < 2;
  if (filters.hidden) return;
  filters.innerHTML = ['all', ...types].map((type) => `<button type="button" data-search-type="${escapeHtml(type)}" aria-pressed="${activeType === type}" class="chip-signal">${escapeHtml(TYPE_LABELS[type] ?? type)}</button>`).join('');
};

const render = (ui: SearchUi) => {
  const query = ui.input.value;
  const queryTokens = tokens(query);
  const matcher = buildMatcher(queryTokens);
  const firstToken = queryTokens[0] ?? '';
  let items = activeType === 'all'
    ? documents
    : documents.filter((item) => item.type === activeType);
  let partialMatch = false;
  if (queryTokens.length) {
    const strict = items.filter((item) => queryTokens.every((token) => item.searchText.includes(token)));
    if (strict.length || queryTokens.length === 1) {
      items = strict.sort((a, b) => score(b, queryTokens) - score(a, queryTokens) || b.date.localeCompare(a.date));
    } else {
      partialMatch = true;
      items = items
        .map((item) => ({
          item,
          hits: queryTokens.reduce((n, token) => n + (item.searchText.includes(token) ? 1 : 0), 0),
        }))
        .filter((entry) => entry.hits > 0)
        .sort((a, b) => b.hits - a.hits || score(b.item, queryTokens) - score(a.item, queryTokens) || b.item.date.localeCompare(a.item.date))
        .map((entry) => entry.item);
    }
  } else {
    items = items.slice(0, LAYOUT.SEARCH_DEFAULT_COUNT);
  }
  if (!items.length) {
    ui.results.innerHTML = message('没有找到匹配内容。试试标题、标签或正文里的其他关键词。');
    ui.footer.textContent = '0 个结果';
    ui.footer.classList.remove('hidden');
    return;
  }
  const total = items.length;
  ui.results.innerHTML = items.slice(0, 50).map((item) => `<a href="${escapeHtml(item.url)}" class="block border-b border-base-content/5 px-4 py-3 transition-colors last:border-0 hover:bg-base-200 focus:bg-base-200">
    <div class="flex items-start justify-between gap-3"><span class="text-sm font-bold text-base-content">${highlight(item.title, matcher)}</span>${item.metaHtml}</div>
    <p class="mt-1 line-clamp-2 text-xs leading-5 text-base-content/80">${highlight(excerpt(item, firstToken), matcher)}</p>
    <div class="mt-2 flex flex-wrap gap-1.5">${item.badgesHtml}</div>
  </a>`).join('');
  ui.footer.classList.remove('hidden');
  ui.footer.textContent = `${partialMatch ? '部分匹配 · ' : ''}${total} 个结果${total > 50 ? ' · 显示前 50 个，请缩小搜索范围' : queryTokens.length ? ' · ↑↓ 选择 · Enter 打开 · Esc 关闭' : ' · 输入关键词搜索全文 · Esc 关闭'}`;
};

const scheduleRender = (ui: SearchUi) => {
  if (renderFrame) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = 0;
    if (documents.length) render(ui);
  });
};

// One in-flight request shared by every open(); a failed load clears it so
// the next open retries.
const load = (ui: SearchUi) => {
  if (documents.length) return Promise.resolve();
  if (loadPromise) return loadPromise;
  ui.results.innerHTML = message('正在加载搜索索引...');
  loadPromise = (async () => {
    try {
      const response = await fetch(ui.modal.dataset.indexUrl || '', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload: unknown = await response.json();
      documents = Array.isArray(payload) ? payload.map(prepare) : [];
      if (!documents.length) ui.results.innerHTML = message('搜索索引是空的。');
    } catch {
      ui.results.innerHTML = message(`搜索索引加载失败，请直接浏览<a class="ml-1 font-bold text-primary underline" href="${escapeHtml(ui.modal.dataset.postsUrl || '')}">文章列表</a>。`);
    } finally {
      loadPromise = null;
    }
  })();
  return loadPromise;
};

// Each navigation brings a fresh dialog, so listeners are bound per element.
const bind = (ui: SearchUi) => {
  if (ui.modal.dataset.bound === '1') return;
  ui.modal.dataset.bound = '1';
  ui.input.addEventListener('input', (event) => {
    if (!(event instanceof InputEvent && event.isComposing) && documents.length) scheduleRender(ui);
  });
  ui.input.addEventListener('compositionend', () => { if (documents.length) scheduleRender(ui); });
  ui.modal.querySelector('[data-search-close]')?.addEventListener('click', () => closeDialog(ui.modal));
  ui.modal.querySelector('.modal-backdrop button')?.addEventListener('click', (event) => {
    if (typeof ui.modal.showModal !== 'function') {
      event.preventDefault();
      closeDialog(ui.modal);
    }
  });
  ui.modal.addEventListener('close', () => {
    if (renderFrame) {
      cancelAnimationFrame(renderFrame);
      renderFrame = 0;
    }
    document.documentElement.classList.remove('dialog-open');
    const desktopSearch = document.getElementById('search-btn');
    if (!desktopSearch?.getClientRects().length) document.getElementById('mobile-menu-btn')?.focus();
  });
  ui.modal.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    const links = [...ui.results.querySelectorAll<HTMLAnchorElement>('a')];
    const current = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (event.key === 'ArrowDown' && (document.activeElement === ui.input || current >= 0)) {
      event.preventDefault();
      links[Math.min(current + 1, links.length - 1)]?.focus();
    } else if (event.key === 'ArrowUp' && current >= 0) {
      event.preventDefault();
      if (current === 0) ui.input.focus();
      else links[current - 1]?.focus();
    } else if (event.key === 'Enter' && document.activeElement === ui.input && links.length) {
      event.preventDefault();
      links[0].click();
    }
  });
  ui.results.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a')) closeDialog(ui.modal);
  });
  ui.filters?.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-search-type]') : null;
    if (!button) return;
    activeType = button.dataset.searchType || 'all';
    renderFilters(ui);
    render(ui);
  });
};

export const openSearch = () => {
  const ui = getUi();
  if (!ui) return;
  bind(ui);
  openDialog(ui.modal);
  ui.input.value = '';
  activeType = 'all';
  // Only render once the index is in memory; until then load() owns the
  // results pane, and its failure message must not be replaced by "no match".
  void load(ui).then(() => {
    if (!documents.length) return;
    renderFilters(ui);
    render(ui);
  });
  window.setTimeout(() => ui.input.focus(), LAYOUT.SEARCH_FOCUS_DELAY);
};
