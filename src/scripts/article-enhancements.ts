// Article-only progressive enhancements. Every scroll-driven part of this
// module rides the shared animation frame from `lib/scroll`, and the reading
// history is written sparingly: localStorage is synchronous, and writing it for
// every scroll event causes visible jank on long posts.
import { SITE } from '../config/site';
import { initArticleCode } from './article-code';
import { initArticleLightbox } from './article-lightbox';
import { closeDialog, isDialogOpen, openDialog } from '../lib/compat';
import { reducedMotionQuery } from '../lib/media';
import { onScrollFrame } from '../lib/scroll';
import { readJsonArray, writeJson } from '../lib/storage';

declare global {
  interface Window {
    __siteArticleEnhancementsCleanup?: () => void;
  }
}

type PendingHistory = { progress: number; completed: boolean };
type HistoryEntry = { slug: string; at: number; progress: number; completed: boolean };
type OutlineEntry = { slug: string; heading: HTMLElement; title: string };

const HISTORY_LIMIT = 20;
const HISTORY_MIN_PROGRESS = 0.02;
const HISTORY_COMPLETE_PROGRESS = 0.98;
const HISTORY_DELTA = 0.03;
const RESUME_MAX_SCROLL_Y = 80;
const RESUME_MIN_PROGRESS = 0.08;
const RESUME_MAX_PROGRESS = 0.95;
const RESUME_TIMEOUT_MS = 9000;

const cleanupArticleEnhancements = () => {
  const cleanup = window.__siteArticleEnhancementsCleanup;
  window.__siteArticleEnhancementsCleanup = undefined;
  cleanup?.();
};

const keepLinkInView = (container: HTMLElement, link: HTMLElement, reduceMotion: boolean) => {
  const viewHeight = container.clientHeight;
  if (viewHeight <= 0) return;
  const linkTop = link.offsetTop;
  const linkBottom = linkTop + link.offsetHeight;
  const viewTop = container.scrollTop;
  const margin = Math.min(72, viewHeight * 0.22);
  if (linkTop >= viewTop + margin && linkBottom <= viewTop + viewHeight - margin) return;
  const target = Math.max(0, linkTop - viewHeight * 0.36);
  container.scrollTo({ top: target, behavior: reduceMotion ? 'auto' : 'smooth' });
};

