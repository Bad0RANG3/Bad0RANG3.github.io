import './article-enhancements';
import { whenIdle } from '../lib/idle';

/**
 * Article page entry point.
 *
 * Only the always-visible half loads here: the reading-progress bar, the
 * outline highlight, the code-tab wiring and the screenshot lightbox, all owned
 * by `article-enhancements`. The lightbox stays eager on purpose — a click on a
 * screenshot has to open the dialog on that click, and a lazily fetched handler
 * answers the first one with nothing. Everything a reader has to reach for
 * after that — the bookmark and share chips, the comment embed — is fetched
 * once the page goes idle, so a visit that only reads the first screen never
 * downloads it.
 */

let extrasTask: Promise<unknown> | null = null;

const loadExtras = () => {
  extrasTask ??= import('./article-extras').catch(() => {
    extrasTask = null;
  });
  return extrasTask;
};

const warm = () => {
  void loadExtras();
};

const scheduleExtras = () => {
  const article = document.querySelector('article[data-article]');
  if (!(article instanceof HTMLElement) || article.dataset.extrasScheduled === '1') return;
  article.dataset.extrasScheduled = '1';

  // Warm the chunk on the first sign of interaction with the prose: reaching
  // for a bookmark chip is exactly when the handler should already be cached.
  article.addEventListener('pointerenter', warm, { passive: true, once: true });
  article.addEventListener('focusin', warm, { once: true });
  article.addEventListener('click', warm, { once: true });

  whenIdle(() => { void loadExtras(); }, 2200);
};

document.addEventListener('astro:page-load', scheduleExtras);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scheduleExtras, { once: true });
else scheduleExtras();
