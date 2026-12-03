/**
 * Tiny compatibility helpers so interactive chrome degrades cleanly down to
 * Safari 12 / Chrome 64 / Firefox 63 without loading polyfill bundles.
 */

/** Safari < 14 lacks `MediaQueryList.prototype.addEventListener`. */
export const onMediaChange = (
  media: MediaQueryList,
  listener: () => void,
  signal?: AbortSignal,
) => {
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', listener, signal ? { signal } : undefined);
    return;
  }
  const legacy = media as MediaQueryList & {
    addListener?: (cb: () => void) => void;
    removeListener?: (cb: () => void) => void;
  };
  legacy.addListener?.(listener);
  signal?.addEventListener('abort', () => legacy.removeListener?.(listener), { once: true });
};

const syncDialogScrollLock = () => {
  const anyOpen = Boolean(document.querySelector('dialog[open], dialog.modal-open'));
  document.documentElement.classList.toggle('dialog-open', anyOpen);
};

export const isDialogOpen = (dialog: HTMLDialogElement) =>
  Boolean(dialog.open || dialog.hasAttribute('open') || dialog.classList.contains('modal-open'));

export const openDialog = (dialog: HTMLDialogElement) => {
  if (isDialogOpen(dialog)) return;
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
    dialog.classList.add('modal-open');
  }
  syncDialogScrollLock();
};

export const closeDialog = (dialog: HTMLDialogElement) => {
  if (!isDialogOpen(dialog)) return;
  if (typeof dialog.close === 'function' && dialog.open) {
    dialog.close();
  } else {
    dialog.removeAttribute('open');
    dialog.classList.remove('modal-open');
    dialog.dispatchEvent(new Event('close'));
  }
  syncDialogScrollLock();
};
