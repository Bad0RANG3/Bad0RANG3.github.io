const initPostsFilter = () => {
  const root = document.querySelector<HTMLElement>('[data-posts-filter]');
  if (!root || root.dataset.bound === '1') return;
  root.dataset.bound = '1';

  const grid = root.querySelector<HTMLElement>('[data-posts-grid]');
  const countEl = root.querySelector<HTMLElement>('[data-posts-count]');
  const emptyEl = root.querySelector<HTMLElement>('[data-posts-empty]');
  const items = [...root.querySelectorAll<HTMLElement>('[data-post-item]')];
  if (!grid || !items.length) return;

  const validCategories = new Set(items.map((item) => item.dataset.category || '').filter(Boolean));
  const params = new URLSearchParams(window.location.search);
  const paramCategory = params.get('category') || 'all';
  let activeCategory = paramCategory === 'all' || validCategories.has(paramCategory) ? paramCategory : 'all';
  let activeSort: 'published' | 'updated' = params.get('sort') === 'updated' ? 'updated' : 'published';
  let appliedSort: 'published' | 'updated' = 'published';
  let featuredOnly = params.get('featured') === '1';

  const syncUrl = () => {
    const next = new URLSearchParams();
    if (activeCategory !== 'all') next.set('category', activeCategory);
    if (featuredOnly) next.set('featured', '1');
    if (activeSort !== 'published') next.set('sort', activeSort);
    const query = next.toString();
    const target = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
    try { history.replaceState(null, '', target); } catch {}
  };

  const apply = (writeUrl: boolean) => {
    if (activeSort !== appliedSort) {
      const sorted = [...items].sort((a, b) => Number(b.dataset[activeSort] || 0) - Number(a.dataset[activeSort] || 0));
      const fragment = document.createDocumentFragment();
      for (const item of sorted) fragment.append(item);
      grid.append(fragment);
      appliedSort = activeSort;
    }
    let visible = 0;
    for (const item of items) {
      const show = (activeCategory === 'all' || item.dataset.category === activeCategory)
        && (!featuredOnly || item.dataset.featured === 'true');
      if (item.hidden === show) item.hidden = !show;
      if (show) visible += 1;
    }
    if (countEl) countEl.textContent = `${visible} / ${items.length} 篇`;
    if (emptyEl && emptyEl.hidden !== (visible > 0)) emptyEl.hidden = visible > 0;
    if (writeUrl) syncUrl();
  };

  const syncButtons = () => {
    root.querySelectorAll<HTMLButtonElement>('[data-filter-category]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.filterCategory === activeCategory));
    });
    root.querySelectorAll<HTMLButtonElement>('[data-filter-sort]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.filterSort === activeSort));
    });
    const featuredBtn = root.querySelector<HTMLButtonElement>('[data-filter-featured]');
    if (featuredBtn) featuredBtn.setAttribute('aria-pressed', String(featuredOnly));
  };

  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('button') : null;
    if (!target) return;
    if (target.dataset.filterCategory !== undefined) {
      activeCategory = target.dataset.filterCategory;
      syncButtons();
      apply(true);
      return;
    }
    if (target.dataset.filterSort === 'published' || target.dataset.filterSort === 'updated') {
      activeSort = target.dataset.filterSort;
      syncButtons();
      apply(true);
      return;
    }
    if (target.hasAttribute('data-filter-featured')) {
      featuredOnly = !featuredOnly;
      syncButtons();
      apply(true);
    }
  });

  syncButtons();
  apply(false);
};

document.addEventListener('astro:page-load', initPostsFilter);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initPostsFilter, { once: true });
else initPostsFilter();
