/* Offline shell for the static site.
   Page requests (full navigations AND Astro's ClientRouter fetches) are
   network-first with revalidation, so a swap never pulls stale HTML that points
   at a previous CSS build. Cached pages have a bounded network wait; immutable
   bundles/fonts/GLB models use cache-first, other subresources revalidate, and
   Range requests (the player's audio seeks) bypass the cache entirely. */
const scopeUrl = new URL(self.registration.scope);
const CACHE_PREFIX = `b0-static:${scopeUrl.pathname}:`;
const CACHE_VERSION = `${CACHE_PREFIX}v11`;
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const scopedPath = (path = '') => new URL(path.replace(/^\/+/, ''), scopeUrl).pathname;
const OFFLINE_URL = scopedPath('offline/');
const ASTRO_PREFIX = scopedPath('_astro/');
const FONTS_PREFIX = scopedPath('fonts/');
// Only the offline shell is fetched ahead of time. Everything else is stored
// on first visit (runtime cache), so a cold load never spends bandwidth on
// pages the visitor has not asked for yet.
const PRECACHE_URLS = [
  OFFLINE_URL,
  scopedPath('manifest.webmanifest'),
];
const PRECACHE_SET = new Set(PRECACHE_URLS);
const MEDIA_EXT_RE = /\.(?:mp3|m4a|ogg|wav|flac|mp4|webm)$/i;
const ASSET_EXT_RE = /\.[a-z\d]+$/i;

const openedCaches = new Map();
const openCache = (name) => {
  let pending = openedCaches.get(name);
  if (!pending) {
    pending = caches.open(name).catch((err) => {
      openedCaches.delete(name);
      throw err;
    });
    openedCaches.set(name, pending);
  }
  return pending;
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    openCache(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const obsolete = keys.filter((key) => {
      const owned = key.startsWith(CACHE_PREFIX)
        || (scopeUrl.pathname === '/' && /^b0-static-v\d+-(?:static|runtime)$/.test(key));
      return owned && key !== STATIC_CACHE && key !== RUNTIME_CACHE;
    });
    await Promise.all(obsolete.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

const isCacheableResponse = (response) => response && response.ok && response.type === 'basic';
const isImmutablePath = (pathname) => pathname.startsWith(ASTRO_PREFIX)
  || pathname.startsWith(FONTS_PREFIX)
  || pathname.endsWith('.glb');

/**
 * A page request is a real navigation OR Astro's ClientRouter fetch. The latter
 * is an ordinary same-origin fetch with no `document` destination, so it is
 * recognised by its extensionless path (assets always carry an extension).
 */
const isPageRequest = (request, pathname) => {
  if (request.mode === 'navigate' || request.destination === 'document') return true;
  if ((request.headers.get('accept') || '').includes('text/html')) return true;
  return !ASSET_EXT_RE.test(pathname);
};

// Hashed bundles from older deploys are never requested again, so without a
// cap the runtime cache only ever grows. Keys come back in insertion order,
// which makes trimming from the front a cheap "oldest first" eviction.
const RUNTIME_CACHE_LIMIT = 120;
const TRIM_EVERY = 8;
let runtimeWrites = 0;
let trimInFlight = null;
const trimRuntimeCache = () => {
  if (trimInFlight) return trimInFlight;
  trimInFlight = (async () => {
    try {
      const cache = await openCache(RUNTIME_CACHE);
      const keys = await cache.keys();
      if (keys.length > RUNTIME_CACHE_LIMIT) {
        await Promise.all(keys.slice(0, keys.length - RUNTIME_CACHE_LIMIT).map((key) => cache.delete(key)));
      }
    } finally {
      trimInFlight = null;
    }
  })();
  return trimInFlight;
};

const matchCached = async (request, pathname) => {
  const runtime = await openCache(RUNTIME_CACHE);
  const cached = await runtime.match(request);
  if (cached) return cached;
  if (!pathname || PRECACHE_SET.has(pathname)) {
    return (await openCache(STATIC_CACHE)).match(request);
  }
  return undefined;
};

// Register the write with the event immediately so the worker cannot be
// terminated after delivering the response but before cache.put completes.
const fetchAndCache = (event, options) => {
  const network = fetch(event.request, options);
  event.waitUntil(network.then(async (response) => {
    if (!isCacheableResponse(response)) return;
    const copy = response.clone();
    const cache = await openCache(RUNTIME_CACHE);
    await cache.put(event.request, copy);
    runtimeWrites += 1;
    if (runtimeWrites >= TRIM_EVERY) {
      runtimeWrites = 0;
      await trimRuntimeCache();
    }
  }).catch(() => {}));
  return network;
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')
    || request.destination === 'audio' || request.destination === 'video') return;

  const url = new URL(request.url);
  if (url.origin !== scopeUrl.origin || !url.pathname.startsWith(scopeUrl.pathname)) return;
  const { pathname } = url;
  // Media can be large even before the first range request. Keep it out of
  // the page cache so one song cannot evict the reader's offline articles.
  // The media element owns streaming and HTTP Range caching; fetching the
  // whole song here would defeat incremental playback.
  if (MEDIA_EXT_RE.test(pathname)) return;

  if (isPageRequest(request, pathname)) {
    const network = fetchAndCache(event, { cache: 'no-cache' });
    const cachedPage = matchCached(request, pathname).catch(() => undefined);
    const response = network.catch(async () => (await cachedPage)
      || (await matchCached(OFFLINE_URL, OFFLINE_URL)) || Response.error());
    event.respondWith((async () => {
      const cached = await cachedPage;
      if (!cached) return response;
      // A slow connection is not offline: keep refreshing in waitUntil while
      // allowing a previously visited article to open after at most 2.5 s.
      let timer;
      try {
        return await Promise.race([
          response,
          new Promise((resolve) => { timer = setTimeout(() => resolve(cached), 2500); }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    })());
    return;
  }

  // Register the async task before the fetch event returns; cache misses can
  // then safely call fetchAndCache after the Cache API lookup has completed.
  let finish;
  const lifetime = new Promise((resolve) => { finish = resolve; });
  event.waitUntil(lifetime);
  event.respondWith((async () => {
    try {
      const cached = await matchCached(request, pathname).catch(() => undefined);
      if (cached && isImmutablePath(pathname)) return cached;
      const network = fetchAndCache(event);
      if (cached) return cached;
      return await network;
    } catch {
      return Response.error();
    } finally {
      finish();
    }
  })());
});
