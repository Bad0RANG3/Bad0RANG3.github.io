/**
 * Computes the precomputed sRGB `--mix-*` tokens used in `src/styles/theme.css`
 * so anyone reusing this visual system can change the primary accent colour in
 * one command while keeping Chrome 64 / Safari 12 compatibility (no runtime
 * `color-mix()` or `oklch()`).
 *
 * Usage:
 *   node scripts/generate-theme.mjs --accent=#4c63e2 --secondary=#7d7ce8
 *   node scripts/generate-theme.mjs --mode=dark --accent=#93a1ff --secondary=#b6a8ff
 */
import { parseOptions } from './lib/args.mjs';

const parseHex = (hex) => {
  const clean = hex.replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`Invalid hex color: ${hex}`);
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
};

const blendOver = (fg, fgAlpha, bg, bgAlpha = 1) => {
  const outAlpha = fgAlpha + bgAlpha * (1 - fgAlpha);
  const mix = (a, b) => Math.round((a * fgAlpha + b * bgAlpha * (1 - fgAlpha)) / outAlpha);
  const r = mix(fg[0], bg[0]);
  const g = mix(fg[1], bg[1]);
  const b = mix(fg[2], bg[2]);
  return { r, g, b, a: Number(outAlpha.toFixed(3)) };
};

const toHex = ([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const toRgba = ({ r, g, b, a }) => `rgba(${r}, ${g}, ${b}, ${a})`;

try {
  const { options } = parseOptions(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node scripts/generate-theme.mjs [--mode=light|dark] [--accent=#5467e8] [--secondary=#7d7ce8] [--base=#ffffff] [--text=#101223] [--line=#151942]');
    process.exit(0);
  }

  const dark = options.mode === 'dark';
  const accent = parseHex(options.accent ?? (dark ? '#93a1ff' : '#5467e8'));
  const secondary = parseHex(options.secondary ?? (dark ? '#b6a8ff' : '#7d7ce8'));
  const base = parseHex(options.base ?? (dark ? '#090a14' : '#ffffff'));
  const surface = parseHex(options.surface ?? (dark ? '#101322' : '#ffffff'));
  const surfaceStrong = parseHex(options.surfaceStrong ?? (dark ? '#161a2c' : '#ffffff'));
  const text = parseHex(options.text ?? (dark ? '#eef1ff' : '#101223'));
  const line = parseHex(options.line ?? (dark ? '#ffffff' : '#151942'));
  const lineAlpha = dark ? 0.12 : 0.14;
  const surfaceAlpha = dark ? 0.72 : 0.76;
  const strongAlpha = dark ? 0.9 : 0.94;

  const lines = [
    `/* Generated for ${dark ? 'paper-dark' : 'paper'} (accent: ${toHex(accent)}, secondary: ${toHex(secondary)}) */`,
    `--mix-accent-line-22: ${toRgba(blendOver(accent, 0.22, line, lineAlpha))};`,
    `--mix-accent-line-42: ${toRgba(blendOver(accent, 0.42, line, lineAlpha))};`,
    `--mix-accent-line-45: ${toRgba(blendOver(accent, 0.45, line, lineAlpha))};`,
    `--mix-accent-line-50: ${toRgba(blendOver(accent, 0.5, line, lineAlpha))};`,
    `--mix-accent-bg-10: ${toHex([
      blendOver(accent, 0.1, base).r,
      blendOver(accent, 0.1, base).g,
      blendOver(accent, 0.1, base).b,
    ])};`,
    `--mix-accent-surface-4: ${toRgba(blendOver(accent, 0.04, surface, surfaceAlpha))};`,
    `--mix-accent-surface-7: ${toRgba(blendOver(accent, 0.07, surfaceStrong, strongAlpha))};`,
    `--mix-accent-surface-8: ${toRgba(blendOver(accent, 0.08, surfaceStrong, strongAlpha))};`,
    `--mix-accent-surface-18: ${toRgba(blendOver(accent, 0.18, surfaceStrong, strongAlpha))};`,
    `--mix-secondary-surface-9: ${toRgba(blendOver(secondary, 0.09, surfaceStrong, strongAlpha))};`,
    `--mix-text-muted-88: ${toHex([
      blendOver(text, 0.88, base).r,
      blendOver(text, 0.88, base).g,
      blendOver(text, 0.88, base).b,
    ])};`,
  ];
  console.log(lines.join('\n'));
} catch (error) {
  console.error(`generate-theme failed: ${error.message}`);
  process.exit(1);
}
