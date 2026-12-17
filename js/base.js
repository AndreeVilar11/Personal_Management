import { createClient } from './supabase-lib.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

// Linhas que este telemóvel acabou de escrever. O Supabase avisa todos os telemóveis de cada
// alteração, incluindo quem a fez; estes ids servem para não recarregar por causa do próprio eco.
const ownWrites = new Map(); // id → quando
const OWN_ECHO_MS = 15000;
function rememberIds(x) {
  if (!x) return;
  if (Array.isArray(x)) { x.forEach(rememberIds); return; }
  if (typeof x === 'object' && x.id) ownWrites.set(String(x.id), Date.now());
}
async function trackedFetch(input, init = {}) {
  const res = await fetch(input, init);
  const method = (init.method || 'GET').toUpperCase();
  const url = String(input?.url ?? input);
  if (method !== 'GET' && url.includes('/rest/v1/') && !url.includes('/rest/v1/rpc/')) {
    try {
      for (const m of url.matchAll(/[?&]id=(?:eq\.|in\.\()([^&]+)/g)) {
        decodeURIComponent(m[1]).replace(/\)$/, '').split(',').forEach((id) => ownWrites.set(id.replace(/"/g, ''), Date.now()));
      }
      if (typeof init.body === 'string') rememberIds(JSON.parse(init.body));
      if (res.ok && res.status !== 204) rememberIds(await res.clone().json());
    } catch { /* corpo sem JSON: nada a registar */ }
  }
  return res;
}
/** true se o aviso de tempo real é só o eco de uma alteração feita neste telemóvel. */
export function isOwnEcho(payload) {
  const id = payload?.new?.id ?? payload?.old?.id;
  const at = id && ownWrites.get(String(id));
  return !!at && Date.now() - at < OWN_ECHO_MS;
}

export const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
  global: { fetch: trackedFetch },
});

// ---------- utilitários ----------
export const $ = (s) => document.querySelector(s);
const eur = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
// Modo privado: esconde todos os valores em dinheiro (para mostrar a app a outras pessoas)
export let privacy = (() => { try { return localStorage.getItem('privacy') === '1'; } catch { return false; } })();
export function setPrivacy(on) { privacy = on; }
export const MASK = '•••• €';
export const fmt = (n) => privacy ? MASK : eur.format(Number(n) || 0);
export const monthFmt = new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' });
export const dayFmt = new Intl.DateTimeFormat('pt-PT', { weekday: 'long', day: 'numeric', month: 'short' });
const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Primeiro dia do mês, em texto (2027-03-01). */
export const monthIso = (d) => isoDate(new Date(d.getFullYear(), d.getMonth(), 1));

/**
 * Limites em vigor num mês: por categoria, o mais recente com "a partir de" ≤ mês.
 * Um limite a 0 quer dizer "deixou de ter limite". Devolve Map category_id → linha.
 */
export function limitsAt(rows, month) {
  const best = new Map();
  for (const r of rows) {
    if (r.valid_from > month) continue;
    const cur = best.get(r.category_id);
    if (!cur || r.valid_from > cur.valid_from) best.set(r.category_id, r);
  }
  for (const [k, r] of best) if (!(Number(r.amount) > 0)) best.delete(k);
  return best;
}

/** O plano da casa em vigor num mês (ou null). */
export function planAt(rows, month) {
  return rows.filter((p) => p.valid_from <= month).sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0] ?? null;
}

/** Entradas extra certas e ativas: são as únicas que contam no plano. */
const certainExtras = (extras) => extras.filter((e) => e.active !== false && e.kind === 'certain');
/** A parte de uma entrada certa que cai num mês (1–12): valor anual × % do mês ÷ soma das %. */
export function extraInMonth(e, m) {
  const months = e.months ?? [];
  const sum = months.reduce((s, x) => s + Number(x.pct), 0);
  const here = months.find((x) => Number(x.m) === m);
  return sum && here ? (Number(e.annual_amount) * Number(here.pct)) / sum : 0;
}

