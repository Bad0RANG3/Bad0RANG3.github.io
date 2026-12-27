import { closeDialog as closeNativeDialog, isDialogOpen, openDialog } from '../lib/compat';
import { reducedMotionQuery } from '../lib/media';

export const initArticleLightbox = (article: HTMLElement, signal: AbortSignal): (() => void) => {
  // Images: one dialog per article, created lazily on first zoom and reused so
  // ←/→ walk every screenshot in document order. An image inside a link keeps
  // its own target.
  const zoomables = [...article.querySelectorAll<HTMLImageElement>('img')].filter((img) => !img.closest('a'));
  if (!zoomables.length) return () => {};

  const indexOfImage = new Map<HTMLImageElement, number>();
  zoomables.forEach((img, position) => {
    indexOfImage.set(img, position);
    img.tabIndex = 0;
    // role="button" drops the implicit image role and with it `alt` as a
    // name source, so the label is spelled out; an empty alt still needs one.
    img.setAttribute('role', 'button');
    if (!img.hasAttribute('aria-label')) {
      const label = img.alt.trim();
      img.setAttribute('aria-label', label ? `查看大图：${label}` : '查看大图');
    }
  });

  let dialog: HTMLDialogElement | null = null;
  let enlarged: HTMLImageElement | null = null;
  let caption: HTMLParagraphElement | null = null;
  let counter: HTMLSpanElement | null = null;
  let meta: HTMLDivElement | null = null;
  let index = 0;
  let zoomed = false;
  let trigger: HTMLImageElement | null = null;
  const reducedMotion = reducedMotionQuery();

  const setZoom = (value: boolean) => {
    zoomed = value;
    if (!dialog) return;
    dialog.classList.toggle('is-zoomed', zoomed);
    if (!zoomed) dialog.scrollTo({ top: 0, left: 0 });
  };

  const render = () => {
    if (!dialog || !enlarged || !caption || !counter || !meta) return;
    const source = zoomables[index];
    const text = source.closest('figure')?.querySelector('figcaption')?.textContent?.trim() || source.alt.trim();
    const width = Number(source.getAttribute('width')) || source.naturalWidth;
    const height = Number(source.getAttribute('height')) || source.naturalHeight;
    if (width > 0 && height > 0) {
      enlarged.width = width;
      enlarged.height = height;
    }
    // Prefer the full-resolution `src` attribute when zoomed so responsive
    // small-viewport `srcset` candidates never look soft inside the lightbox.
    enlarged.src = source.getAttribute('src') || source.currentSrc || source.src;
    caption.textContent = text;
    caption.hidden = !text;
    counter.textContent = `${index + 1} / ${zoomables.length}`;
    counter.hidden = zoomables.length < 2;
    meta.hidden = caption.hidden && counter.hidden;
    dialog.setAttribute('aria-label', `${zoomables.length > 1 ? `图片 ${index + 1} / ${zoomables.length}` : '查看大图'}${text ? `：${text}` : ''}`);
  };

  const closeDialog = () => {
    if (!dialog || !isDialogOpen(dialog) || dialog.classList.contains('is-closing')) return;
    if (reducedMotion.matches) closeNativeDialog(dialog);
    else dialog.classList.add('is-closing');
  };

  const step = (delta: number) => {
    index = (index + delta + zoomables.length) % zoomables.length;
    if (zoomed) setZoom(false);
    render();
    if (enlarged && !reducedMotion.matches) {
      enlarged.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    }
  };

  const ensureDialog = () => {
    if (dialog) return dialog;
    const el = document.createElement('dialog');
    el.className = 'image-lightbox';
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = '<button type="button" class="image-lightbox-close" aria-label="关闭大图">×</button>'
      + '<div class="image-lightbox-frame">'
      + '<img class="image-lightbox-image" alt="" decoding="async">'
      + '<div class="image-lightbox-meta"><p class="image-lightbox-caption"></p><span class="image-lightbox-counter"></span></div>'
      + '</div>';
    document.body.append(el);
    dialog = el;
    enlarged = el.querySelector('.image-lightbox-image');
    caption = el.querySelector('.image-lightbox-caption');
    counter = el.querySelector('.image-lightbox-counter');
    meta = el.querySelector('.image-lightbox-meta');

    const finishClose = (event: AnimationEvent) => {
      if (!el.classList.contains('is-closing')) return;
      if (event.animationName !== 'lightbox-fade-out' && event.animationName !== 'lightbox-out') return;
      el.classList.remove('is-closing');
      closeNativeDialog(el);
    };
    el.addEventListener('animationend', finishClose);
    el.addEventListener('animationcancel', finishClose);

    if (zoomables.length > 1) {
      (['prev', 'next'] as const).forEach((direction) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'image-lightbox-nav';
        button.dataset.direction = direction;
        button.setAttribute('aria-label', direction === 'prev' ? '上一张（← 键）' : '下一张（→ 键）');
        button.textContent = direction === 'prev' ? '‹' : '›';
        el.append(button);
      });
    }

    el.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.image-lightbox-close')) {
        closeDialog();
        return;
      }
      const direction = target?.closest<HTMLElement>('.image-lightbox-nav')?.dataset.direction;
      if (direction) {
        step(direction === 'prev' ? -1 : 1);
        return;
      }
      if (target?.closest('.image-lightbox-image')) {
        setZoom(!zoomed);
        return;
      }
      if (event.target !== el) return;
      if (zoomed) setZoom(false);
      else closeDialog();
    });
    el.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeDialog();
    });
    el.addEventListener('keydown', (event) => {
      if (zoomables.length < 2 || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
      event.preventDefault();
      step(event.key === 'ArrowRight' ? 1 : -1);
    });
    el.addEventListener('close', () => {
      el.classList.remove('is-closing');
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    });
    return el;
  };

  const open = (at: number, origin: HTMLImageElement) => {
    const el = ensureDialog();
    if (isDialogOpen(el)) return;
    index = at;
    trigger = origin;
    setZoom(false);
    render();
    openDialog(el);
  };

  // Single delegated pair instead of 2 × N listeners across every screenshot.
  article.addEventListener('click', (event) => {
    const img = event.target instanceof HTMLImageElement ? event.target : null;
    if (!img) return;
    const at = indexOfImage.get(img);
    if (at !== undefined) open(at, img);
  }, { signal });

  article.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const img = event.target instanceof HTMLImageElement ? event.target : null;
    if (!img) return;
    const at = indexOfImage.get(img);
    if (at === undefined) return;
    event.preventDefault();
    open(at, img);
  }, { signal });

  return () => {
    if (dialog) {
      if (isDialogOpen(dialog)) closeNativeDialog(dialog);
      dialog.remove();
      dialog = null;
    }
  };
};
