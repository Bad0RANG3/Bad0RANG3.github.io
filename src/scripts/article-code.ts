import { copyText } from '../lib/clipboard';
import { reducedMotionQuery } from '../lib/media';

export const initArticleCode = (article: HTMLElement, signal: AbortSignal) => {
  // Code blocks and copy chips are wrapped at build time (`rehype-wrap-code.mjs`)
  // so no `<pre>` subtree is detached or shifted after first paint.
  const reduceMotion = reducedMotionQuery();

  // Tabbed code groups. The markup is server-rendered, so the bar and panels
  // are already in place before this runs; without this script every panel
  // stays visible and stacked, which is degraded but readable. Wiring only
  // hides the panels that are not selected, so nothing is ever unreachable
  // because a bundle failed.
  article.querySelectorAll<HTMLElement>('[data-code-tabs]').forEach((group) => {
    const tabs = [...group.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const panels = [...group.querySelectorAll<HTMLElement>('[role="tabpanel"]')];
    if (tabs.length < 2 || tabs.length !== panels.length) return;
    const bar = group.querySelector<HTMLElement>('.code-tabs-tabs') ?? group.querySelector<HTMLElement>('.code-tabs-bar');

    const activate = (index: number, focus = false, scrollIntoView = true) => {
      const next = Math.min(Math.max(index, 0), tabs.length - 1);
      tabs.forEach((tab, position) => {
        const selected = position === next;
        tab.setAttribute('aria-selected', selected ? 'true' : 'false');
        tab.tabIndex = selected ? 0 : -1;
        panels[position].hidden = !selected;
      });
      group.dataset.active = String(next);
      if (focus) tabs[next].focus();
      // Keep the selected pill inside the bar's viewport on a phone without
      // forcing a layout read during the initial page-load pass.
      if (bar && scrollIntoView) {
        const left = tabs[next].offsetLeft;
        const right = left + tabs[next].offsetWidth;
        if (left < bar.scrollLeft || right > bar.scrollLeft + bar.clientWidth) {
          bar.scrollTo({ left: Math.max(0, left - 12), behavior: reduceMotion.matches ? 'auto' : 'smooth' });
        }
      }
    };

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(index, false, true), { signal });
      tab.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault();
          const step = event.key === 'ArrowRight' ? 1 : -1;
          activate((index + step + tabs.length) % tabs.length, true, true);
          return;
        }
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          activate(event.key === 'Home' ? 0 : tabs.length - 1, true, true);
        }
      }, { signal });
    });

    group.dataset.ready = '1';
    activate(Number(group.dataset.active ?? 0) || 0, false, false);
  });

  // Append text-free permalink anchors using the exact ids Astro generated for
  // each heading (Astro runs rehypeHeadingIds after custom rehypePlugins).
  article.querySelectorAll<HTMLElement>('[data-article-body] h2[id], [data-article-body] h3[id], [data-article-body] h4[id]').forEach((heading) => {
    if (!heading.id || heading.querySelector('.heading-anchor')) return;
    const anchor = document.createElement('a');
    anchor.className = 'heading-anchor';
    anchor.href = `#${heading.id}`;
    anchor.setAttribute('aria-label', '复制本节链接');
    anchor.title = '复制本节链接';
    anchor.setAttribute('data-heading-anchor', '');
    heading.append(anchor);
  });

  // One delegated listener handles both code copy chips and heading anchors.
  article.addEventListener('click', async (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest<HTMLAnchorElement>('[data-heading-anchor]');
    if (anchor) {
      const hash = anchor.getAttribute('href') || '';
      if (!hash.startsWith('#')) return;
      event.preventDefault();
      const url = `${window.location.href.split('#', 1)[0]}${hash}`;
      try { history.replaceState(null, '', hash); } catch {}
      const copied = await copyText(url);
      if (signal.aborted || !copied) return;
      anchor.classList.add('is-copied');
      anchor.setAttribute('aria-label', '已复制本节链接');
      window.setTimeout(() => {
        if (signal.aborted) return;
        anchor.classList.remove('is-copied');
        anchor.setAttribute('aria-label', '复制本节链接');
      }, 1500);
      return;
    }

    const button = target?.closest('[data-copy-code]');
    if (!(button instanceof HTMLButtonElement)) return;
    // The chip sits in the bar, which is a sibling of the panel, so the code is
    // read from the nearest frame. Inside a tabbed group only the visible panel
    // counts — copying a hidden tab would ship the wrong commands silently.
    const frame = button.closest('[data-code-tabs], [data-code-block]');
    const source = frame
      ? [...frame.querySelectorAll('pre')].find((pre) => !pre.closest('[hidden]'))
      : button.parentElement?.querySelector('pre');
    // `copyText` owns the fallback, so an insecure context or a denied
    // permission still lands in "已复制" instead of telling the reader it failed.
    const copied = await copyText(source?.textContent ?? '');
    if (signal.aborted) return;
    button.textContent = copied ? '已复制' : '复制失败';
    button.classList.toggle('is-copied', copied);
    window.setTimeout(() => {
      if (signal.aborted) return;
      button.textContent = '复制';
      button.classList.remove('is-copied');
    }, 1600);
  }, { signal });
};
