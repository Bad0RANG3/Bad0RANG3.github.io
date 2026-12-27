import { onMediaChange } from '../lib/compat';
import { reducedMotionQuery } from '../lib/media';
import keyframes from '../data/atmosphere-keyframes.json';

// Reproduce the 640 × 480 SVG background embedded in https://synthion.space/.
// Its 87 circles share a five-second timeline, with linear interpolation of
// position, radius and opacity. The supplied keyframes encode the outward
// acceleration; do not replace them with a constant-speed particle emitter.
//
// The loop is intentionally uncapped: one paint per native animation frame, so
// a 144 Hz or 240 Hz panel plays the motion at the cadence it was authored for
// instead of a stepped-down approximation. `elapsed` accumulates the real
// frame deltas, which is what keeps the five-second period wall-clock exact —
// the field moves the same distance per second at 24 Hz and at 240 Hz.
//
// Performance architecture:
// - Keyframes are stored compacted (leading/trailing constants trimmed, binary
//   opacity stored as [start, end) intervals) and expanded once into frame-major
//   Float32Arrays (`frame * count + track`) for sequential cache-friendly reads.
// - Each of the 20 frame segments precomputes two tiny Uint8Arrays: `solid`
//   (opacity === 1 on both endpoints) and `fading` (opacity transitioning). Only
//   the ~18 active circles per frame are visited instead of scanning all 87, and
//   `globalAlpha` is set once for the entire solid batch.
// - The context transform maps the 640 × 480 source space directly onto the
//   backing store so every circle paints via `arc()` without per-circle scaling.
const PERIOD = 5000;
const STILL_PROGRESS = 0.34;
const SOURCE_WIDTH = 640;
const SOURCE_HEIGHT = 480;
const ALPHA = 0.11;
const TAU = Math.PI * 2;
const FRAMES = 21;
const SEGMENTS = FRAMES - 1;

const readAccentColor = () => {
  const styles = getComputedStyle(document.documentElement);
  const rgb = styles.getPropertyValue('--rgb-fx-accent').trim();
  if (rgb) return `rgb(${rgb})`;
  return styles.getPropertyValue('--fx-accent').trim() || 'rgb(84, 103, 232)';
};

interface TimelineData {
  count: number;
  x: Float32Array;
  y: Float32Array;
  r: Float32Array;
  o: Float32Array;
  solid: Uint8Array[];
  fading: Uint8Array[];
}

const buildTimeline = (): TimelineData => {
  const count = keyframes.n;
  const x = new Float32Array(FRAMES * count);
  const y = new Float32Array(FRAMES * count);
  const r = new Float32Array(FRAMES * count);
  const o = new Float32Array(FRAMES * count);
  const meta = keyframes.m;
  const kx = keyframes.x;
  const ky = keyframes.y;
  const kr = keyframes.r;

  let read = 0;
  for (let track = 0; track < count; track += 1) {
    const mBase = track * 4;
    const lead = meta[mBase];
    const len = meta[mBase + 1];
    const oStart = meta[mBase + 2];
    const oEnd = meta[mBase + 3];
    const xFirst = kx[read];
    const yFirst = ky[read];
    const rFirst = kr[read];
    const xLast = kx[read + len - 1];
    const yLast = ky[read + len - 1];
    const rLast = kr[read + len - 1];

    for (let f = 0; f < lead; f += 1) {
      const slot = f * count + track;
      x[slot] = xFirst;
      y[slot] = yFirst;
      r[slot] = rFirst;
    }
    for (let j = 0; j < len; j += 1) {
      const slot = (lead + j) * count + track;
      x[slot] = kx[read + j];
      y[slot] = ky[read + j];
      r[slot] = kr[read + j];
    }
    for (let f = lead + len; f < FRAMES; f += 1) {
      const slot = f * count + track;
      x[slot] = xLast;
      y[slot] = yLast;
      r[slot] = rLast;
    }
    for (let f = oStart; f < oEnd; f += 1) {
      o[f * count + track] = 1;
    }
    read += len;
  }

  const solid: Uint8Array[] = new Array(SEGMENTS);
  const fading: Uint8Array[] = new Array(SEGMENTS);
  for (let seg = 0; seg < SEGMENTS; seg += 1) {
    const base0 = seg * count;
    const base1 = (seg + 1) * count;
    const solidList: number[] = [];
    const fadingList: number[] = [];
    for (let track = 0; track < count; track += 1) {
      const o0 = o[base0 + track];
      const o1 = o[base1 + track];
      if (o0 === 1 && o1 === 1) solidList.push(track);
      else if (o0 > 0 || o1 > 0) fadingList.push(track);
    }
    solid[seg] = new Uint8Array(solidList);
    fading[seg] = new Uint8Array(fadingList);
  }

  return { count, x, y, r, o, solid, fading };
};

