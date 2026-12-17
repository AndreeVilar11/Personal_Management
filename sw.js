// Guarda a "casca" da app para abrir rápido; os dados vêm sempre do Supabase.
const CACHE = 'personal-management-v50';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'manifest.webmanifest', 'icon.svg',
  'js/supabase-lib.js',
  ...['base', 'dados', 'aspeto', 'navegacao', 'financas', 'despesas', 'orcamento', 'compras', 'patrimonio', 'tarefas',
    'refeicoes', 'inicio', 'notificacoes'].map((m) => `js/${m}.js`)];

// Instalar: guarda a versão nova inteira. Se já houver uma versão a correr, a nova fica à espera
// até a pessoa tocar em "Atualizar" (a app mostra o aviso). Na primeira instalação entra logo.
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })));
    if (!self.registration.active) self.skipWaiting();
  })());
});
self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// Ficheiros da app: primeiro os guardados (abre instantâneo, mesmo sem rede); só vai à rede se faltar algum.
// Os dados (Supabase) são de outro endereço e não passam por aqui.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (/\/(rest|auth|functions|realtime|storage)\/v1\//.test(url.pathname)) return; // dados nunca vêm da cache
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(e.request, { ignoreSearch: true })
      ?? (e.request.mode === 'navigate' ? await c.match('index.html') : undefined);
    if (hit) return hit;
    const r = await fetch(e.request);
    if (r.ok) c.put(e.request, r.clone());
    return r;
  })());
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Família Da Costa Vilar', {
    body: d.body || '', icon: 'icon-192.png', tag: d.tag, renotify: !!d.tag,
    data: { url: d.url || './#tarefas' },
  }));
});
// Tocar na notificação: abre a app nas Tarefas (ou traz para a frente a que já está aberta).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './#tarefas', self.registration.scope).href;
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of open) {
      c.postMessage({ open: 'tasks' });
      if ('focus' in c) return c.focus();
    }
    return self.clients.openWindow(url);
  })());
});
