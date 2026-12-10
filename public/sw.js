// Admin app service worker. It exists so browsers treat the console as an installable app and
// show a friendly page when there is no signal. It caches nothing from the console itself:
// every page and action is private and must always come fresh from the server.
const OFFLINE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f0f11;color:#e7e7ea;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}button{margin-top:16px;padding:10px 18px;border-radius:8px;border:0;background:#fbbf24;color:#111;font:inherit;font-weight:600}</style></head>
<body><div><img src="/pwa/icon-192.png" width="72" height="72" alt=""><h1 style="font-size:20px;margin:12px 0 4px">You're offline</h1><p style="margin:0;color:#a1a1aa">The console needs a connection. Try again when you're back online.</p><button onclick="location.reload()">Try again</button></div></body></html>`

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open('adm-shell-v1').then((c) => c.add('/pwa/icon-192.png')).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== 'adm-shell-v1').map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })))
    return
  }
  if (url.pathname === '/pwa/icon-192.png') {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req)))
  }
})
