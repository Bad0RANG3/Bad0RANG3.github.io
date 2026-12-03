/**
 * Runs `task` once the page is idle, or after a short delay on browsers that
 * never ship `requestIdleCallback` (Safari before 18).
 *
 * Everything scheduled here is an enhancement a reader can live without for a
 * few hundred milliseconds: the music island's controller, the atmosphere
 * canvas, the code-copy chips, the comment embed. None of it may compete with
 * the article's own bytes, so the work is deferred to a moment when the main
 * thread has nothing better to do — and never re-armed after it has run once.
 *
 * The `timeout` is the important half of the contract: an idle callback that
 * never fires because the page keeps scrolling would postpone the enhancement
 * indefinitely, so every caller gets a deadline as well.
 */
const DEFAULT_TIMEOUT = 1800;

export const whenIdle = (task: () => void, timeout = DEFAULT_TIMEOUT): void => {
  const run = () => {
    try {
      task();
    } catch (error) {
      // A failed enhancement must not become an unhandled rejection on a page
      // that is otherwise complete.
      console.error(error);
    }
  };
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout });
  else window.setTimeout(run, 400);
};

/**
 * The same deferral, but relative to document readiness: on a cold load the
 * `load` event has usually not fired yet when a page controller runs, and
 * scheduling idle work during the initial parse only delays first paint.
 */
export const whenPageSettled = (task: () => void, timeout = DEFAULT_TIMEOUT): void => {
  if (document.readyState === 'complete') whenIdle(task, timeout);
  else window.addEventListener('load', () => whenIdle(task, timeout), { once: true });
};