const timeline = buildTimeline();

export const startAtmosphere = () => {
  const canvas = document.getElementById('atmosphere-canvas');
  if (!(canvas instanceof HTMLCanvasElement) || canvas.dataset.bound === '1') return;
  const context = canvas.getContext('2d');
  if (!context) return;
  canvas.dataset.bound = '1';

  const reduceMotion = reducedMotionQuery();
  const cores = navigator.hardwareConcurrency || 0;
  const memory = (navigator as { deviceMemory?: number }).deviceMemory;
  const still = (typeof memory === 'number' && memory > 0 && memory <= 2) || (cores > 0 && cores <= 2);
  const controller = new AbortController();
  const { signal } = controller;
  let width = 0;
  let height = 0;
  let frame = 0;
  let resizeFrame = 0;
  let lastFrame = 0;
  let elapsed = 0;
  let color = readAccentColor();

  const { count, x: xs, y: ys, r: rs, o: os, solid, fading } = timeline;

  const resize = () => {
    width = window.innerWidth;
    height = window.innerHeight;
    // The buffer stays at one pixel per CSS pixel. This layer is an 11% alpha
    // haze; a HiDPI backing store would only add fill cost and a texture upload
    // per frame for detail nobody can see.
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.setTransform(width / SOURCE_WIDTH, 0, 0, height / SOURCE_HEIGHT, 0, 0);
    context.fillStyle = color;
  };

  const paint = () => {
    const progress = (elapsed % PERIOD) / PERIOD;
    const position = progress * SEGMENTS;
    const first = position | 0;
    const t = position - first;
    const base0 = first * count;
    const base1 = (first < SEGMENTS ? first + 1 : first) * count;
    const solidTracks = solid[first < SEGMENTS ? first : SEGMENTS - 1];
    const fadingTracks = fading[first < SEGMENTS ? first : SEGMENTS - 1];

    context.clearRect(0, 0, SOURCE_WIDTH + 1, SOURCE_HEIGHT + 1);

    if (solidTracks.length) {
      // Zero pairwise overlaps across all 20 segments: batch all solid circles
      // into one path and one fill() call per frame for identical pixels at a
      // fraction of the Canvas 2D rasterization cost.
      context.globalAlpha = ALPHA;
      context.beginPath();
      for (let i = 0; i < solidTracks.length; i += 1) {
        const track = solidTracks[i];
        const i0 = base0 + track;
        const i1 = base1 + track;
        const x0 = xs[i0];
        const y0 = ys[i0];
        const r0 = rs[i0];
        const cx = x0 + (xs[i1] - x0) * t;
        const cy = y0 + (ys[i1] - y0) * t;
        const r = r0 + (rs[i1] - r0) * t;
        context.moveTo(cx + r, cy);
        context.arc(cx, cy, r, 0, TAU);
      }
      context.fill();
    }

    for (let i = 0; i < fadingTracks.length; i += 1) {
      const track = fadingTracks[i];
      const i0 = base0 + track;
      const i1 = base1 + track;
      const o0 = os[i0];
      const opacity = o0 + (os[i1] - o0) * t;
      if (opacity <= 0) continue;
      const x0 = xs[i0];
      const y0 = ys[i0];
      const r0 = rs[i0];
      context.globalAlpha = ALPHA * opacity;
      context.beginPath();
      context.arc(
        x0 + (xs[i1] - x0) * t,
        y0 + (ys[i1] - y0) * t,
        r0 + (rs[i1] - r0) * t,
        0,
        TAU,
      );
      context.fill();
    }
    context.globalAlpha = 1;
  };

  const stop = () => {
    cancelAnimationFrame(frame);
    cancelAnimationFrame(resizeFrame);
    themeObserver.disconnect();
    controller.abort();
  };

  const render = (now = performance.now()) => {
    frame = 0;
    if (!canvas.isConnected) { stop(); return; }
    const motion = !reduceMotion.matches && !still;
    if (lastFrame && motion) elapsed += now - lastFrame;
    lastFrame = now;
    paint();
    if (motion) frame = requestAnimationFrame(render);
  };

  const refresh = () => {
    cancelAnimationFrame(frame);
    if (!canvas.isConnected) { stop(); return; }
    lastFrame = 0;
    resize();
    if (reduceMotion.matches || still) elapsed = PERIOD * STILL_PROGRESS;
    if (!document.hidden) render();
  };

  const themeObserver = new MutationObserver(() => {
    color = readAccentColor();
    context.fillStyle = color;
    if (canvas.isConnected) paint();
    else stop();
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  window.addEventListener('resize', () => {
    if (!resizeFrame) resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; refresh(); });
  }, { passive: true, signal });
  onMediaChange(reduceMotion, refresh, signal);
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
    if (!document.hidden) refresh();
  }, { signal });

  refresh();
};