/** Rendimento por mês a usar no plano: (líquido × 12 ou 14 + entradas certas por ano) ÷ 12. */
export const incomePerMonth = (p, extras = []) => (p ? (Number(p.income_monthly) * Number(p.income_payments)
  + Number(p.income_extras ?? 0) + certainExtras(extras).reduce((s, e) => s + Number(e.annual_amount), 0)) / 12 : 0);

/**
 * O que entra de facto num mês: o líquido normal, mais o subsídio no mês em que é pago
 * (com 14 meses), mais os extras repartidos. É o que se usa no fecho do mês.
 */
export function incomeInMonth(p, month, extras = [], receipts = []) {
  if (!p) return 0;
  const m = Number(month.slice(5, 7));
  const base = Number(p.income_monthly);
  const subs = Number(p.income_payments) === 14
    ? (m === Number(p.holiday_month ?? 6) ? base : 0) + (m === Number(p.xmas_month ?? 11) ? base : 0) : 0;
  return base + subs + Number(p.income_extras ?? 0) / 12 + extrasInMonth(month, extras, receipts);
}
/** Entradas extra de um mês: a parte das certas que cai nesse mês + o que foi registado (variáveis). */
export function extrasInMonth(month, extras = [], receipts = []) {
  const m = Number(month.slice(5, 7));
  return certainExtras(extras).reduce((s, e) => s + extraInMonth(e, m), 0)
    + receipts.filter((r) => r.month === month).reduce((s, r) => s + Number(r.amount), 0);
}
export const today = () => isoDate(new Date());
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Aceita "12,5", "12.50", "1 234,56" → 12.5 / 12.5 / 1234.56 ; inválido → NaN */
export function parseAmount(v) {
  let s = String(v ?? '').trim().replace(/\s|€/g, '');
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '');
  s = s.replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(parseFloat(s) * 100) / 100;
}
export const amountToInput = (n) => String(Number(n).toFixed(2)).replace('.', ',');

/** Como replaceChildren, mas ignora elementos vazios (null/undefined/false). */
export function fill(node, ...children) {
  node.replaceChildren(...children.filter((c) => c != null && c !== false));
}

export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

// ---------- estado ----------
export function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
export function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } }
export const state = {
  user: null,
  members: [],      // [{user_id, name}]
  balances: [],     // [{user_id, name, balance}]
  expenses: [],     // do mês visível
  settlements: [],  // do mês visível
  recurring: [],
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  editingExpense: null,
  editingRecurring: null,
  tab: 'expenses',
  categories: [],   // [{id, name, sort, active}]
  usage: new Map(), // category_id → nº de usos (90 dias)
  suggest: new Map(), // descrição normalizada → category_id
  uncategorized: [], // despesas antigas sem categoria (editáveis por mim)
  queue: false,      // a classificar em sequência
  groups: [],        // [{id, name, is_default, archived_at}]
  allBalances: [],   // saldos de todos os grupos
  budgets: [],       // limites MENSAIS em vigor no mês visível (calculados de budgetRows)
  budgetRows: [],    // todos os limites do grupo, com histórico [{category_id, amount, period, valid_from}]
  plan: [],          // plano da casa com histórico [{valid_from, income_monthly, income_payments, …}]
  monthSpend: [],    // gasto por grupo, mês e categoria (últimos 13 meses)
  extras: [],        // entradas extra da casa [{name, kind: certain|variable, annual_amount, months: [{m, pct}]}]
  receipts: [],      // valores que entraram de facto [{extra_id, month, amount}] (últimos 13 meses)
  editingBudget: null,
  filter: 'all',     // lista de despesas: all | shared | mine
  module: 'home', // home | finance | shopping | tasks — a app abre sempre no Início
  home: { budgets: [], expenses: [] }, // dados da Casa no mês corrente (para o Início)
  lists: [], items: [], frequent: [],     // compras
  shopView: lsGet('shopView') === 'meals' ? 'meals' : 'list', // Compras: lista | refeições
  dishes: [], meals: [], mealWeek: null,  // refeições: pratos (com ingredientes), refeições à vista, semana à vista (null = esta)
  listId: lsGet('listId'),
  finishDismissed: new Set(),
  editingItem: null, editingList: null,
  tasks: [], tfilter: lsGet('tfilter') || 'mine', editingTask: null,
  assets: [], snaps: [], series: [], goals: [], allocs: [], progress: [], // património
  history: [], // despesas recentes do grupo (sugestões ao escrever)
  editingAsset: null, editingGoal: null,
  groupId: (() => { try { return localStorage.getItem('groupId'); } catch { return null; } })(),
};
export const currentGroup = () => state.groups.find((g) => g.id === state.groupId);
export const isDefaultGroup = () => !!currentGroup()?.is_default;
export const isArchived = () => !!currentGroup()?.archived_at;
export const groupOpen = (id) => { const g = state.groups.find((x) => x.id === id); return g && !g.archived_at; };
export const myBalance = (gid) => Number(state.allBalances.find((b) => b.group_id === gid && b.user_id === state.user.id)?.balance ?? 0);
export const catName = (id) => state.categories.find((c) => c.id === id)?.name;
export const normDesc = (s) => String(s ?? '').trim().toLowerCase();
export const nameOf = (id) => state.members.find((m) => m.user_id === id)?.name ?? '?';
export const me = () => state.members.find((m) => m.user_id === state.user?.id);
export const other = () => state.members.find((m) => m.user_id !== state.user?.id);

