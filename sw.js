'use strict';

const SCOPE = new URL(self.registration.scope);
const CACHE_PREFIX = 'plus-fit-shell:' + SCOPE.pathname + ':';
const CACHE_NAME = CACHE_PREFIX + 'v27';
const scripts = ['application/javascript', 'text/javascript'];
const shell = new Map([
  ['./index.html', ['text/html']],
  ['./style.css', ['text/css']],
  ['./app.js', scripts],
  ['./food-scan.js', scripts],
  ['./vendor/zxing.min.js', scripts],
  ['./manifest.json', ['application/json', 'application/manifest+json']],
  ['./plus-fit-32.png', ['image/png']],
  ['./apple-touch-icon.png', ['image/png']],
  ['./plus-fit-192.png', ['image/png']],
  ['./plus-fit-512.png', ['image/png']],
].map(([path, types]) => [new URL(path, SCOPE).href, types]));
const index = new URL('./index.html', SCOPE).href;

function validShellResponse(response, key) {
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  return response.status === 200 && !response.redirected && response.url === key && shell.get(key).includes(type);
}

async function fetchShell(key, cache, signal) {
  const response = await fetch(key, { cache, signal, mode: 'same-origin', credentials: 'omit',
    redirect: 'error', referrerPolicy: 'no-referrer' });
  if (!validShellResponse(response, key)) throw new Error('Invalid app shell response');
  return response;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const assets = await Promise.all([...shell.keys()].map(async key => [key, await fetchShell(key, 'reload')]));
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(assets.map(([key, response]) => cache.put(key, response)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(key) {
  const cache = await caches.open(CACHE_NAME).catch(() => null);
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 4500);
  try {
    const response = await fetchShell(key, 'no-cache', abort.signal);
    if (cache) await cache.put(key, response.clone()).catch(() => {});
    return response;
  } catch {
    const response = await cache?.match(key);
    return response && validShellResponse(response, key) ? response : Response.error();
  } finally {
    clearTimeout(timeout);
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== SCOPE.origin) return;
  if (request.mode === 'navigate' &&
      (url.pathname === SCOPE.pathname || url.pathname === new URL(index).pathname)) {
    event.respondWith(networkFirst(index));
  } else {
    const key = new URL(url.pathname, url.origin).href;
    if (shell.has(key)) event.respondWith(networkFirst(key));
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = windows.find(client => client.url.startsWith(SCOPE.href));
    if (app) await app.focus();
    else await self.clients.openWindow(SCOPE.href);
  })());
});
