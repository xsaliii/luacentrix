const CACHE = 'luacentrix-v18'
const SHELL = ['/', '/index.html', '/logo.png', '/manifest.webmanifest', '/fonts/font.css']
const BYPASS = ['/api/', '/api', '/l/', '/p/', '/reward/', '/get/', '/go/']
const MAX_ENTRIES = 80

function isBypass(pathname) {
  return BYPASS.some(prefix => pathname === prefix || pathname.startsWith(prefix))
}

function isCacheable(url) {
  return url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname.startsWith('/providers/') ||
    /\.(png|jpe?g|webp|gif|svg|ico|woff2?)$/i.test(url.pathname)
}

async function trim(cache) {
  const keys = await cache.keys()
  if (keys.length <= MAX_ENTRIES) return
  for (const key of keys.slice(0, keys.length - MAX_ENTRIES)) await cache.delete(key)
}

async function store(request, response) {
  if (!response || !response.ok) return
  const cache = await caches.open(CACHE)
  await cache.put(request, response)
  await trim(cache)
}

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()))
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || isBypass(url.pathname)) return
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(async response => {
      if (response.ok && (response.headers.get('content-type') || '').includes('text/html')) {
        const cache = await caches.open(CACHE)
        await cache.put('/index.html', response.clone())
      }
      return response
    }).catch(async () => (await caches.match('/index.html')) || new Response('Offline', { status: 503, statusText: 'Offline', headers: { 'content-type': 'text/plain; charset=utf-8' } })))
    return
  }
  if (!isCacheable(url)) return
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(async response => { await store(request, response.clone()); return response })))
    return
  }
  event.respondWith(caches.match(request).then(cached => {
    const network = fetch(request).then(response => { void store(request, response.clone()); return response }).catch(() => cached)
    return cached || network
  }))
})
