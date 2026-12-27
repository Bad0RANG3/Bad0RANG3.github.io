/**
 * Shared `MediaQueryList` helpers so motion, pointer, and color-scheme queries live in one place.
 */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)';
const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)';

export const reducedMotionQuery = () => window.matchMedia(REDUCED_MOTION_QUERY);
export const finePointerQuery = () => window.matchMedia(FINE_POINTER_QUERY);
export const prefersDarkQuery = () => window.matchMedia(DARK_SCHEME_QUERY);
export const prefersReducedMotion = () => reducedMotionQuery().matches;
export const hasFinePointer = () => finePointerQuery().matches;
