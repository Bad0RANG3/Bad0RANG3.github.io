import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { parseFlags } from './lib/args.mjs';
import { isFile, walk } from './lib/fs.mjs';
import { fromRoot, normalizeBase, rootDir } from './lib/paths.mjs';

const postsDir = fromRoot('src', 'content', 'posts');
const sourceDir = fromRoot('src');
// GitHub Pages serves the whole site from one 1 GiB bucket and refuses any
// single file above 100 MiB, so both caps are anchored to that ceiling rather
// than to taste.
const MAX_DIST_BYTES = 110 * 1024 * 1024;
// The cap stays just under the Pages per-file limit so an accidental giant
// asset (raw master or video) still trips the check.
const MAX_SINGLE_ASSET_BYTES = 96 * 1024 * 1024;
const MAX_SEARCH_INDEX_BYTES = 512 * 1024;

async function existingTextFiles(directory, extensions) {
  const files = await walk(directory);
  return files.filter((filename) => extensions.has(path.extname(filename).toLowerCase()));
}

function attributes(markup) {
  return Object.fromEntries([...markup.matchAll(/([:\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].map((match) => [match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '']));
}

function postId(filename) {
  // Astro normalizes content collection slugs to lowercase; mirror that here
  // so the smoke test behaves the same on case-sensitive and case-insensitive filesystems.
  return path.relative(postsDir, filename).replace(/\\/g, '/').replace(/\.(md|mdx)$/i, '').toLowerCase();
}

function draft(source) {
  const match = source.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return match ? /^draft:\s*true\s*$/mi.test(match[1]) : false;
}

function parseJson(label, source, fail) {
  try { return JSON.parse(source); } catch (error) { fail(`${label} is not valid JSON: ${error.message}`); return null; }
}

/**
 * True for URLs the deployment base must never prefix: `https://…`, `mailto:…`,
 * protocol-relative `//host/…`. This mirrors `withBase` in src/lib/urls.ts, so
 * the smoke test asserts the contract the build actually applies — a project
 * card that points at a repository stays a valid search result in a
 * project-Pages build without gaining a base prefix it must not have.
 */
function isAbsoluteUrl(value) {
  return /^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith('//');
}

function extractJsonLd(source, fail, label) {
  const matches = [...source.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  if (!matches.length) {
    fail(`${label} has no JSON-LD script.`);
    return [];
  }
  return matches.flatMap((match) => {
    try { return [JSON.parse(match[1])]; } catch (error) { fail(`${label} has invalid JSON-LD: ${error.message}`); return []; }
  });
}

let options;

const failures = [];
const fail = (message) => failures.push(message);
const prefixed = (sitePath) => `${options.base === '/' ? '' : options.base.slice(0, -1)}${sitePath}`;

try {
  // Parsed inside the try so that a mistyped flag is reported through the same
  // error path as a failed assertion, instead of as an uncaught stack trace.
  const parsed = parseFlags(process.argv.slice(2), { values: ['dist', 'base'] });
  if (parsed.help) {
    console.log('Usage: pnpm smoke [-- --dist=dist] [--base=/repository/]');
    process.exit(0);
  }
  options = {
    distDir: parsed.dist ? path.resolve(rootDir, parsed.dist) : fromRoot('dist'),
    base: normalizeBase(parsed.base ?? '/'),
  };

  if (!await isFile(path.join(options.distDir, 'index.html'))) {
    throw new Error('dist/index.html is missing; run pnpm build first.');
  }

  const required = [
    'index.html', '404.html', 'about/index.html', 'archive/index.html',
    'posts/index.html', 'projects/index.html', 'thoughts/index.html', 'thoughts/rss.xml',
    'categories/index.html', 'tags/index.html', 'series/index.html', 'explore/index.html', 'privacy/index.html',
    'tools/index.html', 'atom.xml', 'feed.json', 'manifest.webmanifest', 'offline/index.html', 'sw.js',
    'rss.xml', 'robots.txt', 'sitemap-index.xml', 'sitemap-0.xml', 'search-index.json',
  ];
  for (const relative of required) if (!await isFile(path.join(options.distDir, relative))) fail(`Missing dist/${relative}`);

  const homepage = await readFile(path.join(options.distDir, 'index.html'), 'utf8');
  if (!/<!doctype html>/i.test(homepage) || !/<main\b/i.test(homepage)) fail('Homepage is not a complete HTML document with <main>.');
  if (!/<link\b[^>]*rel=["']canonical["']/i.test(homepage)) fail('Homepage is missing a canonical link.');
  const homepageLd = extractJsonLd(homepage, fail, 'Homepage');
  if (!homepageLd.some((item) => Array.isArray(item['@graph']) && item['@graph'].some((node) => node['@type'] === 'WebSite'))) fail('Homepage JSON-LD is missing a WebSite node.');
  if (/<script\b[^>]*src=["'][^"']*giscus/i.test(homepage)) fail('Homepage eagerly loads Giscus.');
  if (/<link\b[^>]*rel=["']preload["'][^>]*search-index\.json/i.test(homepage)) fail('Homepage preloads the search index.');
  if (options.base !== '/') {
    for (const requiredUrl of [prefixed('/manifest.webmanifest'), prefixed('/rss.xml'), prefixed('/sw.js')]) {
      if (!homepage.includes(requiredUrl)) fail(`Project-base homepage is missing base-prefixed URL: ${requiredUrl}`);
    }
    if (/\b(?:href|src)=["']\/(?!project-pages\/|_astro\/)/i.test(homepage)) fail('Project-base homepage still contains an unprefixed root-relative URL.');
  }

  const rss = await readFile(path.join(options.distDir, 'rss.xml'), 'utf8');
  if (!/<rss\b/i.test(rss) || !/<channel>/i.test(rss)) fail('RSS output is invalid or empty.');
  // The feed inlines the whole article, and once XML-escaped the highlighter's
  // per-token spans were 1.27 MB of a 1.28 MB document. The text of every code
  // block has to survive that stripping; the markup must not come back.
  if (!/<content:encoded>/i.test(rss)) fail('rss.xml lost its full-text <content:encoded> payload.');
  if (/&lt;pre[^>]{0,80}?(?:class|style)=/.test(rss)) fail('rss.xml code blocks still carry highlighter markup; see stripCodeMarkup in src/pages/rss.xml.ts.');
  if (/&lt;(?:p|div|table|td|span|a|h[1-6])[^>]{0,80}?(?:class|style)=/.test(rss)) fail('rss.xml still carries site-only class/style attributes; see stripPresentation in src/pages/rss.xml.ts.');
  const atom = await readFile(path.join(options.distDir, 'atom.xml'), 'utf8');
  if (!/<feed\b[^>]*http:\/\/www\.w3\.org\/2005\/Atom/i.test(atom)) fail('Atom output is invalid or empty.');
  const feed = parseJson('feed.json', await readFile(path.join(options.distDir, 'feed.json'), 'utf8'), fail);
  if (feed && (feed.version !== 'https://jsonfeed.org/version/1.1' || !Array.isArray(feed.items))) fail('feed.json lacks JSON Feed version or items.');
  if (feed && options.base !== '/' && !feed.home_page_url.includes(options.base)) fail('feed.json home_page_url does not include the configured base path.');

  // Cards are rendered only when the build got its font subset, and the failure
  // was invisible: the fetch failed, `isOgAvailable()` turned false, no page
  // referenced a card and no file was written, so the build stayed green and
  // `dist` was simply 2.3 MB lighter — two builds of one commit then disagreed.
  // Every card a page points at has to exist on disk, and at least one has to
  // be pointed at.
  const referencedCards = new Set();
  for (const filename of await existingTextFiles(options.distDir, new Set(['.html']))) {
    const html = await readFile(filename, 'utf8');
    for (let cursor = html.indexOf('/og/'); cursor !== -1; cursor = html.indexOf('/og/', cursor + 4)) {
      const end = html.indexOf('.png', cursor);
      if (end === -1) continue;
      const candidate = html.slice(cursor + 1, end + 4);
      if (!candidate.includes('"') && !candidate.includes('<') && !candidate.includes("'")) referencedCards.add(candidate);
    }
  }
  if (referencedCards.size === 0) fail('No page references a generated OG card; the card font subset failed to load (see src/lib/og.ts).');
  for (const relative of referencedCards) {
    if (!await isFile(path.join(options.distDir, relative))) fail(`A page references ${relative} but the file was not generated; the OG card font subset failed to load.`);
  }
  const manifest = parseJson('manifest.webmanifest', await readFile(path.join(options.distDir, 'manifest.webmanifest'), 'utf8'), fail);
  if (manifest) {
    if (!manifest.start_url || !manifest.scope || !Array.isArray(manifest.icons) || manifest.icons.length === 0) fail('manifest.webmanifest is missing install metadata.');
    if (options.base !== '/' && (manifest.start_url !== options.base || manifest.scope !== options.base)) fail('manifest.webmanifest does not use the configured base path.');
  }
  const searchIndexPath = path.join(options.distDir, 'search-index.json');
  const searchIndexBytes = (await stat(searchIndexPath)).size;
  if (searchIndexBytes > MAX_SEARCH_INDEX_BYTES) fail(`search-index.json exceeds ${MAX_SEARCH_INDEX_BYTES} bytes (${searchIndexBytes} bytes).`);
  const searchIndex = parseJson('search-index.json', await readFile(searchIndexPath, 'utf8'), fail);
  if (!Array.isArray(searchIndex) || searchIndex.length === 0) fail('search-index.json is empty or not an array.');
  if (Array.isArray(searchIndex) && options.base !== '/' && searchIndex.some((item) => typeof item.url === 'string' && !isAbsoluteUrl(item.url) && !item.url.startsWith(options.base))) fail('Search index contains URLs missing the configured base path.');

  const robots = await readFile(path.join(options.distDir, 'robots.txt'), 'utf8');
  if (!/^Sitemap:\s*https?:\/\//mi.test(robots)) fail('robots.txt has no absolute Sitemap entry.');
  const sitemapIndex = await readFile(path.join(options.distDir, 'sitemap-index.xml'), 'utf8');
  if (!/<sitemapindex\b/i.test(sitemapIndex) || !/sitemap-0\.xml/i.test(sitemapIndex)) fail('Sitemap index is incomplete.');
  const sitemap = await readFile(path.join(options.distDir, 'sitemap-0.xml'), 'utf8');
  if (!/<urlset\b/i.test(sitemap)) fail('sitemap-0.xml is not a urlset.');

  const files = (await walk(postsDir)).filter((filename) => /\.(md|mdx)$/i.test(filename));
  let published = 0;
  for (const filename of files) {
    const source = await readFile(filename, 'utf8');
    if (draft(source)) continue;
    published += 1;
    const id = postId(filename);
    const route = path.join(options.distDir, 'posts', ...id.split('/'), 'index.html');
    if (!await isFile(route)) {
      fail(`Missing generated route for published post: /posts/${id}/`);
      continue;
    }
    if (!sitemap.toLocaleLowerCase('en-US').includes(`/posts/${id}`.toLocaleLowerCase('en-US'))) fail(`Published post missing from sitemap: /posts/${id}`);
    const article = await readFile(route, 'utf8');
    if (!/<article\b/i.test(article)) fail(`Article route has no <article>: /posts/${id}/`);
    const articleLd = extractJsonLd(article, fail, `Article /posts/${id}/`);
    if (!articleLd.some((item) => Array.isArray(item['@graph']) && item['@graph'].some((node) => node['@type'] === 'BlogPosting'))) fail(`Article JSON-LD has no BlogPosting node: /posts/${id}/`);
    if (/<script\b[^>]*src=["'][^"']*giscus/i.test(article)) fail(`Article eagerly loads Giscus: /posts/${id}/`);
  }

  const tagEntries = await readdir(path.join(options.distDir, 'tags'), { withFileTypes: true }).catch(() => []);
  if (published > 0 && !tagEntries.some((entry) => entry.isDirectory())) fail('No generated tag routes found.');

  const serviceWorker = await readFile(path.join(options.distDir, 'sw.js'), 'utf8');
  if (!/self\.registration\.scope/.test(serviceWorker) || /const OFFLINE_URL = ['"]\//.test(serviceWorker)) fail('Service worker is not base-path aware.');

  const projectsPage = await readFile(path.join(options.distDir, 'projects', 'index.html'), 'utf8');
  if (/data-project-(?:filters|filter|card)/.test(projectsPage)) fail('Projects overview still contains retired filters or card metadata.');
  if (/\/projects\/[^"']+\//.test(projectsPage)) fail('Projects overview still links to a retired case-study route.');
  const projectEntries = await readdir(path.join(options.distDir, 'projects'), { withFileTypes: true });
  if (projectEntries.some((entry) => entry.isDirectory())) fail('Retired project case-study routes were generated.');
  const projectConfig = await readFile(path.join(sourceDir, 'config', 'projects.ts'), 'utf8');
  if (/\b(?:code|slug|status|tags|featured|highlights|primaryActionLabel|description):/.test(projectConfig)) fail('Project configuration still contains retired card or case-study fields.');

  const renderedTextFiles = await existingTextFiles(options.distDir, new Set(['.html', '.css', '.js', '.json', '.xml', '.txt', '.webmanifest']));
  let distBytes = 0;
  let largest = { size: 0, file: '' };
  for (const filename of await walk(options.distDir)) {
    const size = (await stat(filename)).size;
    distBytes += size;
    if (size > largest.size) largest = { size, file: path.relative(options.distDir, filename).replace(/\\/g, '/') };
    if (size > MAX_SINGLE_ASSET_BYTES) fail(`Generated asset exceeds ${MAX_SINGLE_ASSET_BYTES} bytes: ${path.relative(options.distDir, filename)}`);
  }
  if (distBytes > MAX_DIST_BYTES) fail(`Generated site exceeds ${MAX_DIST_BYTES} bytes (${distBytes} bytes).`);

  for (const filename of renderedTextFiles) {
    const source = await readFile(filename, 'utf8');
    const relative = path.relative(options.distDir, filename).replace(/\\/g, '/');
    if (source.includes('\uFFFD')) fail(`Replacement character found in generated output: ${relative}`);
    if (/fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net/i.test(source)) fail(`Forbidden font or CDN host found in generated output: ${relative}`);
    if (relative.endsWith('.html')) {
      const seenIds = new Set();
      const duplicateIds = new Set();
      for (const match of source.matchAll(/\bid=(['"])([^'"]+)\1/gi)) {
        const id = match[2];
        if (seenIds.has(id)) duplicateIds.add(id);
        seenIds.add(id);
      }
      if (duplicateIds.size) fail(`Duplicate DOM id(s) found in ${relative}: ${[...duplicateIds].join(', ')}`);

      for (const match of source.matchAll(/<img\b([^>]*)>/gi)) {
        const attrs = attributes(match[1]);
        if (!Object.hasOwn(attrs, 'alt')) fail(`Image has no alt attribute: ${relative}`);
      }

      if (options.base !== '/') {
        for (const match of source.matchAll(/\b(?:href|src|poster)=(['"])(\/[^'"]*)\1/gi)) {
          const url = match[2];
          if (url === '/' || url.startsWith(`${options.base}_astro/`) || url.startsWith(`${options.base}project-pages/`)) continue;
          if (!url.startsWith(options.base)) fail(`Project-base HTML has an unprefixed root-relative URL (${url}): ${relative}`);
        }
      }
    }
  }

  const styles = await existingTextFiles(path.join(options.distDir, '_astro'), new Set(['.css']));
  const combinedStyles = (await Promise.all(styles.map((filename) => readFile(filename, 'utf8')))).join('\n');
  if (!/:focus-visible/.test(combinedStyles)) fail('Built CSS has no :focus-visible rule.');
  if (!/@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(combinedStyles)) fail('Built CSS has no reduced-motion rule.');

  const sourceFiles = await existingTextFiles(sourceDir, new Set(['.astro', '.ts', '.css', '.md', '.mdx', '.js', '.mjs']));
  for (const filename of sourceFiles) {
    if ((await readFile(filename, 'utf8')).includes('\uFFFD')) fail(`Replacement character found in source file: ${path.relative(rootDir, filename)}`);
  }

  // The ClientRouter replaces the markup on every navigation but evaluates each
  // module only once per session, so a page controller that binds its listeners
  // at module scope is wired for the first document and inert for every one
  // after it. That is not visible in the built output and neither `astro check`
  // nor a route-level smoke test can see it, so the contract is asserted here.
  // Two real bugs of exactly this shape shipped before this check existed: the
  // NCM tool answered nothing after leaving and returning to it, and the
  // reading-progress bar plus reading history were dead for a whole first visit.
  const pageControllers = ['ncm.ts', 'sushi.ts'];
  for (const name of pageControllers) {
    const source = await readFile(path.join(sourceDir, 'scripts', name), 'utf8');
    if (!/astro:page-load/.test(source)) fail(`Page controller src/scripts/${name} never re-binds on astro:page-load, so it goes inert after a client-side navigation.`);
    if (!/dataset\.bound/.test(source)) fail(`Page controller src/scripts/${name} has no re-entry guard, so a second astro:page-load would double every listener.`);
  }

  // `astro:page-load` also fires for the initial document, so this module is
  // entered twice on a cold load. The guard has to be read before the teardown:
  // tearing down first and bailing second leaves the article marked as enhanced
  // with no scroll listener at all.
  const enhancements = await readFile(path.join(sourceDir, 'scripts', 'article-enhancements.ts'), 'utf8');
  const guardAt = enhancements.search(/article\.dataset\.enhanced === '1'\) return;/);
  const cleanupAt = enhancements.indexOf('cleanupArticleEnhancements();');
  if (guardAt < 0 || cleanupAt < 0 || guardAt > cleanupAt) fail('src/scripts/article-enhancements.ts must check the enhanced guard before tearing the previous instance down, or the first visit to a post loses its progress bar and reading history.');

  // Keep SITE.THEME_COLOR / THEME_COLOR_DARK synced with `--fx-bg` in theme.css.
  const themeCss = await readFile(path.join(sourceDir, 'styles', 'theme.css'), 'utf8');
  const siteConfigSrc = await readFile(path.join(sourceDir, 'config', 'site.ts'), 'utf8');
  const lightFxBg = themeCss.match(/html\[data-theme="paper"\]\s*\{([\s\S]*?)\n\}/)?.[1]?.match(/--fx-bg:\s*([^;]+);/)?.[1]?.trim().toLowerCase();
  const darkFxBg = themeCss.match(/html\[data-theme="paper-dark"\]\s*\{([\s\S]*?)\n\}/)?.[1]?.match(/--fx-bg:\s*([^;]+);/)?.[1]?.trim().toLowerCase();
  const lightSiteColor = siteConfigSrc.match(/THEME_COLOR:\s*'([^']+)'/)?.[1]?.toLowerCase();
  const darkSiteColor = siteConfigSrc.match(/THEME_COLOR_DARK:\s*'([^']+)'/)?.[1]?.toLowerCase();
  if (lightFxBg && lightSiteColor !== lightFxBg) fail(`SITE.THEME_COLOR (${lightSiteColor}) diverges from theme.css light --fx-bg (${lightFxBg}).`);
  if (darkFxBg && darkSiteColor !== darkFxBg) fail(`SITE.THEME_COLOR_DARK (${darkSiteColor}) diverges from theme.css dark --fx-bg (${darkFxBg}).`);

  // Keep astro.config.mjs `site` and SITE.LOCALE aligned with siteConfig.
  const astroConfigSrc = await readFile(fromRoot('astro.config.mjs'), 'utf8');
  const astroSite = astroConfigSrc.match(/\bsite:\s*['"]([^'"]+)['"]/)?.[1]?.replace(/\/+$/, '');
  const configSite = siteConfigSrc.match(/\bsiteUrl:\s*['"]([^'"]+)['"]/)?.[1]?.replace(/\/+$/, '');
  if (astroSite && configSite && astroSite !== configSite) {
    fail(`astro.config.mjs site (${astroSite}) diverges from src/config/site.ts siteUrl (${configSite}).`);
  }
  const ogLocale = siteConfigSrc.match(/\bLOCALE:\s*['"]([^'"]+)['"]/)?.[1];
  if (ogLocale && !/^[a-z]{2}_[A-Z]{2}$/.test(ogLocale)) {
    fail(`SITE.LOCALE (${ogLocale}) must use Open Graph format language_TERRITORY (e.g. zh_CN).`);
  }

  // Keep the standalone Service Worker cache prefix aligned with STORAGE_PREFIX.
  const storagePrefix = siteConfigSrc.match(/STORAGE_PREFIX\s*=\s*'([^']+)'/)?.[1];
  if (storagePrefix && !serviceWorker.includes(`\`${storagePrefix}-static:`)) {
    fail(`public/sw.js CACHE_PREFIX should start with "${storagePrefix}-static:" to match STORAGE_PREFIX in src/config/site.ts.`);
  }

  // Guard against silently missing utility classes across .astro templates and client scripts.
  const styleFiles = await existingTextFiles(path.join(sourceDir, 'styles'), new Set(['.css']));
  const astroFiles = await existingTextFiles(sourceDir, new Set(['.astro']));
  const clientScriptFiles = await existingTextFiles(path.join(sourceDir, 'scripts'), new Set(['.ts']));
  let combinedAuthorCss = (await Promise.all(styleFiles.map((filename) => readFile(filename, 'utf8')))).join('\n');
  for (const filename of astroFiles) {
    const text = await readFile(filename, 'utf8');
    for (const match of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) combinedAuthorCss += `\n${match[1]}`;
  }
  const definedClasses = new Set();
  for (const match of combinedAuthorCss.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.((?:\\.|[a-zA-Z0-9_-])+)/g)) {
    definedClasses.add(match[1].replace(/\\(.)/g, '$1'));
  }
  const allowedHookClasses = new Set([
    'giscus', 'not-prose', 'island-panel', 'island-player-skip--next',
    'about-head__text', 'article-toc-mobile__title', 'prose-resource-list',
    'citrus', 'coral', 'teal', '资源清单',
    'heading-anchor', 'is-copied', 'is-visible', 'is-active', 'is-zoomed',
    'is-closing', 'animate-out', 'visible', 'text-primary',
  ]);
  for (const filename of astroFiles) {
    const text = (await readFile(filename, 'utf8'))
      .replace(/^---[\s\S]*?---/, '')
      .replace(/<style[\s\S]*?<\/style>/g, '')
      .replace(/<script[\s\S]*?<\/script>/g, '');
    const tokens = [];
    for (const match of text.matchAll(/class="([^"]+)"/g)) {
      tokens.push(...match[1].split(/\s+/).filter(Boolean));
    }
    for (const match of text.matchAll(/class:list=\{\[([\s\S]*?)\]\}/g)) {
      for (const literal of match[1].matchAll(/['"]([^'"]+)['"]/g)) {
        tokens.push(...literal[1].split(/\s+/).filter(Boolean));
      }
    }
    const missing = [...new Set(tokens.filter((cls) => !cls.includes('{') && !cls.includes('}') && !allowedHookClasses.has(cls) && !definedClasses.has(cls)))];
    if (missing.length) fail(`Undefined CSS class(es) in ${path.relative(rootDir, filename).replace(/\\/g, '/')}: ${missing.join(', ')}`);
  }
  for (const filename of clientScriptFiles) {
    const text = await readFile(filename, 'utf8');
    const tokens = [];
    for (const match of text.matchAll(/className\s*=\s*['"]([^'"]+)['"]|class=\\?['"]([^'"$\\]+)['"]/g)) {
      const value = match[1] ?? match[2];
      tokens.push(...value.split(/\s+/).filter(Boolean));
    }
    const missing = [...new Set(tokens.filter((cls) => !cls.includes('${') && !allowedHookClasses.has(cls) && !definedClasses.has(cls)))];
    if (missing.length) fail(`Undefined CSS class(es) in ${path.relative(rootDir, filename).replace(/\\/g, '/')}: ${missing.join(', ')}`);
  }

  console.log(`Static budget: ${(distBytes / 1024 / 1024).toFixed(2)} MiB total; largest ${largest.file} (${Math.ceil(largest.size / 1024)} KiB).`);
} catch (error) {
  console.error(`smoke failed: ${error.message}`);
  if (process.env.CI) console.log(`::error title=Smoke test failed::${error.message}`);
  process.exit(1);
}

for (const failure of failures) {
  console.error(`ERROR ${failure}`);
  if (process.env.CI) console.log(`::error title=Smoke test failure::${failure}`);
}
if (failures.length) {
  console.error(`Smoke test failed with ${failures.length} issue(s).`);
  process.exitCode = 1;
} else {
  console.log(`Smoke test passed (base: ${options.base}).`);
}
