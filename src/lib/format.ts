/**
 * Shared formatting helpers usable in both build-time configs and client scripts.
 */
export function formatSeconds(value: number, mode: 'floor' | 'round' = 'floor'): string {
  const raw = Number(value) || 0;
  const seconds = Math.max(0, mode === 'round' ? Math.round(raw) : Math.floor(raw));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
