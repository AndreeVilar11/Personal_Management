import { $, el, fill, lsSet, other, sb, state } from './base.js';
import { render } from './financas.js';
import { loadTasks } from './tarefas.js';

// ---------- notificações ----------
const PUSH_FN = 'notificacoes';
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let pushState = 'unknown'; // on | off | denied | ios-browser | unsupported | busy
let pushMsg = '';

/** Pede à Edge Function que avise o outro. Corre em segundo plano: se falhar, a tarefa fica guardada na mesma. */
export function notifyTask(event, taskId) {
  sb.functions.invoke(PUSH_FN, { body: { type: 'task', event, task_id: taskId } })
    .then(({ error }) => { if (error) console.warn('notificação:', error.message); })
    .catch((e) => console.warn('notificação:', e));
}

function b64ToBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
async function currentSub() {
  // sem service worker ativo (ex.: navegação privada), "ready" nunca chega: desistir ao fim de 3 s
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 3000))]);
  return reg ? reg.pushManager.getSubscription() : null;
}
async function saveSub(sub) {
  const j = sub.toJSON();
  const device = isIOS ? 'iPhone' : /android/i.test(navigator.userAgent) ? 'Android' : 'Outro';
  return sb.from('push_subscriptions').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
    user_id: state.user.id, device }, { onConflict: 'endpoint' });
}
export async function refreshPushState() {
  if (!pushSupported()) pushState = isIOS && !isStandalone() ? 'ios-browser' : 'unsupported';
  else if (Notification.permission === 'denied') pushState = 'denied';
  else {
    const sub = Notification.permission === 'granted' ? await currentSub().catch(() => null) : null;
    pushState = sub ? 'on' : 'off';
    if (sub) saveSub(sub); // mantém a morada deste telemóvel atualizada
  }
  renderPush();
}
async function enablePush() {
  // No iPhone, o pedido de autorização tem de vir logo a seguir ao toque.
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { pushState = perm === 'denied' ? 'denied' : 'off'; renderPush(); return; }
  pushState = 'busy'; pushMsg = ''; renderPush();
  try {
    const { data, error } = await sb.functions.invoke(PUSH_FN, { body: { type: 'key' } });
    if (error || !data?.key) throw new Error(error?.message || 'sem chave');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription()
      ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(data.key) });
    const { error: e2 } = await saveSub(sub);
    if (e2) throw new Error(e2.message);
    pushState = 'on';
  } catch (e) {
    console.error('ativar notificações:', e);
    pushState = 'off'; pushMsg = `Não foi possível ativar. ${e.message ?? e}`;
  }
  renderPush();
}
export async function forgetThisPhone() {
  if (!pushSupported()) return;
  const sub = await currentSub().catch(() => null);
  if (!sub) return;
  await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe().catch(() => {});
}
async function disablePush() {
  pushState = 'busy'; renderPush();
  await forgetThisPhone();
  pushState = 'off'; renderPush();
}
function renderPush() {
  const box = $('#home-push');
  if (!box) return;
  const card = (title, meta, onclick, cls = 'accent-text') => el('section', { class: 'block' },
    el('ul', { class: 'list flat group-card' }, el('li', onclick ? { onclick } : { class: 'readonly' },
      el('div', { class: 'item-main' }, el('div', { class: `item-desc ${cls}` }, title), el('div', { class: 'item-meta' }, meta)))));
  const what = `Às 10h com as tarefas do dia, e quando ${other()?.name ?? 'o outro'} te passa ou conclui uma tarefa.`;
  if (pushState === 'on') fill(box, el('p', { class: 'home-push-on' }, 'Notificações das tarefas ativas neste telemóvel · ',
    el('button', { class: 'text-btn accent', type: 'button', onclick: disablePush }, 'Desligar')));
  else if (pushState === 'off') fill(box, card('Ativar notificações das tarefas', pushMsg || what, enablePush, pushMsg ? 'warn-text' : 'accent-text'));
  else if (pushState === 'busy') fill(box, card('A ativar notificações…', what, null, ''));
  else if (pushState === 'denied') fill(box, card('Notificações bloqueadas',
    isIOS ? 'Para as receber: Definições do iPhone → Notificações → Família Da Costa Vilar → Permitir.'
      : 'Para as receber: nas definições do telemóvel, abre esta app (ou o Chrome) → Notificações → Permitir.', null, 'warn-text'));
  else if (pushState === 'ios-browser') fill(box, card('Notificações das tarefas',
    'No iPhone só funcionam com a app aberta a partir do ecrã principal (Partilhar → Adicionar ao ecrã principal).', null, ''));
  else fill(box);
}

// Tocar numa notificação abre as Tarefas.
function openTasksFromNotification() {
  state.module = 'tasks'; lsSet('module', 'tasks');
  if (state.user) loadTasks().then(render);
}
if (location.hash === '#tarefas') {
  lsSet('module', 'tasks'); state.module = 'tasks';
  history.replaceState(null, '', location.pathname + location.search);
}
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.open === 'tasks') openTasksFromNotification(); });

// Título grande que encolhe ao fazer scroll (como no iPhone)
const topbarEl = document.querySelector('.topbar');
let compactTop = false;
addEventListener('scroll', () => {
  if (document.body.classList.contains('scroll-locked')) return; // folha aberta: o ecrã de trás está parado
  const c = scrollY > 40;
  if (c !== compactTop) { compactTop = c; topbarEl.classList.toggle('compact', c); }
}, { passive: true });