const initArticleEnhancements = () => {
  const progress = document.querySelector('[data-reading-progress]');
  const article = document.querySelector('article[data-article]');
  const body = article?.querySelector('[data-article-body]');
  if (!(progress instanceof HTMLElement) || !(article instanceof HTMLElement) || !(body instanceof HTMLElement)) return;
  // The guard has to run BEFORE the teardown, not after it. `astro:page-load`
  // fires for the initial document as well as for every navigation, so on a
  // cold load this function is entered twice for the same article. Tearing
  // down first and bailing second left the article marked as enhanced with no
  // scroll listener at all: the progress bar stayed at scaleX(0) and the whole
  // first visit to a post was never written to the reading history. A second
  // call for an element that is already wired is a no-op; an element that has
  // just been swapped in still tears down whatever the previous one left.
  if (article.dataset.enhanced === '1') return;
  cleanupArticleEnhancements();
  article.dataset.enhanced = '1';

  // One controller owns every listener this module adds to the article, so
  // teardown is a single call and a listener can never outlive its element.
  const controller = new AbortController();
  const { signal } = controller;
  const reducedMotion = reducedMotionQuery();
  const historyKey = SITE.READING_HISTORY_STORAGE_KEY;
  const slug = article.dataset.slug || '';
  let historyTimer = 0;
  let measureTimer = 0;
  let tocScrollTimer = 0;
  let pendingHistory: PendingHistory | null = null;
  let lastStoredProgress = -1;
  let lastProgress = -1;
  let lastProgressPct = -1;

  // Populate the tablet/mobile TOC drawer by cloning the desktop outline once,
  // avoiding a third copy of all heading links in the SSR HTML payload.
  const tocSource = article.querySelector<HTMLElement>('[data-toc-source]');
  const tocScroll = article.querySelector<HTMLElement>('[data-toc-scroll]');
  const tocDrawer = article.querySelector<HTMLDialogElement>('[data-toc-drawer]');
  const tocDrawerNav = article.querySelector<HTMLElement>('[data-toc-drawer-nav]');
  const tocOpenBtn = article.querySelector<HTMLButtonElement>('[data-toc-open]');
  const mobileToc = article.querySelector<HTMLDetailsElement>('[data-mobile-toc]');
  const tocCurrentEls = [...article.querySelectorAll<HTMLElement>('[data-toc-current]')];
  const tocProgressEls = [...article.querySelectorAll<HTMLElement>('[data-toc-progress]')];

  if (tocSource && tocDrawerNav && tocDrawerNav.childElementCount === 0) {
    const clonedList = tocSource.cloneNode(true) as HTMLElement;
    clonedList.removeAttribute('data-toc-source');
    clonedList.className = '';
    tocDrawerNav.append(clonedList);
  }

  // Group every TOC anchor (desktop rail, inline collapsible, floating drawer)
  // by heading slug so all three stay highlighted in sync.
  const linksBySlug = new Map<string, HTMLAnchorElement[]>();
  const desktopLinkBySlug = new Map<string, HTMLAnchorElement>();
  const drawerLinkBySlug = new Map<string, HTMLAnchorElement>();
  const outline: OutlineEntry[] = [];
  const seenSlugs = new Set<string>();

  const tocSlugOf = (link: HTMLAnchorElement) => link.dataset.tocLink || (link.getAttribute('href') || '').replace(/^#/, '');

  article.querySelectorAll<HTMLAnchorElement>('[data-toc-link]').forEach((link) => {
    const id = tocSlugOf(link);
    if (!id) return;
    const list = linksBySlug.get(id);
    if (list) list.push(link);
    else linksBySlug.set(id, [link]);

    if (tocScroll?.contains(link)) desktopLinkBySlug.set(id, link);
    else if (tocDrawerNav?.contains(link)) drawerLinkBySlug.set(id, link);

    if (!seenSlugs.has(id)) {
      seenSlugs.add(id);
      const heading = document.getElementById(id);
      if (heading) {
        outline.push({ slug: id, heading, title: (link.textContent || '').trim() });
      }
    }
  });

  let headingPositions: number[] = [];
  let measuredOutline = outline;
  let activeSlug = '';
  let contentStart = 0;
  let scrollable = 0;
  let tocFabThreshold = 320;
  let tocFabVisible = false;
  let desktopTocVisible = false;

  // Cache geometry when layout changes; scroll frames only read scrollY.
  // Completion ends at the prose, before recommendations and comments.
  const measure = () => {
    measureTimer = 0;
    const scrollY = window.scrollY;
    const bounds = body.getBoundingClientRect();
    contentStart = Math.max(0, bounds.top + scrollY - 96);
    scrollable = Math.max(1, bounds.bottom + scrollY - window.innerHeight - contentStart);
    if (mobileToc && mobileToc.getClientRects().length > 0) {
      tocFabThreshold = Math.max(160, mobileToc.getBoundingClientRect().bottom + scrollY - 72);
    } else {
      tocFabThreshold = Math.max(240, contentStart);
    }
    desktopTocVisible = Boolean(tocScroll && tocScroll.getClientRects().length > 0);
    measuredOutline = outline.filter(({ heading }) => heading.getClientRects().length > 0);
    headingPositions = measuredOutline.map(({ heading }) => heading.getBoundingClientRect().top + scrollY);
    updateProgress();
  };

  // Coalesce bursts of resize, disclosure toggles and lazy image loads into one layout pass.
  const scheduleMeasure = () => {
    if (measureTimer) return;
    measureTimer = window.setTimeout(() => {
      if (!signal.aborted) measure();
    }, 0);
  };

  const syncTocFab = () => {
    if (!tocOpenBtn || desktopTocVisible) return;
    const next = window.scrollY > tocFabThreshold;
    if (next === tocFabVisible) return;
    tocFabVisible = next;
    tocOpenBtn.classList.toggle('is-visible', next);
  };

  const syncProgressText = (value: number) => {
    const pct = Math.round(value * 100);
    if (pct === lastProgressPct) return;
    lastProgressPct = pct;
    const label = `${pct}%`;
    tocProgressEls.forEach((el) => { el.textContent = label; });
  };

  const updateOutline = () => {
    let low = 0;
    let high = headingPositions.length;
    const position = window.scrollY + 112;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (headingPositions[middle] <= position) low = middle + 1;
      else high = middle;
    }
    const nextEntry = measuredOutline[low - 1] ?? null;
    const nextSlug = nextEntry?.slug ?? '';
    if (nextSlug === activeSlug) return;

    if (activeSlug) {
      linksBySlug.get(activeSlug)?.forEach((link) => {
        link.classList.remove('is-active');
        link.removeAttribute('aria-current');
      });
    }

    activeSlug = nextSlug;

    if (activeSlug) {
      linksBySlug.get(activeSlug)?.forEach((link) => {
        link.classList.add('is-active');
        link.setAttribute('aria-current', 'location');
      });
      if (tocScroll && desktopTocVisible) {
        const desktopLink = desktopLinkBySlug.get(activeSlug);
        if (desktopLink) {
          window.clearTimeout(tocScrollTimer);
          tocScrollTimer = window.setTimeout(() => {
            tocScrollTimer = 0;
            if (!signal.aborted && desktopTocVisible) keepLinkInView(tocScroll, desktopLink, reducedMotion.matches);
          }, 0);
        }
      }
    }

    const currentTitle = nextEntry?.title ?? '';
    tocCurrentEls.forEach((el) => { el.textContent = currentTitle; });
  };

  const flushHistory = () => {
    window.clearTimeout(historyTimer);
    historyTimer = 0;
    if (!slug || !pendingHistory) return;
    const { progress: progressValue, completed } = pendingHistory;
    pendingHistory = null;
    if (!completed && Math.abs(progressValue - lastStoredProgress) < HISTORY_DELTA) return;
    const history = readJsonArray<HistoryEntry>(historyKey).filter((item) => item?.slug !== slug);
    history.unshift({ slug, at: Date.now(), progress: progressValue, completed });
    writeJson(historyKey, history.slice(0, HISTORY_LIMIT));
    lastStoredProgress = progressValue;
  };

  const scheduleHistory = (progressValue: number) => {
    if (progressValue <= HISTORY_MIN_PROGRESS) return;
    const completed = progressValue >= HISTORY_COMPLETE_PROGRESS;
    if (completed && lastStoredProgress >= HISTORY_COMPLETE_PROGRESS) return;
    pendingHistory = { progress: progressValue, completed };
    if (completed) flushHistory();
    else if (!historyTimer) historyTimer = window.setTimeout(flushHistory, 4000);
  };

  const updateProgress = () => {
    const value = Math.min(1, Math.max(0, (window.scrollY - contentStart) / scrollable));
    const rounded = Math.round(value * 10000) / 10000;
    if (rounded !== lastProgress) {
      lastProgress = rounded;
      progress.style.transform = `scaleX(${rounded})`;
    }
    syncProgressText(value);
    syncTocFab();
    scheduleHistory(value);
    updateOutline();
  };
  window.addEventListener('pagehide', flushHistory, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushHistory();
  }, { signal });

  // Offer to jump back when the reader left this post part-way through. Read
  // before any new history is written, and never when a #fragment already
  // decided where the page should be.
  let resumeButton: HTMLButtonElement | null = null;
  let resumeTimer = 0;
  const dismissResume = () => {
    window.clearTimeout(resumeTimer);
    resumeButton?.remove();
    resumeButton = null;
  };
  const entry = readJsonArray<HistoryEntry>(historyKey).find((item) => item?.slug === slug);
  const previous = Number(entry?.progress);
  if (slug && !window.location.hash && window.scrollY < RESUME_MAX_SCROLL_Y && !entry?.completed && previous > RESUME_MIN_PROGRESS && previous < RESUME_MAX_PROGRESS) {
    lastStoredProgress = previous;
    resumeButton = document.createElement('button');
    resumeButton.type = 'button';
    resumeButton.className = 'btn-brutal reading-resume';
    resumeButton.textContent = `继续上次阅读（${Math.round(previous * 100)}%）`;
    resumeButton.addEventListener('click', () => {
      window.scrollTo({ top: contentStart + scrollable * previous, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
      dismissResume();
    }, { signal });
    document.body.append(resumeButton);
    resumeTimer = window.setTimeout(dismissResume, RESUME_TIMEOUT_MS);
  }

  initArticleCode(article, signal);
  // Eager on purpose: a click on a screenshot must open the dialog on that
  // click. The bookmark chips and the comment embed are lazy instead.
  const closeLightbox = initArticleLightbox(article, signal);

  // Close the collapsible mobile TOC after jumping to a section so the target
  // heading is immediately visible.
  if (mobileToc) {
    mobileToc.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('[data-mobile-toc-link]')) {
        mobileToc.open = false;
      }
    }, { signal });
  }

  // Tablet & mobile floating TOC drawer / bottom sheet.
  const closeTocDrawer = () => {
    if (!tocDrawer || !isDialogOpen(tocDrawer)) return;
    closeDialog(tocDrawer);
    tocOpenBtn?.setAttribute('aria-expanded', 'false');
  };

  if (tocDrawer && tocOpenBtn) {
    tocOpenBtn.addEventListener('click', () => {
      if (isDialogOpen(tocDrawer)) {
        closeTocDrawer();
        return;
      }
      openDialog(tocDrawer);
      tocOpenBtn.setAttribute('aria-expanded', 'true');
      if (tocDrawerNav && activeSlug) {
        const drawerLink = drawerLinkBySlug.get(activeSlug);
        if (drawerLink) keepLinkInView(tocDrawerNav, drawerLink, true);
      }
    }, { signal });

    tocDrawer.addEventListener('click', (event) => {
      if (event.target === tocDrawer) {
        closeTocDrawer();
        return;
      }
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[data-toc-close]')) {
        closeTocDrawer();
        return;
      }
      const link = event.target.closest<HTMLAnchorElement>('[data-toc-link]');
      if (link) {
        event.preventDefault();
        const id = tocSlugOf(link);
        closeTocDrawer();
        const target = id ? document.getElementById(id) : null;
        if (target) {
          target.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
          try { history.replaceState(null, '', `#${encodeURIComponent(id)}`); } catch {}
        }
      }
    }, { signal });

    tocDrawer.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeTocDrawer();
    }, { signal });

    tocDrawer.addEventListener('close', () => {
      tocOpenBtn.setAttribute('aria-expanded', 'false');
    }, { signal });
  }

  measure();
  const stopScroll = onScrollFrame(updateProgress);
  window.addEventListener('resize', scheduleMeasure, { passive: true, signal });
  window.addEventListener('load', scheduleMeasure, { once: true, signal });
  article.addEventListener('load', scheduleMeasure, { capture: true, signal });
  article.addEventListener('toggle', scheduleMeasure, { capture: true, signal });
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleMeasure) : null;
  observer?.observe(article);
  void document.fonts.ready.then(() => { if (!signal.aborted) scheduleMeasure(); });

  window.__siteArticleEnhancementsCleanup = () => {
    stopScroll();
    window.clearTimeout(measureTimer);
    window.clearTimeout(tocScrollTimer);
    controller.abort();
    dismissResume();
    closeTocDrawer();
    flushHistory();
    observer?.disconnect();
    closeLightbox?.();
  };
};

document.addEventListener('astro:page-load', initArticleEnhancements);
// Tear down before ANY navigation, not only before the next article: otherwise
// scrolling a non-article page keeps recording progress for the post just left.
document.addEventListener('astro:before-swap', cleanupArticleEnhancements);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initArticleEnhancements, { once: true });
else initArticleEnhancements();