// ---------- deslizar para apagar (como no Gmail) ----------
const SWIPE_OPEN = 92; // largura do botão "Apagar" quando fica aberto
let openSwipe = null;  // a linha que está aberta (só uma de cada vez)
function closeSwipe(li = openSwipe) {
  if (!li) return;
  li.classList.add('swipe-anim'); li.style.setProperty('--sx', '0px');
  if (openSwipe === li) openSwipe = null;
}
document.addEventListener('pointerdown', (ev) => { if (openSwipe && !openSwipe.contains(ev.target)) closeSwipe(); }, true);
/**
 * Liga o gesto a uma linha: deslizar para a esquerda mostra "Apagar"; deslizar até ao fim apaga logo.
 * O toque normal na linha continua a funcionar; o scroll vertical também (touch-action: pan-y).
 */
export function swipeToDelete(li, onDelete) {
  li.classList.add('swipeable');
  const del = el('button', { class: 'swipe-del', type: 'button', 'aria-label': 'Apagar',
    onclick: (ev) => { ev.stopPropagation(); go(); } }, 'Apagar');
  li.append(del);
  let x0 = 0, y0 = 0, start = 0, sx = 0, dragging = false, decided = false, pid = null;
  const set = (v) => { sx = v; li.style.setProperty('--sx', `${v}px`); };
  function go() {
    li.classList.add('swipe-anim'); set(-li.offsetWidth);
    if (openSwipe === li) openSwipe = null;
    setTimeout(onDelete, 160);
  }
  li.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    x0 = ev.clientX; y0 = ev.clientY; start = openSwipe === li ? -SWIPE_OPEN : 0;
    dragging = false; decided = false; pid = ev.pointerId;
  });
  li.addEventListener('pointermove', (ev) => {
    if (ev.pointerId !== pid) return;
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!decided) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      decided = true;
      dragging = Math.abs(dx) > Math.abs(dy) * 1.2 && (dx < 0 || start < 0);
      if (!dragging) return;
      if (openSwipe && openSwipe !== li) closeSwipe();
      li.classList.remove('swipe-anim');
      try { li.setPointerCapture(pid); } catch { /* sem captura: segue na mesma */ }
    }
    if (dragging) set(Math.min(0, start + dx));
  });
  const end = (ev) => {
    if (ev.pointerId !== pid) return;
    pid = null;
    if (!dragging) return;
    dragging = false;
    li.dataset.swiped = '1'; setTimeout(() => { delete li.dataset.swiped; }, 50); // não abrir a folha
    li.classList.add('swipe-anim');
    if (-sx > li.offsetWidth * 0.55) go();
    else if (-sx > SWIPE_OPEN * 0.6) { set(-SWIPE_OPEN); openSwipe = li; }
    else closeSwipe(li);
  };
  li.addEventListener('pointerup', end);
  li.addEventListener('pointercancel', end);
  // um toque numa linha aberta fecha-a; um toque logo a seguir a deslizar não abre a folha
  li.addEventListener('click', (ev) => {
    if (ev.target.closest('.swipe-del')) return; // o botão "Apagar" tem de receber o toque
    if (li.dataset.swiped || openSwipe === li) { ev.stopPropagation(); ev.preventDefault(); if (!li.dataset.swiped) closeSwipe(li); }
  }, true);
  return li;
}

