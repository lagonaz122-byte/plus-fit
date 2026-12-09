'use strict';

const CACHE_PREFIX = 'plus-fit-shell-';
const CACHE_NAME = CACHE_PREFIX + 'v16';
const SCOPE = new URL(self.registration.scope);
const files = ['./index.html', './style.css', './app.js', './food-scan.js', './vendor/zxing.min.js', './manifest.json',
  './icon-180.png', './icon-192.png', './icon-512.png'];
const shell = new Set(files.map(path => new URL(path, SCOPE).pathname));
const index = new URL('./index.html', SCOPE).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(files.map(path => new Request(new URL(path, SCOPE), { cache: 'reload' })));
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

async function networkFirst(request, key) {
  const cache = await caches.open(CACHE_NAME).catch(() => null);
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 4500);
  try {
    const response = await fetch(request, { cache: 'no-cache', signal: abort.signal });
    if (response.ok) {
      if (cache) await cache.put(key, response.clone()).catch(() => {});
      return response;
    }
    return (await cache?.match(key)) || response;
  } catch {
    return (await cache?.match(key)) || Response.error();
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
    event.respondWith(networkFirst(request, index));
  } else if (shell.has(url.pathname)) {
    event.respondWith(networkFirst(request, new URL(url.pathname, url.origin).href));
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
