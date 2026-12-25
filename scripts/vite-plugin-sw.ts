import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * Emits a small, dependency-free service worker after the production build.
 * It precaches every emitted asset so the entire application (solvers run in
 * Web Workers, tables live in IndexedDB) keeps working fully offline.
 */
export function offlineServiceWorker(): Plugin {
  let outDir = 'dist';
  let base = '/';
  return {
    name: 'puzzleforge-offline-sw',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      base = config.base || '/';
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string, prefix = '') => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
          else if (entry.name !== 'sw.js') files.push(rel);
        }
      };
      if (!fs.existsSync(outDir)) return;
      walk(outDir);
      const urls = files.map((f) => `${base}${f}`.replace(/\/{2,}/g, '/')).sort();
      // Cache name changes whenever the build output changes, so old caches are dropped on activate.
      let stamp = 2166136261;
      for (const u of urls) for (let i = 0; i < u.length; i++) stamp = Math.imul(stamp ^ u.charCodeAt(i), 16777619) >>> 0;
      const cacheName = `puzzleforge-${stamp.toString(36)}`;
      const sw = `/* PuzzleForge offline service worker (auto-generated) */
const CACHE = ${JSON.stringify(cacheName)};
const PRECACHE = ${JSON.stringify(urls, null, 1)};
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Navigations: network first so a fresh deploy is picked up, offline falls back to the cached shell.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match(${JSON.stringify(`${base}index.html`)})))
    );
    return;
  }
  // Static assets have content-hashed names: cache first, then network (and remember new files such as cubing chunks).
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() => undefined);
    })
  );
});
`;
      fs.writeFileSync(path.join(outDir, 'sw.js'), sw, 'utf8');
    },
  };
}
