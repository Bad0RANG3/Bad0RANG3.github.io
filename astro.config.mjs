import { defineConfig } from 'astro/config';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sitemap from '@astrojs/sitemap';
import remarkDirective from 'remark-directive';
import remarkMarkdownComponents from './plugins/remark-markdown-components.mjs';
import remarkWithBase from './plugins/remark-with-base.mjs';
import remarkFigureImages from './plugins/remark-figure-images.mjs';
import remarkResponsiveImages from './plugins/remark-responsive-images.mjs';
import rehypeWrapTables from './plugins/rehype-wrap-tables.mjs';
import rehypeCodeTabs from './plugins/rehype-code-tabs.mjs';
import rehypeWrapCode from './plugins/rehype-wrap-code.mjs';
import shikiCodeTabMeta from './plugins/shiki-code-tab-meta.mjs';
import shikiSlimCode from './plugins/shiki-slim-code.mjs';
import { parseFrontmatter } from './scripts/lib/frontmatter.mjs';

const base = process.env.BASE_PATH || '/';
const postsDir = fileURLToPath(new URL('./src/content/posts', import.meta.url));
const noindexPaths = new Set(['/404/', '/offline/']);
const tagPostCounts = new Map();
try {
  for (const file of readdirSync(postsDir)) {
    if (!/\.(md|mdx)$/i.test(file)) continue;
    const { data, error } = parseFrontmatter(readFileSync(`${postsDir}/${file}`, 'utf8'));
    if (error || !data) continue;
    if (data.draft === true || data.draft === 'true') continue;
    if (data.noindex === true || data.noindex === 'true') {
      noindexPaths.add(`/posts/${file.replace(/\.(md|mdx)$/i, '').toLowerCase()}/`);
    }
    if (Array.isArray(data.tags)) {
      for (const rawTag of data.tags) {
        const tag = String(rawTag).trim();
        if (tag) tagPostCounts.set(tag, (tagPostCounts.get(tag) ?? 0) + 1);
      }
    }
  }
  for (const [tag, count] of tagPostCounts.entries()) {
    if (count < 2) noindexPaths.add(`/tags/${tag.toLowerCase()}/`);
  }
} catch {}

/**
 * Browser baseline for the CSS and JS:
 *   Chrome 64 · Edge 79 · Firefox 63 · Safari 12 (iOS 12+)
 *
 * Handing these targets to LightningCSS automatically lowers modern syntax
 * (space-separated rgb(), inset, nesting) and emits vendor prefixes
 * (`-webkit-backdrop-filter`, `-webkit-user-select`, `-webkit-mask-image`).
 */
const target = (major, minor = 0, patch = 0) => (major << 16) | (minor << 8) | patch;
const browserTargets = {
  chrome: target(64),
  edge: target(79),
  firefox: target(63),
  safari: target(12),
};

export default defineConfig({
  site: 'https://bad0rang3.xyz',
  // Override BASE_PATH in CI to validate a project Pages deployment.
  base,
  output: 'static',
  markdown: {
    // Figures carry their intrinsic size, so they must be rewritten before
    // `remark-with-base` touches the emitted `src`.
    // Authoring blocks (`:::lyric`, `:::album`, `:::details`) are container
    // directives: `remark-directive` produces the nodes, then our own plugin
    // turns them into elements. It has to run before the image plugins so an
    // `:::album` picture still gets its intrinsic size and `srcset`.
    remarkPlugins: [remarkDirective, remarkMarkdownComponents, remarkFigureImages, [remarkResponsiveImages, { base }], [remarkWithBase, { base }]],
    rehypePlugins: [rehypeCodeTabs, rehypeWrapCode, rehypeWrapTables],
    // `github-dark`'s comment grey (#6A737D) measures 3.84:1 on this site's code
    // panel; the `-default` variant's #8B949E clears 4.5:1 in both themes. The
    // panel itself is `--code-block-bg`, which stays dark in `paper` and
    // `paper-dark` alike.
    // The transformer is what carries `group=`/`tab=` from a fence's meta onto
    // the `<pre>`; Shiki rebuilds that node, so nothing else survives.
    // `shikiSlimCode` then strips the parts of that markup this site never
    // reads: the inline theme style (the panel colour lives in `prose.css`),
    // the per-line `<span class="line">` hook and the per-token `color:`
    // declarations, which become eight short classes. It runs second so the
    // tab attributes are already on the node and stay untouched.
    shikiConfig: {
      theme: 'github-dark-default',
      transformers: [shikiCodeTabMeta(), shikiSlimCode()],
    },
  },
  integrations: [sitemap({
    filter: (page) => {
      const pathname = decodeURIComponent(new URL(page).pathname);
      const prefix = base === '/' ? '' : base.replace(/\/$/, '');
      const relative = prefix && pathname.startsWith(prefix) ? pathname.slice(prefix.length) : pathname;
      const normalized = relative.endsWith('/') ? relative : `${relative}/`;
      return !noindexPaths.has(normalized.toLowerCase());
    },
  })],
  // Start prefetching on an actual press, avoiding speculative hover traffic
  // that competes with the current article on a constrained connection.
  prefetch: { defaultStrategy: 'tap' },
  vite: {
    build: {
      target: ['es2018', 'chrome64', 'safari12', 'firefox63'],
      rollupOptions: {
        output: {
          // Collapse tiny shared runtime helpers and Astro's router/prefetch
          // modules into two cacheable chunks so cold loads avoid a 10+ file
          // micro-chunk waterfall, while keeping every lazy feature chunk
          // (atmosphere, player, alwave, search, article-extras, ncmdump)
          // strictly on-demand.
          manualChunks(id) {
            const normalized = id.replace(/\\/g, '/');
            if (
              normalized.includes('/node_modules/astro/dist/transitions/')
              || normalized.includes('/node_modules/astro/dist/prefetch/')
              || normalized.includes('astro:transitions')
              || normalized.includes('astro:prefetch')
            ) {
              return 'router';
            }
            if (
              normalized.includes('\0vite/preload-helper')
              || normalized.includes('/src/lib/compat.ts')
              || normalized.includes('/src/lib/idle.ts')
              || normalized.includes('/src/lib/network.ts')
              || normalized.includes('/src/lib/scroll.ts')
              || normalized.includes('/src/lib/storage.ts')
              || normalized.includes('/src/lib/format.ts')
              || normalized.includes('/src/lib/media.ts')
              || normalized.includes('/src/lib/clipboard.ts')
              || normalized.includes('/src/config/site.ts')
              || normalized.includes('/src/config/routes.ts')
              || normalized.includes('/src/config/ui.ts')
            ) {
              return 'core';
            }
          },
        },
      },
    },
    css: {
      transformer: 'lightningcss',
      lightningcss: { targets: browserTargets },
    },
  },
});