// ---------- avisos (com Desfazer) ----------
let toastTimer = null;
function hideToast() {
  const t = $('#toast');
  t.classList.remove('show'); t.hidden = true; document.body.classList.remove('toast-on');
  try { if (t.matches(':popover-open')) t.hidePopover(); } catch { /* sem popover */ }
}
/**
 * Enquanto uma folha (dialog modal) está aberta, o browser bloqueia toques em tudo o que está fora dela,
 * incluindo o aviso. Por isso o aviso vive dentro da folha de cima; quando ela fecha, volta para a de baixo.
 */
function placeToast() {
  const t = $('#toast');
  const open = [...document.querySelectorAll('dialog[open]')];
  const host = document.activeElement?.closest?.('dialog[open]') ?? open[open.length - 1] ?? document.body;
  if (t.parentElement === host) return;
  const showing = !t.hidden;
  host.append(t); // mudar de sítio fecha o popover
  try { if (showing && t.showPopover && !t.matches(':popover-open')) t.showPopover(); } catch { /* sem popover */ }
}
document.addEventListener('close', (ev) => { if (ev.target instanceof HTMLDialogElement) placeToast(); }, true);

/** Aviso curto na parte de baixo. Com `undo`, mostra "Desfazer" durante 5 segundos. */
export function toast(msg, undo = null) {
  const t = $('#toast');
  placeToast();
  fill(t, el('span', {}, msg), undo ? el('button', { type: 'button',
    onclick: async () => { hideToast(); await undo(); } }, 'Desfazer') : null);
  t.hidden = false; document.body.classList.add('toast-on');
  // por cima de qualquer folha aberta (camada superior do browser), quando o telemóvel o suporta
  try { if (t.showPopover) { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } } catch { /* sem popover */ }
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, undo ? 5000 : 2200);
}
/** Apaga logo e oferece "Desfazer", que volta a inserir a linha tal como estava (mesmo id). */
export async function deleteWithUndo(table, row, msg, reload) {
  const copy = { ...row };
  const { error } = await sb.from(table).delete().eq('id', row.id);
  if (error) { alert(`Não foi possível apagar: ${error.message}`); return; }
  await reload();
  toast(msg, async () => {
    const { error: e2 } = await sb.from(table).insert(copy);
    if (e2) alert(`Não foi possível repor: ${e2.message}`);
    await reload();
  });
}

// ---------- folhas: o ecrã de trás não mexe ----------
// No iPhone, deslizar dentro de uma folha (dialog) também fazia deslizar a lista por trás.
// Enquanto houver uma folha aberta, a página fica presa no sítio onde estava; ao fechar, volta lá.
let lockedY = 0;
function syncScrollLock() {
  const open = document.querySelector('dialog[open]');
  const body = document.body;
  if (open && !body.classList.contains('scroll-locked')) {
    lockedY = window.scrollY;
    body.style.top = `-${lockedY}px`;
    body.classList.add('scroll-locked');
  } else if (!open && body.classList.contains('scroll-locked')) {
    body.classList.remove('scroll-locked');
    body.style.top = '';
    window.scrollTo(0, lockedY);
  }
}
new MutationObserver(syncScrollLock).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
