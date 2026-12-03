import { readFile, readdir } from 'node:fs/promises';
import { brotliCompressSync, constants } from 'node:zlib';

const dist = new URL('../dist/', import.meta.url);
const posts = new URL('./posts/', dist);
// Long-form HTML is the product, so the cold budget includes the largest post
// plus its CSS and deferred module graph. Runtime work has separate invariants
// below so a smaller payload cannot hide scroll jank or eager third-party code.
//
// The budget is measured in Brotli because that is the codec the site is
// actually served in. GitHub Pages answers `Accept-Encoding: br` with
// `Content-Encoding: br` and transfers the maimai reference in 94 KiB; the same
// page is 397 KiB on the wire only for a client that asks for identity. Gating
// on gzip measured a format no reader receives and overstated the real cost by
// roughly a third (`curl -H 'Accept-Encoding: br'` against the live site is the
// check). Quality 11 with a size hint is the best Brotli can do for a one-shot
// body, so the number here is a floor rather than an estimate.
//
// The ceiling tracks the largest post that is long on purpose: the maimai DX HDD
// reference held this spot, then the beginner-oriented "vscode-mingw-c-setup"
// guide, then the "vmware-rocky-debian-linux-guide" walkthrough, and now the
// maimai reference again after it grew a troubleshooting chapter. The budget is
// still a regression gate: it catches accidental payload growth such as inlined
// assets or a runaway inline script, not the length of a deliberately
// exhaustive reference.
const MAX_ARTICLE_CRITICAL_BROTLI = 116 * 1024;
const MAX_ARTICLE_INLINE_SCRIPT = 12 * 1024;

