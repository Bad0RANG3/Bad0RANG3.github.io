import { defineConfig } from 'astro/config';
import { fileURLToPath } from 'node:url';
import sitemap from '@astrojs/sitemap';
import remarkDirective from 'remark-directive';
import remarkMarkdownComponents from './plugins/remark-markdown-components.mjs';
import remarkWithBase from './plugins/remark-with-base.mjs';
import remarkFigureImages from './plugins/remark-figure-images.mjs';
import remarkResponsiveImages from './plugins/remark-responsive-images.mjs';
import rehypeWrapTables from './plugins/rehype-wrap-tables.mjs';
import rehypeCodeTabs from './plugins/rehype-code-tabs.mjs';
import shikiCodeTabMeta from './plugins/shiki-code-tab-meta.mjs';
import shikiSlimCode from './plugins/shiki-slim-code.mjs';

const base = process.env.BASE_PATH || '/';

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
    rehypePlugins: [rehypeCodeTabs, rehypeWrapTables],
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
  integrations: [
    sitemap({
      filter: (page) => !/\/future\/?$/.test(page),
    }),
  ],
  // Start prefetching on an actual press, avoiding speculative hover traffic
  // that competes with the current article on a constrained connection.
  prefetch: { defaultStrategy: 'tap' },
  vite: {
    build: {
      target: ['es2018', 'chrome64', 'safari12', 'firefox63'],
    },
    resolve: {
      // esbuild's transform spills any input over 1 MiB into a temp file and asks
      // the Go binary to read it back. On Windows that handoff intermittently
      // fails with `remove ...: Access is denied` and kills the whole build.
      // `three.module.js` is 1.27 MB, right over the line; the shipped
      // `three.module.min.js` is 670 kB and stays on the in-memory path. It is
      // already minified, so the bundled chunk is no bigger either way.
      //
      // `three`'s exports map has no `./build/*` entry, so the alias points at the
      // file itself; an exact regex keeps `three/examples/jsm/*` on the source.
      alias: [
        {
          find: /^three$/,
          replacement: fileURLToPath(new URL('./node_modules/three/build/three.module.min.js', import.meta.url)),
        },
      ],
    },
    css: {
      transformer: 'lightningcss',
      lightningcss: { targets: browserTargets },
    },
  },
});
