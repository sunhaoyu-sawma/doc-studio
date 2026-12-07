const SHELL_CACHE = 'doc-studio-shell-v2.1.10';
const ASSET_CACHE = 'doc-studio-assets-v2.1.5';
const SHELL = ['./','./index.html','./style.css','./workspace.css','./workspace.js','./app.js','./scan.js','./scan-worker.js',
  './conversion.js','./library.js','./editor-tools.js','./pdf-tools.js','./pdf-markup.js','./spreadsheet.js','./searchable-pdf.js','./pdf-images.js','./word-import.js','./camera.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
const BASE = new URL(self.registration.scope);

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(SHELL_CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const names = await caches.keys();
    await Promise.all(names.filter(name=>name.startsWith('doc-studio-') &&
      ![SHELL_CACHE,ASSET_CACHE].includes(name)).map(name=>caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const {request} = event;
  const url = new URL(request.url);
  if (request.method!=='GET' || url.origin!==BASE.origin || !url.pathname.startsWith(BASE.pathname)) return;
  const isAsset = url.pathname.startsWith(new URL('vendor/',BASE).pathname);
  if (!isAsset && !SHELL.some(file=>new URL(file,BASE).pathname===url.pathname) && request.mode!=='navigate') return;
  event.respondWith((async()=>{
    const cache = await caches.open(isAsset ? ASSET_CACHE : SHELL_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok && isAsset && response.status===200) await cache.put(request,response.clone());
      return response;
    } catch (error) {
      if (request.mode==='navigate') return cache.match('./index.html');
      throw error;
    }
  })());
});