const brotliSize = (body) => brotliCompressSync(body, {
  params: {
    [constants.BROTLI_PARAM_QUALITY]: 11,
    [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
  },
}).byteLength;

const entries = await readdir(posts, { withFileTypes: true });
const results = [];

for (const entry of entries) {
  if (!entry.isDirectory()) continue;
  const htmlUrl = new URL(`./${entry.name}/index.html`, posts);
  const html = await readFile(htmlUrl, 'utf8');
  const assetUrls = [...html.matchAll(/(?:src|href)=["']([^"']+\.(?:css|js))(?:\?[^"']*)?["']/g)]
    .map((match) => match[1])
    .filter((asset, index, all) => all.indexOf(asset) === index);
  let critical = brotliSize(Buffer.from(html));
  const inlineScriptBytes = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .reduce((total, match) => total + match[1].length, 0);

  for (const asset of assetUrls) {
    if (!asset.startsWith('/')) continue;
    // Every .css/.js an article references is emitted under `_astro/`. A
    // project-Pages build writes those URLs base-prefixed
    // (`/project-pages/_astro/x.css`) while the file itself still sits at the
    // root of `dist/`, so the prefix has to come off before resolving. Without
    // this the audit threw ENOENT on every non-root build, which is why it was
    // never run against one.
    const buildAsset = asset.indexOf('/_astro/');
    if (buildAsset < 0) throw new Error(`perf-audit cannot map ${asset} onto a file under dist/; the budget would silently under-count.`);
    const assetPath = new URL(`.${asset.slice(buildAsset)}`, dist);
    critical += brotliSize(await readFile(assetPath));
  }

  results.push({ slug: entry.name, critical, inlineScriptBytes, assetUrls });
}

results.sort((a, b) => b.critical - a.critical);
const worst = results[0];
console.log(`Article critical payload: ${(worst.critical / 1024).toFixed(1)} KiB brotli (${worst.slug}).`);

if (worst.critical > MAX_ARTICLE_CRITICAL_BROTLI) {
  console.error(`Performance budget exceeded: article critical payload must stay under ${MAX_ARTICLE_CRITICAL_BROTLI / 1024} KiB brotli.`);
  process.exitCode = 1;
}
if (worst.inlineScriptBytes > MAX_ARTICLE_INLINE_SCRIPT) {
  console.error(`Performance budget exceeded: article inline scripts must stay under ${MAX_ARTICLE_INLINE_SCRIPT / 1024} KiB.`);
  process.exitCode = 1;
}
if (results.some((result) => result.assetUrls.some((asset) => /atmosphere\.[\w-]+\.js/.test(asset)))) {
  console.error('Performance invariant failed: the decorative atmosphere must stay a deferred import, not a blocking <script>.');
  process.exitCode = 1;
}

// The BGA runs continuously on reading pages and is deliberately uncapped: one
// paint per native animation frame, so 144 Hz and 240 Hz panels get the cadence
// the motion was authored for. What keeps that honest is that no frame is ever
// asked for twice — no timer pacing, no FPS ceiling, no second rAF per paint —
// and that the decoration never freezes while the reader scrolls.
const atmosphere = await readFile(new URL('../src/scripts/atmosphere.ts', import.meta.url), 'utf8');
if (!/frame = requestAnimationFrame\(render\)/.test(atmosphere)) {
  console.error('Performance invariant failed: the atmosphere must paint on the native animation frame via requestAnimationFrame.');
  process.exitCode = 1;
}
if (/TARGET_FPS|frameInterval|displayFrame|setTimeout\(/.test(atmosphere)) {
  console.error('Performance invariant failed: the atmosphere is uncapped by design; timer pacing and FPS ceilings belong out of the loop.');
  process.exitCode = 1;
}
if (/pauseForScroll/.test(atmosphere)) {
  console.error('Performance invariant failed: the atmosphere must keep animating while the reader scrolls.');
  process.exitCode = 1;
}
// The particle layer is one 5.6 KiB gzipped chunk with its keyframes compiled
// in; after that it makes no request at all. Its budget is CPU, and that budget
// is already decided in `atmosphere.ts` by deviceMemory / hardwareConcurrency /
// prefers-reduced-motion. Gating it on a bandwidth estimate instead removes the
// background from readers on a connection that works fine — `downlink` is a live
// estimate that sits right on the threshold, so the layer appeared or vanished
// between two reloads. The weak-network gate belongs on the player and comments.
const bootstrap = await readFile(new URL('../src/scripts/bootstrap.ts', import.meta.url), 'utf8');
const syncAtmosphere = /const syncAtmosphere = \(\) => \{([\s\S]*?)\n\};/.exec(bootstrap)?.[1] ?? '';
if (/isConstrainedConnection/.test(syncAtmosphere)) {
  console.error('Performance invariant failed: the atmosphere must not be gated on the network — it makes no request after its own chunk, and `downlink` is too noisy to decide whether decoration exists.');
  process.exitCode = 1;
}

// The player controller is chrome; it must stay an idle/interaction import.
if (results.some((result) => result.assetUrls.some((asset) => /player\.[\w-]+\.js/.test(asset)))) {
  console.error('Performance invariant failed: the music player controller must not be loaded from the document.');
  process.exitCode = 1;
}

// Same rule for the lazy half of the article page: the chips and the comment
// embed must arrive through `article-extras`, never from the document itself.
if (results.some((result) => result.assetUrls.some((asset) => /article-extras\.[\w-]+\.js/.test(asset)))) {
  console.error('Performance invariant failed: article-extras (bookmark chips + comments) must be fetched lazily, not linked from the document.');
  process.exitCode = 1;
}

// Every "later" in the scripts has to go through one scheduler, so the fallback
// for browsers without requestIdleCallback exists exactly once.
for (const name of ['bootstrap.ts', 'article.ts']) {
  const source = await readFile(new URL(`../src/scripts/${name}`, import.meta.url), 'utf8');
  if (!/from '\.\.\/lib\/idle'/.test(source)) {
    console.error(`Performance invariant failed: src/scripts/${name} must schedule deferred work through lib/idle.ts rather than its own idle callback.`);
    process.exitCode = 1;
  }
  if (/requestIdleCallback/.test(source)) {
    console.error(`Performance invariant failed: src/scripts/${name} rolls its own requestIdleCallback; lib/idle.ts already owns that fallback.`);
    process.exitCode = 1;
  }
}

const enhancements = await readFile(new URL('../src/scripts/article-enhancements.ts', import.meta.url), 'utf8');
if (!/onScrollFrame\(updateProgress\)/.test(enhancements)) {
  console.error('Performance invariant failed: article scroll progress is not on the shared animation-frame scheduler.');
  process.exitCode = 1;
}
if (/requestAnimationFrame/.test(enhancements)) {
  console.error('Performance invariant failed: article-enhancements must not schedule its own animation frames; it belongs on lib/scroll.ts.');
  process.exitCode = 1;
}
// The scroll callback itself must be layout-free. Scoped to the callback body
// on purpose: measuring the document height elsewhere in the module (on resize
// and on load) is the fix, not the bug.
const updateProgress = /const updateProgress = \(\) => \{([\s\S]*?)\n {2}\};/.exec(enhancements)?.[1] ?? '';
if (!updateProgress) {
  console.error('Performance invariant failed: perf-audit could not find the updateProgress callback to inspect; update the pattern with the source.');
  process.exitCode = 1;
} else if (/scrollHeight|getBoundingClientRect|offsetHeight|clientHeight|offsetTop/.test(updateProgress)) {
  console.error('Performance invariant failed: the article scroll callback reads layout, which forces a reflow on every scroll frame.');
  process.exitCode = 1;
}
if (!/setTimeout\(flushHistory,\s*4000\)/.test(enhancements)) {
  console.error('Performance invariant failed: reading-history writes are not throttled.');
  process.exitCode = 1;
}

// The shared scheduler is what makes the invariant above real: one
// requestAnimationFrame per scroll burst for every subscriber on the page.
const scrollScheduler = await readFile(new URL('../src/lib/scroll.ts', import.meta.url), 'utf8');
if (!/requestAnimationFrame\(flush\)/.test(scrollScheduler)) {
  console.error('Performance invariant failed: lib/scroll.ts no longer batches subscribers into one animation frame.');
  process.exitCode = 1;
}

const comments = await readFile(new URL('../src/scripts/comments.ts', import.meta.url), 'utf8');
if (!/IntersectionObserver/.test(comments)) {
  console.error('Performance invariant failed: comments are not deferred until near the viewport.');
  process.exitCode = 1;
}
