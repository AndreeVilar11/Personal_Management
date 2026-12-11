// Guarda a "casca" da app para abrir rápido; os dados vêm sempre do Supabase.
const CACHE = 'personal-management-v42';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'manifest.webmanifest', 'icon.svg',
  ...['base', 'dados', 'aspeto', 'navegacao', 'financas', 'despesas', 'orcamento', 'compras', 'patrimonio', 'tarefas',
    'inicio', 'notificacoes'].map((m) => `js/${m}.js`)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
// Rede primeiro (para receber atualizações), cache se estiver offline.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request))
  );
});

// Notificações (tarefas). O iPhone exige que cada envio mostre uma notificação.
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
