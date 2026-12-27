import { imageSrcSet } from '../src/lib/images';
import { normalizeBase } from '../scripts/lib/paths.mjs';

/**
 * Adds `srcset`/`sizes` to images authored in Markdown, reusing the shared
 * responsive variant builder in `src/lib/images.ts` so width parsing stays in
 * one place.
 */
function prefixSrcSet(srcSet, prefix) {
  if (!prefix) return srcSet;
  return srcSet
    .split(',')
    .map((entry) => entry.trim().replace(/^(\S+)/, (url) => `${prefix}${url}`))
    .join(', ');
}

export default function remarkResponsiveImages({ base = '/', widths = [480, 736], sizes = '(max-width: 768px) 100vw, 736px' } = {}) {
  const normalizedBase = normalizeBase(base);
  const prefix = normalizedBase === '/' ? '' : normalizedBase.slice(0, -1);

  return (tree) => {
    const visit = (node) => {
      if (node.type === 'image' && typeof node.url === 'string') {
        const rawSrcSet = imageSrcSet(node.url, widths);
        if (rawSrcSet) {
          node.data = node.data ?? {};
          node.data.hProperties = { ...node.data.hProperties, srcset: prefixSrcSet(rawSrcSet, prefix), sizes };
        }
      }
      if (node.type === 'html' && typeof node.value === 'string' && node.value.includes('<img')) {
        node.value = node.value.replace(/<img\b[^>]*>/gi, (tag) => {
          if (/\bsrcset\s*=/i.test(tag)) return tag;
          const match = tag.match(/\bsrc\s*=\s*(?:(['"])([^'"]+)\1|([^\s>]+))/i);
          if (!match) return tag;
          const src = match[2] ?? match[3];
          if (!src || !src.startsWith('/') || src.startsWith('//')) return tag;
          // `src` may already carry the base prefix from an earlier pass.
          const sitePath = normalizedBase !== '/' && src.startsWith(prefix) ? src.slice(prefix.length) : src;
          const rawSrcSet = imageSrcSet(sitePath, widths);
          if (!rawSrcSet) return tag;
          const attributes = `srcset="${prefixSrcSet(rawSrcSet, prefix)}" sizes="${sizes}"`;
          return tag.replace(/\s*\/?>$/, (tail) => ` ${attributes}${tail}`);
        });
      }
      if (Array.isArray(node.children)) node.children.forEach(visit);
    };
    visit(tree);
  };
}
