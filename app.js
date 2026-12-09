import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

// ---------- utilitários ----------
const $ = (s) => document.querySelector(s);
const eur = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
// Modo privado: esconde todos os valores em dinheiro (para mostrar a app a outras pessoas)
let privacy = (() => { try { return localStorage.getItem('privacy') === '1'; } catch { return false; } })();
const MASK = '•••• €';
const fmt = (n) => privacy ? MASK : eur.format(Number(n) || 0);
const monthFmt = new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('pt-PT', { weekday: 'long', day: 'numeric', month: 'short' });
const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDate(new Date());
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Aceita "12,5", "12.50", "1 234,56" → 12.5 / 12.5 / 1234.56 ; inválido → NaN */
export function parseAmount(v) {
  let s = String(v ?? '').trim().replace(/\s|€/g, '');
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '');
  s = s.replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(parseFloat(s) * 100) / 100;
}
const amountToInput = (n) => String(Number(n).toFixed(2)).replace('.', ',');

/** Como replaceChildren, mas ignora elementos vazios (null/undefined/false). */
function fill(node, ...children) {
  node.replaceChildren(...children.filter((c) => c != null && c !== false));
}

function el(tag, attrs = {}, ...children) {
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
function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } }
const state = {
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
  budgets: [],       // limites do grupo atual [{id, category_id, amount}]
  editingBudget: null,
  filter: 'all',     // lista de despesas: all | shared | mine
  module: 'home', // home | finance | shopping | tasks — a app abre sempre no Início
  home: { budgets: [], expenses: [] }, // dados da Casa no mês corrente (para o Início)
  lists: [], items: [], frequent: [],     // compras
  listId: lsGet('listId'),
  finishDismissed: new Set(),
  editingItem: null, editingList: null,
  tasks: [], tfilter: lsGet('tfilter') || 'mine', editingTask: null,
  assets: [], snaps: [], series: [], goals: [], allocs: [], progress: [], // património
  history: [], // despesas recentes do grupo (sugestões ao escrever)
  editingAsset: null, editingGoal: null,
  groupId: (() => { try { return localStorage.getItem('groupId'); } catch { return null; } })(),
};
const currentGroup = () => state.groups.find((g) => g.id === state.groupId);
const isDefaultGroup = () => !!currentGroup()?.is_default;
const isArchived = () => !!currentGroup()?.archived_at;
const groupOpen = (id) => { const g = state.groups.find((x) => x.id === id); return g && !g.archived_at; };
const myBalance = (gid) => Number(state.allBalances.find((b) => b.group_id === gid && b.user_id === state.user.id)?.balance ?? 0);
function selectGroup(id) {
  state.groupId = id;
  try { localStorage.setItem('groupId', id); } catch { /* sem armazenamento */ }
  closePickers();
  refresh();
}
const catName = (id) => state.categories.find((c) => c.id === id)?.name;
const normDesc = (s) => String(s ?? '').trim().toLowerCase();
const nameOf = (id) => state.members.find((m) => m.user_id === id)?.name ?? '?';
const me = () => state.members.find((m) => m.user_id === state.user?.id);
const other = () => state.members.find((m) => m.user_id !== state.user?.id);

// ---------- autenticação ----------
async function init() {
  const { data } = await sb.auth.getSession();
  await onSession(data.session);
  sb.auth.onAuthStateChange((_e, session) => {
    if ((session?.user?.id ?? null) !== (state.user?.id ?? null)) onSession(session);
  });
}

async function onSession(session) {
  state.user = session?.user ?? null;
  $('#login').hidden = !!state.user;
  $('#app').hidden = !state.user;
  if (!state.user) return;

  const { data: members, error } = await sb.from('members').select('user_id,name').order('name');
  if (error) {
    console.error('members:', error);
    alert(`Erro a ler os membros: ${error.code ?? ''} ${error.message}`);
    await sb.auth.signOut();
    return;
  }
  if (!members?.some((m) => m.user_id === state.user.id)) {
    alert(`Esta conta (${state.user.email}) ainda não está ligada a um membro. Vê o passo 3 do README.`);
    await sb.auth.signOut();
    return;
  }
  state.members = members;
  await sb.rpc('post_recurring_expenses'); // lança as fixas do mês, se faltarem
  await refresh();
  subscribe();
  refreshPushState();
  updateOnline();
}

$('#login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  $('#login-error').textContent = '';
  if (SUPABASE_URL.includes('SEU-PROJETO') || SUPABASE_ANON_KEY.includes('COLAR')) {
    $('#login-error').textContent = 'O config.js ainda tem os valores de exemplo.';
    return;
  }
  let error;
  try {
    ({ error } = await sb.auth.signInWithPassword({
      email: String(f.get('email')).trim(), password: f.get('password'),
    }));
  } catch (e) { error = e; }
  if (!error) return;
  console.error('Login falhou:', error);
  const msg = String(error.message || error);
  const status = error.status ?? '';
  let text;
  if (/invalid login credentials/i.test(msg)) text = 'Email ou palavra-passe incorretos.';
  else if (/email not confirmed/i.test(msg)) text = 'A conta ainda não está confirmada no Supabase (Auto Confirm).';
  else if (/invalid api key|no api key|jwt|apikey/i.test(msg) || status === 401)
    text = 'A chave no config.js não é válida. Usa a chave anon/publishable.';
  else if (/fetch|network|load failed/i.test(msg) || status === 0)
    text = 'Não foi possível ligar ao Supabase. Verifica o SUPABASE_URL no config.js.';
  else text = 'Erro ao entrar.';
  $('#login-error').textContent = `${text} [${status} ${msg}]`;
});
$('#logout').addEventListener('click', async () => {
  await forgetThisPhone(); // este telemóvel deixa de receber as notificações desta pessoa
  sb.auth.signOut();
});

// ---------- dados ----------
async function refresh() {
  if (!navigator.onLine && state.groups.length) { // sem rede: manter o que já está no ecrã
    state.expenses = [...state.expenses.filter((e) => !e._pending), ...pendingFor(state.groupId)];
    render(); return;
  }
  const shopP = loadShopping();
  const tasksP = loadTasks();
  const wealthP = loadWealth();
  const { data: groups } = await sb.from('groups').select('*').order('created_at');
  state.groups = groups ?? [];
  if (!state.groups.some((g) => g.id === state.groupId)) {
    state.groupId = state.groups.find((g) => g.is_default)?.id ?? null;
  }
  const gid = state.groupId;
  const homeP = loadHome();
  // Casa: vista por mês. Outros grupos: o período todo.
  let expQ = sb.from('expenses').select('*').eq('group_id', gid);
  let setQ = sb.from('settlements').select('*').eq('group_id', gid);
  if (isDefaultGroup()) {
    const start = isoDate(state.month);
    const end = isoDate(new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1));
    expQ = expQ.gte('spent_on', start).lt('spent_on', end);
    setQ = setQ.gte('settled_on', start).lt('settled_on', end);
  }

  let prevQ = Promise.resolve({ data: null });
  if (isDefaultGroup()) {
    const ps = isoDate(new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1));
    prevQ = sb.from('expenses').select('amount,personal,in_budget,spent_on').eq('group_id', gid)
      .gte('spent_on', ps).lt('spent_on', isoDate(state.month));
  }
  const histP = sb.from('expenses').select('description,category_id,split,joint,personal,paid_by,amount,spent_on')
    .eq('group_id', gid).order('spent_on', { ascending: false }).limit(400);
  const [bal, exp, set, rec, cats, use, sug, unc, bud, prev] = await Promise.all([
    sb.from('group_balances').select('*'),
    expQ.order('spent_on', { ascending: false }).order('created_at', { ascending: false }),
    setQ,
    sb.from('recurring_expenses').select('*').order('day_of_month'),
    sb.from('categories').select('*').order('sort').order('name'),
    sb.from('category_usage').select('*'),
    sb.from('category_suggestions').select('*'),
    sb.from('expenses').select('*').is('category_id', null)
      .order('spent_on', { ascending: false }).limit(200),
    sb.from('budgets').select('*').eq('group_id', gid),
    prevQ,
  ]);
  const prevCounted = prev.data ? prev.data.filter((e) => !e.personal || e.in_budget) : null;
  state.prevTotal = prevCounted ? prevCounted.reduce((s, e) => s + Number(e.amount), 0) : null;
  // até ao mesmo dia do mês anterior (para comparar um mês ainda a decorrer de forma justa)
  const today = new Date().getDate();
  state.prevSameDay = prevCounted ? prevCounted
    .filter((e) => Number(e.spent_on.slice(8, 10)) <= today).reduce((s, e) => s + Number(e.amount), 0) : null;
  state.budgets = bud.data ?? [];
  await shopP;
  await tasksP;
  await wealthP;
  await homeP;
  state.categories = cats.data ?? [];
  state.usage = new Map((use.data ?? []).map((u) => [u.category_id, u.n]));
  state.suggest = new Map((sug.data ?? []).map((s) => [s.key, s.category_id]));
  state.uncategorized = (unc.data ?? []).filter((e) =>
    !e.category_id && groupOpen(e.group_id) && (!e.personal || isMine(e)));
  state.allBalances = bal.data ?? [];
  state.balances = state.allBalances.filter((b) => b.group_id === gid);
  state.expenses = [...(exp.data ?? []), ...pendingFor(gid).filter((e) => !isDefaultGroup()
    || (e.spent_on >= isoDate(state.month) && e.spent_on < isoDate(new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1))))];
  state.history = ((await histP).data ?? []).filter((e) => !e.personal || isMine(e));
  state.settlements = set.data ?? [];
  state.recurring = rec.data ?? [];
  render();
  flushQueue();
}

let channel;
function subscribe() {
  if (channel) return;
  let t; let st; let tt;
  const later = () => { clearTimeout(t); t = setTimeout(refresh, 300); };
  channel = sb.channel('changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'settlements' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'groups' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'budgets' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_items' }, () => { clearTimeout(st); st = setTimeout(async () => { await loadShopping(); render(); }, 250); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_lists' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'assets' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'asset_snapshots' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'goals' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'goal_allocations' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => { clearTimeout(tt); tt = setTimeout(async () => { await loadTasks(); render(); }, 250); })
    .subscribe();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}

// ---------- leitura do campo rápido das tarefas ----------
const WEEKDAYS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const normWord = (w) => w.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.,;:!?]+$/, '');
/**
 * "Regar plantas amanhã" → { title: 'Regar plantas', due_on: <amanhã>, assignee: <eu> }.
 * Datas: hoje, amanhã, depois de amanhã, dias da semana (segunda… domingo, com ou sem "-feira"), 12/12, sem data.
 * Responsável: "para <nome>", "@<nome>", "para os dois", "para mim". Sem data indicada: hoje.
 */
export function parseTask(text, members, meId, now = new Date()) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const n = words.map(normWord);
  const drop = new Set();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const plus = (k) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + k));
  let due = plus(0);
  let assignee = meId;
  const firstName = (m) => normWord(m.name.split(/\s+/)[0]);
  for (let i = 0; i < n.length; i++) {
    if (drop.has(i)) continue;
    const w = n[i];
    // responsável
    if (w === 'para' && (n[i + 1] === 'os' || n[i + 1] === 'as') && n[i + 2] === 'dois') { assignee = 'both'; [i, i + 1, i + 2].forEach((k) => drop.add(k)); continue; }
    if (w === 'para' && n[i + 1] === 'mim') { assignee = meId; drop.add(i); drop.add(i + 1); continue; }
    const art = n[i + 1] === 'a' || n[i + 1] === 'o';
    const at = w.startsWith('@') ? w.slice(1) : (w === 'para' ? (art ? n[i + 2] : n[i + 1]) : null);
    const who = at ? members.find((m) => firstName(m) === at) : null;
    if (who) {
      assignee = who.user_id; drop.add(i);
      if (w === 'para') { drop.add(i + 1); if (art) drop.add(i + 2); }
      continue;
    }
    // datas
    if (w === 'depois' && n[i + 1] === 'de' && n[i + 2] === 'amanha') { due = plus(2); [i, i + 1, i + 2].forEach((k) => drop.add(k)); continue; }
    if (w === 'amanha') { due = plus(1); drop.add(i); continue; }
    if (w === 'hoje') { due = plus(0); drop.add(i); continue; }
    if (w === 'sem' && n[i + 1] === 'data') { due = null; drop.add(i); drop.add(i + 1); continue; }
    const wd = WEEKDAYS.indexOf(w.replace(/-feira$/, ''));
    if (wd >= 0) {
      let k = (wd - now.getDay() + 7) % 7; if (k === 0) k = 7;
      due = plus(k); drop.add(i);
      if (n[i + 1] === 'feira') drop.add(i + 1);
      if (i > 0 && ['na', 'no', 'proxima', 'proximo', 'ate'].includes(n[i - 1]) && !drop.has(i - 1)) drop.add(i - 1);
      continue;
    }
    const dm = w.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (dm) {
      let d = new Date(now.getFullYear(), Number(dm[2]) - 1, Number(dm[1]));
      if (iso(d) < plus(0)) d = new Date(now.getFullYear() + 1, Number(dm[2]) - 1, Number(dm[1]));
      due = iso(d); drop.add(i);
      if (i > 0 && ['a', 'em', 'ate', 'dia'].includes(n[i - 1]) && !drop.has(i - 1)) drop.add(i - 1);
      continue;
    }
  }
  const title = words.filter((_, i) => !drop.has(i)).join(' ').replace(/[\s,;:–-]+$/, '').trim();
  return { title: title ? title[0].toUpperCase() + title.slice(1) : '', due_on: due, assignee };
}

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
function swipeToDelete(li, onDelete) {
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

// o "€" fica colado ao valor: o campo cresce com o que se escreve
function fitAmount() {
  const i = expForm.elements.amount;
  i.style.width = `${Math.max((i.value || i.placeholder).length, 3) * 0.62 + 0.2}em`;
}

// ---------- sugestões ao escrever a descrição da despesa ----------
const kindLabel = (e) => e.personal ? 'pessoal' : e.joint ? 'conjunta' : e.split === 'full' ? 'deve tudo' : 'a meias';
function drawSuggestions() {
  const box = $('#expense-sugg');
  const q = normDesc(expForm.elements.description.value);
  if (state.editingExpense || q.length < 2) { box.hidden = true; return; }
  const seen = new Map(); // descrição → { última despesa, n.º de vezes }
  for (const e of state.history) {
    const k = normDesc(e.description);
    if (!k.includes(q)) continue;
    const c = seen.get(k);
    if (c) c.n++; else seen.set(k, { e, n: 1 });
  }
  const list = [...seen.entries()].filter(([k]) => k !== q)
    .sort(([ka, a], [kb, b]) => (Number(kb.startsWith(q)) - Number(ka.startsWith(q))) || b.n - a.n)
    .slice(0, 3).map(([, v]) => v.e);
  fill(box, ...list.map((e) => el('button', { type: 'button', onclick: () => useSuggestion(e) },
    el('b', {}, e.description),
    el('small', {}, `${catName(e.category_id) ?? 'Sem categoria'} · ${kindLabel(e)} · última ${fmt(e.amount)}`))));
  box.hidden = list.length === 0;
}
/** Um toque preenche a descrição, a categoria e o tipo; o valor fica como está (muda sempre). */
function useSuggestion(e) {
  expForm.elements.description.value = e.description;
  if (e.category_id) { expCat.set(e.category_id); catTouched = true; $('#cat-hint').textContent = ''; }
  if (e.personal && !expForm.querySelector('[data-kind=personal]').hidden) setKind('personal');
  else if (e.joint) setKind('joint');
  else { expForm.dataset.split = e.split || 'half'; setKind('split'); }
  $('#expense-sugg').hidden = true;
}

// ---------- sem rede: despesas guardadas no telemóvel até haver ligação ----------
const QKEY = 'pendingExpenses';
let lastQueued = false;
const readQueue = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const writeQueue = (q) => { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch { /* sem espaço: fica só em memória */ } };
const isNetworkError = (err) => /fetch|network|load failed|offline|timed? ?out/i.test(String(err?.message ?? err ?? ''));
function queueExpense(row) { writeQueue([...readQueue(), row]); lastQueued = true; }
function pendingFor(gid) {
  return readQueue().filter((r) => r.group_id === gid).map((r) => ({ ...r, _pending: true, created_at: r.created_at ?? new Date().toISOString() }));
}
let flushing = false;
/** Envia as despesas por enviar. O id é criado no telemóvel, por isso repetir o envio não as duplica. */
async function flushQueue() {
  if (flushing || !navigator.onLine) return;
  const q = readQueue();
  if (!q.length) return;
  flushing = true;
  const { error } = await sb.from('expenses').upsert(q, { onConflict: 'id', ignoreDuplicates: true });
  flushing = false;
  if (error) {
    if (isNetworkError(error)) return; // tenta de novo mais tarde
    alert(`Não foi possível enviar ${q.length === 1 ? 'a despesa guardada' : `as ${q.length} despesas guardadas`} no telemóvel: ${error.message}`);
  }
  writeQueue([]);
  if (!error) toast(q.length === 1 ? 'Despesa enviada' : `${q.length} despesas enviadas`);
  refresh();
}
function updateOnline() {
  $('#offline-bar').hidden = navigator.onLine;
  if (navigator.onLine && state.user) flushQueue();
}
addEventListener('online', updateOnline);
addEventListener('offline', updateOnline);

// ---------- Resumo: secções recolhidas ----------
document.querySelectorAll('.fold > .fold-row').forEach((b) => b.addEventListener('click', () => {
  const sec = b.parentElement;
  sec.classList.toggle('open');
  b.setAttribute('aria-expanded', String(sec.classList.contains('open')));
}));

// ---------- tamanho de letra do sistema (iPhone) ----------
// A app acompanha o tamanho escolhido em Definições → Ecrã e brilho → Tamanho do texto.
(function systemTextSize() {
  if (!window.CSS?.supports?.('font', '-apple-system-body')) return;
  const probe = document.createElement('span');
  probe.style.cssText = 'font:-apple-system-body;position:absolute;visibility:hidden';
  probe.textContent = 'x';
  document.body.append(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  if (px > 0 && px !== 17) document.documentElement.style.fontSize = `${Math.min(Math.max(px / 17, 0.85), 1.4) * 100}%`;
})();

// ---------- aspeto: Automático (como o telemóvel) → Claro → Escuro ----------
const THEMES = ['auto', 'light', 'dark'];
const THEME_LABEL = { auto: 'Aspeto automático (como o telemóvel)', light: 'Modo claro', dark: 'Modo escuro' };
const THEME_ICON = {
  auto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
};
function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = dark ? '#111214' : '#ffffff'; m.removeAttribute('media'); });
  const b = $('#theme-btn');
  if (b) { b.innerHTML = THEME_ICON[t]; b.setAttribute('aria-label', `${THEME_LABEL[t]} · tocar para mudar`); }
}
let theme = THEMES.includes(lsGet('theme')) ? lsGet('theme') : 'auto';
applyTheme(theme);
$('#theme-btn').addEventListener('click', () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  lsSet('theme', theme); applyTheme(theme);
  toast(THEME_LABEL[theme]);
});
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (theme === 'auto') applyTheme('auto'); });

// ---------- modo privado (olho) ----------
const EYE_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function drawPrivacyBtn() {
  const b = $('#privacy-btn');
  b.innerHTML = privacy ? EYE_OFF : EYE_ON;
  b.setAttribute('aria-label', privacy ? 'Mostrar valores' : 'Esconder valores');
  b.setAttribute('aria-pressed', String(privacy));
  document.body.classList.toggle('private', privacy);
}
drawPrivacyBtn();
$('#privacy-btn').addEventListener('click', () => {
  privacy = !privacy;
  lsSet('privacy', privacy ? '1' : '0');
  drawPrivacyBtn(); render();
  toast(privacy ? 'Valores escondidos · toca no olho para os mostrar' : 'Valores visíveis');
});

// ---------- avisos (com Desfazer) ----------
let toastTimer = null;
function hideToast() {
  const t = $('#toast');
  t.classList.remove('show'); t.hidden = true; document.body.classList.remove('toast-on');
  try { if (t.matches(':popover-open')) t.hidePopover(); } catch { /* sem popover */ }
}
/** Aviso curto na parte de baixo. Com `undo`, mostra "Desfazer" durante 5 segundos. */
function toast(msg, undo = null) {
  const t = $('#toast');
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
async function deleteWithUndo(table, row, msg, reload) {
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

// ---------- desenho ----------
/** Título do topo: sempre o módulo; por baixo, o grupo ou a lista atual (toca para mudar). */
function setTitle(title, context = null) {
  const t = $('#group-title');
  fill(t, title ? el('span', { class: 't' }, title) : null, context ? el('span', { class: 'ctx' }, context) : null);
  t.classList.toggle('has-ctx', !!context);
  $('.topbar').hidden = !title;
}
function render() {
  document.body.dataset.module = state.module; // cor do módulo no título e na barra de baixo
  const shop = state.module === 'shopping';
  const home = state.module === 'home';
  const tasks = state.module === 'tasks';
  $('#mod-finance').hidden = shop || home || tasks;
  $('#mod-shopping').hidden = !shop;
  $('#mod-home').hidden = !home;
  $('#mod-tasks').hidden = !tasks;
  $('#topbar-action').hidden = !shop;
  $('#topbar-spacer').hidden = shop;
  $('#group-title').classList.toggle('nodrop', home || tasks);
  if (tasks) {
    setTitle('Tarefas');
    renderTasks();
    renderDrawer();
    return;
  }
  if (home) {
    setTitle(''); // no Início, o título é a saudação
    renderHome();
    renderDrawer();
    return;
  }
  if (shop) {
    setTitle('Compras', currentList()?.name ?? 'Escolher lista');
    renderShopping();
    renderDrawer();
    return;
  }
  const g = currentGroup();
  setTitle('Finanças', g?.name ?? '');
  const monthly = isDefaultGroup();
  $('#month-label').textContent = monthly ? cap(monthFmt.format(state.month)) : 'Todo o período';
  $('#prev-month').hidden = !monthly;
  $('#next-month').hidden = !monthly;
  const now = new Date();
  $('#next-month').disabled =
    state.month.getFullYear() === now.getFullYear() && state.month.getMonth() === now.getMonth();
  $('#archived-banner').hidden = !isArchived();
  $('#list-help').textContent = isArchived() ? 'Grupo arquivado: só consulta.' : '';
  $('#list-help').hidden = !isArchived();
  // as despesas pessoais só existem no grupo Casa
  // fora da Casa tudo é partilhado: os filtros não acrescentam nada
  document.querySelector('.filters').hidden = !monthly;
  if (!monthly) state.filter = 'all';
  $('#mine-block').hidden = !monthly;
  showTab(state.tab);
  renderDrawer();
  renderBalance();
  renderSummary();
  renderMine();
  renderList();
  renderUncategorized();
  renderRecurring();
  renderBudget();
  renderWealth();
}

function renderBalance() {
  const mine = Number(state.balances.find((b) => b.user_id === state.user.id)?.balance ?? 0);
  $('#archive-btn').hidden = true;
  const o = other()?.name ?? 'o outro';
  const amt = $('#balance-amount');
  amt.className = 'balance-amount';
  if (Math.abs(mine) < 0.005) {
    $('#balance-label').textContent = 'Estão quites';
    amt.textContent = fmt(0);
    $('#settle-btn').hidden = true;
    $('#archive-btn').hidden = isDefaultGroup() || isArchived();
  } else if (mine > 0) {
    $('#balance-label').textContent = `${o} deve-te`;
    amt.textContent = fmt(mine);
    amt.classList.add('pos');
    $('#settle-btn').hidden = false;
  } else {
    $('#balance-label').textContent = `Deves a ${o}`;
    amt.textContent = fmt(-mine);
    amt.classList.add('neg');
    $('#settle-btn').hidden = false;
  }
  if (isArchived()) $('#settle-btn').hidden = true;
  if (state.tab === 'wealth') $('#archived-banner').hidden = true;
}

const sum = (arr) => arr.reduce((s, e) => s + Number(e.amount), 0);
const isMine = (e) => e.paid_by === state.user.id;

function renderSummary() {
  const shared = state.expenses.filter((e) => !e.personal);
  // linha recolhida: quem pagou, numa frase
  const paidBy = state.members.map((m) => `${m.user_id === state.user.id ? 'Tu' : m.name} ${fmt(sum(shared.filter((e) => !e.joint && e.paid_by === m.user_id)))}`);
  const jointTotal = sum(shared.filter((e) => e.joint));
  $('#summary-sum').textContent = [...paidBy, jointTotal ? `Conjunta ${fmt(jointTotal)}` : null].filter(Boolean).join(' · ');
  // despesas fixas (só na Casa)
  const activeRec = state.recurring.filter((r) => r.active);
  $('#fixed-block').hidden = !isDefaultGroup();
  $('#fixed-sum').textContent = activeRec.length
    ? `${activeRec.length} ${activeRec.length === 1 ? 'ativa' : 'ativas'} · ${fmt(sum(activeRec))}/mês` : 'Nenhuma ainda · toca para criar';
  const budgetPersonal = state.expenses.filter((e) => e.personal && e.in_budget);
  const row = (label, value, sub) => el('li', { class: 'readonly' },
    el('div', { class: 'item-main' }, el('div', { class: 'item-desc' }, label),
      sub ? el('div', { class: 'item-meta' }, sub) : null),
    el('div', { class: 'item-amount' }, fmt(value)));
  fill($('#summary'),
    // Por pessoa: as despesas a meias e, à parte, as "deve tudo" (contam pelo valor inteiro no saldo).
    ...state.members.flatMap((m) => {
      const paid = shared.filter((e) => !e.joint && e.paid_by === m.user_id);
      const label = m.user_id === state.user.id ? `${m.name} (tu)` : m.name;
      const debtor = state.members.find((x) => x.user_id !== m.user_id);
      const full = paid.filter((e) => e.split === 'full');
      return [
        row(label, sum(paid.filter((e) => e.split !== 'full')), 'Despesas a meias'),
        full.length ? row(label, sum(full), debtor?.user_id === state.user.id
          ? 'Deves tudo (conta inteira no saldo)' : `${debtor?.name ?? 'O outro'} deve tudo (conta inteira no saldo)`) : null,
      ];
    }),
    row('Conta conjunta', sum(shared.filter((e) => e.joint))),
    isDefaultGroup() ? row('Pessoais no orçamento', sum(budgetPersonal), 'Marcadas por cada um para o orçamento') : null,
  );
}

/** As tuas pessoais (só tu vês): total e divisão por categoria. */
function renderMine() {
  const mine = state.expenses.filter((e) => e.personal && isMine(e));
  const total = sum(mine);
  $('#mine-sum').textContent = mine.length ? `${mine.length} ${mine.length === 1 ? 'despesa' : 'despesas'} · ${fmt(total)} · só tu vês` : 'Nenhuma neste período · só tu vês';
  const byCat = new Map();
  for (const e of mine) byCat.set(e.category_id ?? null, (byCat.get(e.category_id ?? null) ?? 0) + Number(e.amount));
  const rows = [...byCat.entries()].sort((x, y) => y[1] - x[1]);
  const inBudget = sum(mine.filter((e) => e.in_budget));
  fill($('#mine-card'),
    el('div', { class: 'mine-head' },
      el('span', {}, isDefaultGroup() ? 'Total no mês' : 'Total no grupo'),
      el('strong', {}, fmt(total))),
    ...(rows.length ? rows.map(([id, v]) => {
      const row = el('div', { class: 'mine-row' },
        el('span', {}, id == null ? 'Por classificar' : catName(id) ?? '?'),
        el('span', { class: 'mine-val' }, fmt(v)));
      const bar = el('div', { class: 'mine-bar' }); bar.style.width = `${total ? (v / total) * 100 : 0}%`;
      return el('div', {}, row, bar);
    }) : [el('p', { class: 'b-sub' }, 'Sem despesas pessoais neste período.')]),
    inBudget > 0 ? el('p', { class: 'b-sub' }, `${fmt(inBudget)} incluídos no orçamento conjunto`) : null,
  );
}

/** Efeito da despesa no saldo de quem está a ver: + emprestaste, − ficas a dever, 0 não conta. */
function impactOf(e) {
  if (e.personal || e.joint) return 0;
  const share = e.split === 'full' ? Number(e.amount) : Number(e.amount) / 2;
  return e.paid_by === state.user.id ? share : -share;
}
/** Valor à direita: o total a preto e, por baixo, o efeito no saldo (verde / vermelho), como no Splitwise. */
function amountNode(e) {
  const imp = impactOf(e);
  const note = imp > 0 ? el('small', { class: 'pos-text' }, `emprestaste ${fmt(imp)}`)
    : imp < 0 ? el('small', { class: 'neg-text' }, `ficas a dever ${fmt(-imp)}`)
    : el('small', { class: 'muted' }, e.joint ? 'não conta no saldo' : isMine(e) ? 'só teu' : `só de ${nameOf(e.paid_by)}`);
  return el('div', { class: 'amount-stack' }, el('div', { class: 'item-amount' }, fmt(e.amount)), note);
}
/** Apagar uma despesa. Se veio de uma fixa, só sai deste mês (a fixa continua nos seguintes). */
function deleteExpense(e) {
  const msg = e.recurring_id ? `Apagaste «${e.description}» deste mês · a fixa continua` : `Apagaste «${e.description}»`;
  return deleteWithUndo('expenses', e, msg, refresh);
}
function expenseItem(e, { showPayer = true } = {}) {
  const editable = !e._pending && !isArchived() && (!e.personal || isMine(e));
  let meta;
  if (e.personal) meta = isMine(e) ? 'Pessoal' : `Pessoal · ${nameOf(e.paid_by)}`;
  else if (e.joint) meta = 'Conta conjunta';
  else if (e.split === 'full') {
    const debtor = state.members.find((m) => m.user_id !== e.paid_by);
    // quem deve tudo é quem não pagou, por isso "pago por" seria repetido
    meta = debtor ? (debtor.user_id === state.user.id ? 'Deves tudo' : `${debtor.name} deve tudo`) : 'Deve tudo';
  } else meta = null; // a meias: quem pagou já se lê à direita ("emprestaste" / "ficas a dever")
  if (!showPayer && e.personal) meta = null;
  const cat = catName(e.category_id);
  const catNode = cat ? el('span', { class: 'cat' }, cat)
    : el('span', { class: 'tag warn' }, 'por classificar');
  const li = el('li', editable ? { onclick: () => openExpense(e) } : { class: 'readonly' },
    el('div', { class: 'item-main' },
      el('div', { class: 'item-desc' }, e.description),
      el('div', { class: 'item-meta' }, catNode, meta ? ` · ${meta}` : null,
        e._pending ? el('span', { class: 'pending-tag' }, ' · por enviar') : null,
        e.recurring_id ? el('span', { class: 'tag' }, 'fixa') : null,
        e.personal && e.in_budget ? el('span', { class: 'tag' }, 'no orçamento') : null)),
    amountNode(e));
  return editable ? swipeToDelete(li, () => deleteExpense(e)) : li;
}

function fillList(list, items) {
  list.replaceChildren();
  let lastDay = null;
  for (const it of items) {
    if (it.date !== lastDay) {
      lastDay = it.date;
      list.append(el('li', { class: 'day-head' }, cap(dayFmt.format(new Date(it.date + 'T12:00')))));
    }
    list.append(it.node);
  }
}
const byDateDesc = (a, b) => (b.date + b.ts).localeCompare(a.date + a.ts);

function renderList() {
  const f = state.filter;
  const keep = (e) => f === 'mine' ? (e.personal && isMine(e))
    : f === 'shared' ? (!e.personal || e.in_budget)
    : true; // todas: partilhadas + as minhas pessoais (as do outro só chegam se estiverem no orçamento)
  document.querySelectorAll('.filters button').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.filter === f)));
  const items = [
    ...state.expenses.filter(keep)
      .map((e) => ({ date: e.spent_on, ts: e.created_at, node: expenseItem(e) })),
    ...(f === 'mine' ? [] : state.settlements).map((s) => ({
      date: s.settled_on, ts: s.created_at,
      node: ((li) => isArchived() ? li : swipeToDelete(li, () => deleteSettlement(s)))(
        el('li', isArchived() ? { class: 'settlement readonly' } : { class: 'settlement', onclick: () => deleteSettlement(s) },
          el('div', { class: 'item-main' },
            el('div', { class: 'item-desc' }, s.from_user === state.user.id ? `Pagaste a ${nameOf(s.to_user)}`
              : s.to_user === state.user.id ? `${nameOf(s.from_user)} pagou-te` : `${nameOf(s.from_user)} pagou a ${nameOf(s.to_user)}`),
            el('div', { class: 'item-meta' }, 'Acerto')),
          el('div', { class: 'amount-stack' }, el('div', { class: 'item-amount' }, fmt(s.amount)),
            el('small', { class: 'muted' }, 'acerta o saldo')))),
    })),
  ].sort(byDateDesc);
  fillList($('#expense-list'), items);
  $('#empty').hidden = items.length > 0;
  $('#empty').textContent = f === 'mine' ? 'Sem despesas pessoais neste período. Carrega em + para registar.'
    : 'Sem despesas neste período. Carrega em + para registar.';
}
document.querySelectorAll('.filters button').forEach((b) => b.addEventListener('click', () => {
  state.filter = b.dataset.filter;
  renderList();
}));

function renderRecurring() {
  const list = $('#recurring-list');
  $('#recurring-empty').hidden = state.recurring.length > 0;
  list.replaceChildren(...state.recurring.map((r) => swipeToDelete(
    el('li', { class: r.active ? '' : 'inactive', onclick: () => openRecurring(r) },
      el('div', { class: 'item-main' },
        el('div', { class: 'item-desc' }, r.description),
        el('div', { class: 'item-meta' },
          `Dia ${r.day_of_month} · ${catName(r.category_id) ?? 'Outros'} · ${r.personal ? 'Pessoal' : r.joint ? 'Conta conjunta' : `Dividido · pago por ${nameOf(r.paid_by)}`}`,
          r.active ? null : ' · inativa')),
      el('div', { class: 'item-amount' }, fmt(r.amount))),
    () => deleteRecurring(r))));
}

// ---------- navegação ----------
function showTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab-btn').forEach((x) => {
    x.classList.toggle('active', x.dataset.tab === tab);
    x.setAttribute('aria-pressed', String(x.dataset.tab === tab));
  });
  $('#tab-expenses').hidden = tab !== 'expenses';
  $('#tab-budget').hidden = tab !== 'budget';
  $('#tab-wealth').hidden = tab !== 'wealth';
  document.querySelector('.periodbar').hidden = tab === 'wealth';
  $('#fab').hidden = isArchived();
  $('#fab').setAttribute('aria-label', tab === 'budget' ? 'Definir limite' : tab === 'wealth' ? 'Nova conta ou investimento' : 'Nova despesa');
}

// ---------- folhas de escolha e barra de módulos ----------
function closePickers() {
  ['#group-sheet', '#list-pick-sheet'].forEach((s) => { if ($(s).open) $(s).close(); });
}

/** Barra de módulos e conteúdo das folhas de escolha (grupos e listas). */
function renderDrawer() {
  document.querySelectorAll('[data-module]').forEach((b) => b.classList.toggle('active', b.dataset.module === state.module));
  const pendingAll = state.items.filter((i) => !i.checked).length;
  $('#shop-total-count').textContent = pendingAll ? String(pendingAll) : '';
  const dueMine = myDueTasks().length;
  $('#task-count').textContent = dueMine ? String(dueMine) : '';
  const tick = (on) => el('span', { class: `tick${on ? ' on' : ''}`, 'aria-hidden': 'true' }, on ? '✓' : '');
  fill($('#drawer-lists'), ...state.lists.map((l) => {
    const n = state.items.filter((i) => i.list_id === l.id && !i.checked).length;
    const on = l.id === state.listId;
    return el('li', {}, el('button', { class: `row-btn${on ? ' active' : ''}`, type: 'button', onclick: () => selectList(l.id) },
      tick(on), el('span', {}, l.name), el('small', {}, n ? `${n} por comprar` : '')));
  }));
  const open = state.groups.filter((g) => !g.archived_at)
    .sort((x, y) => (y.is_default - x.is_default) || x.created_at.localeCompare(y.created_at));
  const archived = state.groups.filter((g) => g.archived_at)
    .sort((x, y) => y.archived_at.localeCompare(x.archived_at));
  const groupRow = (g) => {
    const b = myBalance(g.id);
    const on = g.id === state.groupId;
    const label = g.archived_at ? 'arquivado' : Math.abs(b) < 0.005 ? 'quites' : b > 0 ? `+${fmt(b)}` : `−${fmt(-b)}`;
    return el('li', {},
      el('button', { class: `row-btn${on ? ' active' : ''}`, type: 'button', onclick: () => selectGroup(g.id) },
        tick(on), el('span', {}, g.name),
        el('small', { class: g.archived_at || Math.abs(b) < 0.005 ? '' : b > 0 ? 'pos' : 'neg' }, label)));
  };
  fill($('#drawer-groups'), ...open.map(groupRow));
  fill($('#drawer-archived'), ...archived.map(groupRow));
  $('#archived-count').textContent = archived.length ? String(archived.length) : '0';
  $('#recurring-count').textContent = String(state.recurring.length);
}
$('#group-title').addEventListener('click', () => {
  if (state.module === 'finance') { renderDrawer(); $('#group-sheet').showModal(); }
  else if (state.module === 'shopping') { renderDrawer(); $('#list-pick-sheet').showModal(); }
});
// tocar fora de uma folha de escolha fecha-a
document.querySelectorAll('dialog.picker').forEach((d) => d.addEventListener('click', (ev) => { if (ev.target === d) d.close(); }));
$('#archived-toggle').addEventListener('click', () => {
  const list = $('#drawer-archived');
  list.hidden = !list.hidden;
  $('#archived-toggle').setAttribute('aria-expanded', String(!list.hidden));
});
$('#drawer-recurring').addEventListener('click', () => {
  closePickers();
  renderRecurring();
  $('#recurring-manager').showModal();
});
$('#add-recurring').addEventListener('click', () => openRecurring());
$('#fixed-open').addEventListener('click', () => { renderRecurring(); $('#recurring-manager').showModal(); });
$('#new-group').addEventListener('click', async () => {
  const name = prompt('Nome do novo grupo (ex.: Férias Algarve):')?.trim();
  if (!name) return;
  const { data, error } = await sb.from('groups').insert({ name }).select().single();
  if (error) { alert(`Não foi possível criar o grupo: ${error.message}`); return; }
  state.tab = 'expenses';
  selectGroup(data.id);
});
$('#archive-btn').addEventListener('click', async () => {
  const g = currentGroup();
  if (!g || !confirm(`Arquivar "${g.name}"? Fica guardado em Arquivados, só para consulta.`)) return;
  const { error } = await sb.rpc('archive_group', { gid: g.id });
  if (error) { alert(error.message); return; }
  selectGroup(state.groups.find((x) => x.is_default).id);
});
$('#unarchive-btn').addEventListener('click', async () => {
  const g = currentGroup();
  if (!g || !confirm(`Reabrir "${g.name}"?`)) return;
  const { error } = await sb.rpc('unarchive_group', { gid: g.id });
  if (error) { alert(error.message); return; }
  refresh();
});
document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => { showTab(b.dataset.tab); renderWealth(); }));
$('#prev-month').addEventListener('click', () => {
  state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1); refresh();
});
$('#next-month').addEventListener('click', () => {
  state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1); refresh();
});
document.querySelectorAll('[data-close]').forEach((b) =>
  b.addEventListener('click', () => b.closest('dialog').close()));

// ---------- categorias ----------
function orderedCategories() {
  return state.categories.filter((c) => c.active).sort((x, y) => {
    if (x.name === 'Outros') return 1;
    if (y.name === 'Outros') return -1;
    return (state.usage.get(y.id) ?? 0) - (state.usage.get(x.id) ?? 0) || x.sort - y.sort;
  });
}

/** Desenha os botões de categoria num formulário; devolve funções get/set. */
function categoryPicker(container, { onPick } = {}) {
  let value = null;
  const draw = () => {
    const cats = orderedCategories();
    const i = cats.findIndex((c) => c.id === value);
    if (i > 0) cats.unshift(cats.splice(i, 1)[0]);
    container.replaceChildren(
      ...cats.map((c) => el('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(c.id === value),
        onclick: () => { set(c.id); onPick?.(c.id); },
      }, c.name)),
      el('button', { type: 'button', class: 'chip add', onclick: addCategory }, '+ Nova'),
    );
  };
  const set = (id) => { value = id; draw(); container.scrollLeft = 0; };
  async function addCategory() {
    const name = prompt('Nome da nova categoria:')?.trim();
    if (!name) return;
    const exists = state.categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (exists) { set(exists.id); onPick?.(exists.id); return; }
    const { data, error } = await sb.from('categories').insert({ name }).select().single();
    if (error) { alert(`Não foi possível criar: ${error.message}`); return; }
    state.categories.push(data);
    set(data.id); onPick?.(data.id);
  }
  draw();
  return { get: () => value, set, redraw: draw };
}

function renderUncategorized() {
  const n = state.uncategorized.length;
  $('#uncat-banner').hidden = n === 0;
  $('#uncat-text').textContent = n === 1 ? '1 despesa por classificar' : `${n} despesas por classificar`;
}
$('#uncat-btn').addEventListener('click', () => {
  if (!state.uncategorized.length) return;
  state.queue = true;
  openExpense(state.uncategorized[0]);
});

// ---------- despesa ----------
const expForm = $('#expense-form');
expForm.elements.amount.addEventListener('input', () => fitAmount());
let catTouched = false; // o utilizador escolheu à mão → não sobrepor com sugestão
const expCat = categoryPicker($('#expense-cats'), {
  onPick: () => { catTouched = true; $('#cat-hint').textContent = ''; },
});
expForm.elements.description.addEventListener('input', () => {
  drawSuggestions();
  if (catTouched) return;
  const id = state.suggest.get(normDesc(expForm.elements.description.value));
  expCat.set(id ?? null);
  $('#cat-hint').textContent = id ? 'Sugerida a partir de registos anteriores' : '';
});
const KIND_HINT = {
  split: () => `Dividido a 50/50 com ${other()?.name ?? 'o outro'}.`,
  joint: () => 'Paga pela conta conjunta. Conta para o resumo, não para o saldo.',
  personal: () => `Só tu vês. Não entra no saldo com ${other()?.name ?? 'o outro'}.`,
};
function setKind(kind) {
  expForm.dataset.kind = kind;
  // (o estado dos botões é desenhado em updateSplit, que junta o tipo e a divisão)
  $('#budget-row').hidden = kind !== 'personal';
  $('#paid-by-row').hidden = kind === 'personal';
  updateSplit();
  updateRepeatRow();
}
// Uma só fila: A meias · Deve tudo · Conjunta · Pessoal
expForm.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.split) expForm.dataset.split = b.dataset.split;
  setKind(b.dataset.kind);
}));

/** "Metade cada" ou "o outro deve tudo": os nomes acompanham quem pagou (em "Mais opções"). */
function updateSplit() {
  const kind = expForm.dataset.kind;
  const split = expForm.dataset.split || 'half';
  expForm.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-pressed',
    String(b.dataset.kind === kind && (kind !== 'split' || b.dataset.split === split))));
  const payerId = expForm.elements.paid_by.value || state.user?.id;
  const debtor = state.members.find((m) => m.user_id !== payerId);
  const payer = state.members.find((m) => m.user_id === payerId);
  const iPaid = payerId === state.user?.id;
  if (kind === 'split' && split === 'full') {
    $('#kind-hint').textContent = iPaid
      ? `Pagaste tu; ${debtor?.name ?? 'o outro'} fica a dever o valor total.`
      : `Pagou ${payer?.name ?? 'o outro'}; ficas a dever o valor total.`;
  } else {
    $('#kind-hint').textContent = KIND_HINT[kind]?.() ?? '';
  }
}
expForm.elements.paid_by.addEventListener('change', updateSplit);
expForm.elements.spent_on.addEventListener('change', updateRepeatRow);

/** "Repetir todos os meses": só em despesas novas, no grupo Casa, e não pessoais. */
function updateRepeatRow() {
  const can = !state.editingExpense && isDefaultGroup();
  $('#repeat-row').hidden = !can;
  if (!can) expForm.elements.repeat.checked = false;
  const d = new Date((expForm.elements.spent_on.value || today()) + 'T12:00').getDate();
  const day = Math.min(d, 28);
  $('#repeat-hint').textContent = d > 28
    ? `Lançada no dia 28 de cada mês (os meses curtos não têm dia ${d}).`
    : `Lançada automaticamente no dia ${day} de cada mês. Gere as fixas no Resumo → Despesas fixas.`;
}

function openExpense(e = null, defaultKind = 'split') {
  state.editingExpense = e;
  expForm.reset();
  $('#expense-error').textContent = '';
  $('#expense-title').textContent = e ? 'Editar despesa' : 'Nova despesa';
  $('#expense-delete').hidden = !e;
  const sel = expForm.elements.paid_by;
  sel.replaceChildren(...state.members.map((m) => el('option', { value: m.user_id }, m.name)));
  expForm.elements.description.value = e?.description ?? '';
  expForm.elements.amount.value = e ? amountToInput(e.amount) : '';
  expForm.elements.in_budget.checked = e?.in_budget ?? false;
  expForm.elements.spent_on.value = e?.spent_on ?? today();
  sel.value = e?.paid_by ?? state.user.id;
  expForm.elements.repeat.checked = false;
  expForm.dataset.split = e?.split ?? 'half';
  const allowPersonal = isDefaultGroup() || !!e?.personal;
  expForm.querySelector('[data-kind=personal]').hidden = !allowPersonal;
  expForm.querySelector('.seg').classList.toggle('four', allowPersonal);
  expForm.querySelector('.seg').classList.toggle('three', !allowPersonal);
  if (!allowPersonal && defaultKind === 'personal') defaultKind = 'split';
  setKind(e ? (e.personal ? 'personal' : e.joint ? 'joint' : 'split') : defaultKind);
  catTouched = !!e?.category_id;
  const sugg = e && !e.category_id ? state.suggest.get(normDesc(e.description)) : null;
  expCat.set(e?.category_id ?? sugg ?? null);
  $('#cat-hint').textContent = sugg ? 'Sugerida a partir de registos anteriores' : '';
  const left = state.uncategorized.length;
  $('#expense-title').textContent = state.queue && e && !e.category_id
    ? `Classificar (faltam ${left})` : (e ? 'Editar despesa' : 'Nova despesa');
  expForm.querySelector('details').open = false;
  $('#expense-sheet').showModal();
  $('#expense-sugg').hidden = true;
  fitAmount();
  if (!e) expForm.elements.amount.focus();
}
$('#fab').addEventListener('click', () => {
  if (state.tab === 'budget') openBudget();
  else if (state.tab === 'wealth') openAsset();
  else openExpense(null, state.filter === 'mine' ? 'personal' : 'split');
});

expForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = expForm.elements;
  const kind = expForm.dataset.kind;
  const amount = parseAmount(f.amount.value);
  if (!(amount > 0)) { $('#expense-error').textContent = 'Valor inválido.'; return; }
  const category_id = expCat.get();
  if (!category_id) { $('#expense-error').textContent = 'Escolhe uma categoria.'; return; }
  const row = {
    description: f.description.value.trim(),
    amount,
    category_id,
    joint: kind === 'joint',
    personal: kind === 'personal',
    in_budget: kind === 'personal' && f.in_budget.checked,
    spent_on: f.spent_on.value,
    paid_by: kind === 'personal' ? state.user.id : f.paid_by.value,
    split: kind === 'split' ? (expForm.dataset.split || 'half') : 'half',
  };
  const btn = expForm.querySelector('[type=submit]');
  btn.disabled = true;
  let error;
  if (state.editingExpense) {
    ({ error } = await sb.from('expenses').update(row).eq('id', state.editingExpense.id));
  } else if (f.repeat.checked && isDefaultGroup()) {
    // cria a fixa e regista já a despesa deste mês ligada a ela (não duplica no lançamento automático)
    const d = new Date(row.spent_on + 'T12:00');
    const { data: rec, error: recErr } = await sb.from('recurring_expenses').insert({
      description: row.description, amount, day_of_month: Math.min(d.getDate(), 28),
      joint: row.joint, personal: row.personal, split: row.split, paid_by: row.paid_by, category_id, active: true,
    }).select().single();
    error = recErr;
    if (!error) {
      const month = isoDate(new Date(d.getFullYear(), d.getMonth(), 1));
      ({ error } = await sb.from('expenses').insert({
        ...row, group_id: state.groupId, recurring_id: rec.id, recurring_month: month,
      }));
    }
  } else {
    const full = { ...row, group_id: state.groupId, id: crypto.randomUUID() };
    if (!navigator.onLine) error = { offline: true };
    else ({ error } = await sb.from('expenses').insert(full));
    if (error && (error.offline || isNetworkError(error))) { queueExpense(full); error = null; }
  }
  btn.disabled = false;
  if (error) {
    console.error(error);
    $('#expense-error').textContent = `Não foi possível guardar. ${error.message ?? ''}`;
    return;
  }
  state.suggest.set(normDesc(row.description), category_id);
  state.usage.set(category_id, (state.usage.get(category_id) ?? 0) + 1);
  const edited = state.editingExpense;
  $('#expense-sheet').close();
  if (state.queue && edited) {
    state.uncategorized = state.uncategorized.filter((x) => x.id !== edited.id);
    renderUncategorized();
    if (state.uncategorized.length) { openExpense(state.uncategorized[0]); return; }
  }
  state.queue = false;
  toast(edited ? 'Despesa atualizada' : lastQueued ? 'Sem ligação · fica no telemóvel e é enviada quando voltar' : 'Despesa guardada');
  lastQueued = false;
  refresh();
});
$('#expense-sheet').addEventListener('close', () => {
  if (!$('#expense-sheet').open) setTimeout(() => { if (!$('#expense-sheet').open) state.queue = false; }, 0);
});

$('#expense-delete').addEventListener('click', async () => {
  const e = state.editingExpense;
  if (!e) return;
  $('#expense-sheet').close();
  await deleteExpense(e);
});

// ---------- acerto ----------
$('#settle-btn').addEventListener('click', () => {
  const mine = Number(state.balances.find((b) => b.user_id === state.user.id)?.balance ?? 0);
  const debtor = mine > 0 ? other() : me();
  const creditor = mine > 0 ? me() : other();
  $('#settle-desc').textContent = `${debtor.name} paga a ${creditor.name}.`;
  const form = $('#settle-form');
  form.dataset.from = debtor.user_id;
  form.dataset.to = creditor.user_id;
  form.elements.amount.value = amountToInput(Math.abs(mine));
  $('#settle-error').textContent = '';
  $('#settle-sheet').showModal();
});

$('#settle-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  const amount = parseAmount(form.elements.amount.value);
  if (!(amount > 0)) { $('#settle-error').textContent = 'Valor inválido.'; return; }
  const { error } = await sb.from('settlements').insert({
    from_user: form.dataset.from, to_user: form.dataset.to, amount, group_id: state.groupId,
  });
  if (error) { $('#settle-error').textContent = 'Não foi possível registar.'; return; }
  $('#settle-sheet').close();
  toast('Acerto registado');
  refresh();
});

async function deleteSettlement(s) {
  await deleteWithUndo('settlements', s, `Apagaste o acerto de ${fmt(s.amount)}`, refresh);
}

// ---------- recorrentes ----------
const recForm = $('#recurring-form');
const recCat = categoryPicker($('#recurring-cats'));
function setRecKind(kind) {
  recForm.dataset.kind = kind;
  recForm.querySelectorAll('[data-rkind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rkind === kind)));
  $('#rkind-hint').textContent = KIND_HINT[kind]();
}
recForm.querySelectorAll('[data-rkind]').forEach((b) => b.addEventListener('click', () => setRecKind(b.dataset.rkind)));
function openRecurring(r = null) {
  state.editingRecurring = r;
  recForm.reset();
  $('#recurring-error').textContent = '';
  $('#recurring-title').textContent = r ? 'Editar despesa fixa' : 'Nova despesa fixa';
  $('#recurring-delete').hidden = !r;
  recForm.elements.description.value = r?.description ?? '';
  recForm.elements.amount.value = r ? amountToInput(r.amount) : '';
  recForm.elements.day_of_month.value = r?.day_of_month ?? '';
  setRecKind(r ? (r.personal ? 'personal' : r.joint ? 'joint' : 'split') : 'joint');
  recForm.elements.active.checked = r?.active ?? true;
  recCat.set(r?.category_id ?? null);
  $('#recurring-sheet').showModal();
}

recForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = recForm.elements;
  const amount = parseAmount(f.amount.value);
  const day = parseInt(f.day_of_month.value, 10);
  if (!(amount > 0)) { $('#recurring-error').textContent = 'Valor inválido.'; return; }
  if (!(day >= 1 && day <= 28)) { $('#recurring-error').textContent = 'Dia entre 1 e 28.'; return; }
  if (!recCat.get()) { $('#recurring-error').textContent = 'Escolhe uma categoria.'; return; }
  const row = {
    description: f.description.value.trim(), amount, day_of_month: day, category_id: recCat.get(),
    joint: recForm.dataset.kind === 'joint', personal: recForm.dataset.kind === 'personal',
    active: f.active.checked,
  };
  const { error } = state.editingRecurring
    ? await sb.from('recurring_expenses').update(row).eq('id', state.editingRecurring.id)
    : await sb.from('recurring_expenses').insert({ ...row, paid_by: state.user.id });
  if (error) { $('#recurring-error').textContent = 'Não foi possível guardar.'; return; }
  $('#recurring-sheet').close();
  await sb.rpc('post_recurring_expenses');
  refresh();
});

$('#recurring-delete').addEventListener('click', async () => {
  const r = state.editingRecurring;
  if (!r) return;
  const ok = await deleteRecurring(r, (msg) => { $('#recurring-error').textContent = msg; });
  if (ok) $('#recurring-sheet').close();
});
/** Apaga uma fixa (as já lançadas ficam) com "Desfazer", que a repõe e volta a ligar os lançamentos. */
async function deleteRecurring(r, onError = (msg) => toast(msg)) {
  const copy = { ...r };
  // os lançamentos já feitos ficam; guardamos quais eram para o Desfazer os voltar a ligar
  const { data: posted } = await sb.from('expenses').select('id').eq('recurring_id', r.id);
  const { error } = await sb.from('recurring_expenses').delete().eq('id', r.id);
  if (error) { onError(`Não foi possível apagar. ${error.message}`); return false; }
  await refresh();
  toast(`Apagaste a fixa «${r.description}» · as já lançadas ficam`, async () => {
    const { error: e2 } = await sb.from('recurring_expenses').insert(copy);
    if (e2) { alert(`Não foi possível repor: ${e2.message}`); return; }
    const ids = (posted ?? []).map((x) => x.id);
    if (ids.length) await sb.from('expenses').update({ recurring_id: copy.id }).in('id', ids);
    await refresh();
  });
  return true;
}

// ---------- orçamento ----------
/** Fração do período já decorrida (marca de ritmo), ou null se não se aplica. */
function paceFraction() {
  if (!isDefaultGroup()) return null; // grupos: orçamento para o período todo
  const now = new Date();
  const m = state.month;
  if (m.getFullYear() === now.getFullYear() && m.getMonth() === now.getMonth()) {
    const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    return now.getDate() / days;
  }
  return m < now ? 1 : 0;
}

function renderBudget() {
  const counted = state.expenses.filter((e) => !e.personal || e.in_budget);
  const spentBy = new Map();
  const fixedBy = new Map(); // despesas fixas: pagas de uma vez, não contam para o ritmo
  for (const e of counted) {
    const k = e.category_id ?? null;
    spentBy.set(k, (spentBy.get(k) ?? 0) + Number(e.amount));
    if (e.recurring_id) fixedBy.set(k, (fixedBy.get(k) ?? 0) + Number(e.amount));
  }
  const pace = paceFraction();
  const isCurrent = pace != null && pace > 0 && pace < 1;
  const monthly = isDefaultGroup();

  const rows = state.budgets
    .map((b) => ({ b, name: catName(b.category_id) ?? '?', spent: spentBy.get(b.category_id) ?? 0,
      fixed: fixedBy.get(b.category_id) ?? 0, limit: Number(b.amount) }))
    .map((r) => ({ ...r, ratio: r.spent / r.limit, expected: expectedRatio(r.fixed, r.limit, pace) }))
    .sort((x, y) => y.ratio - x.ratio);
  const totalLimit = rows.reduce((s, r) => s + r.limit, 0);
  const totalSpentBudgeted = rows.reduce((s, r) => s + r.spent, 0);
  const totalFixed = rows.reduce((s, r) => s + Math.min(r.fixed, r.limit), 0);
  const totalAll = counted.reduce((s, e) => s + Number(e.amount), 0);

  // Cartão do topo: gasto total, comparação e orçamento total
  const head = $('#budget-head');
  let cmp = null;
  if (state.prevTotal != null) {
    const prevName = new Intl.DateTimeFormat('pt-PT', { month: 'long' })
      .format(new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1));
    const base = isCurrent ? state.prevSameDay : state.prevTotal;
    const label = isCurrent ? `ao mesmo dia de ${prevName}` : `a ${prevName}`;
    if (!base) cmp = `Sem gastos registados até ao mesmo dia de ${prevName}.`;
    else {
      const d = (totalAll - base) / base;
      cmp = `${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d * 100))}% face ${label} (${fmt(base)})`;
    }
  }
  const topLines = [
    el('p', { class: 'b-label' }, monthly ? 'Gasto da casa no mês' : 'Gasto total do grupo'),
    el('p', { class: 'b-total' }, fmt(totalAll)),
    cmp ? el('p', { class: 'b-cmp' }, cmp) : null,
  ];
  if (rows.length) {
    const r = totalSpentBudgeted / totalLimit;
    fill(head, ...topLines,
      el('p', { class: 'b-label b-gap' }, 'Orçamento', el('span', { class: 'b-of' }, ` ${fmt(totalSpentBudgeted)} de ${fmt(totalLimit)}`)),
      budgetBar(r, expectedRatio(totalFixed, totalLimit, pace), statusOf(r, expectedRatio(totalFixed, totalLimit, pace), isCurrent)),
      el('p', { class: 'b-sub' },
        totalLimit - totalSpentBudgeted >= 0 ? `Restam ${fmt(totalLimit - totalSpentBudgeted)}` : `Acima em ${fmt(totalSpentBudgeted - totalLimit)}`,
        totalAll > totalSpentBudgeted ? ` · ${fmt(totalAll - totalSpentBudgeted)} em categorias sem limite` : ''),
    );
  } else {
    fill(head, ...topLines,
      el('p', { class: 'b-sub' }, isArchived() ? 'Grupo arquivado.'
        : 'Ainda sem limites. Toca em + para definir o primeiro limite de uma categoria.'),
    );
  }
  $('#budget-period').textContent = isArchived() ? 'Grupo arquivado: só consulta.'
    : monthly ? '' : 'Limites para o período todo do grupo.';
  $('#budget-period').hidden = !$('#budget-period').textContent;

  // Categorias com limite
  const list = $('#budget-list');
  list.replaceChildren(...rows.map((r) => {
    const st = statusOf(r.ratio, r.expected, isCurrent);
    let note;
    if (st === 'over') note = `Acima do limite: +${fmt(r.spent - r.limit)}`;
    else if (st === 'warn' && isCurrent) note = `Adiantados: ${Math.round(r.ratio * 100)}% gasto, o ritmo indica ${Math.round(r.expected * 100)}%`;
    else if (st === 'warn') note = `${Math.round(r.ratio * 100)}% do limite · restam ${fmt(r.limit - r.spent)}`;
    else note = isCurrent ? `Dentro do ritmo · restam ${fmt(r.limit - r.spent)}` : `Restam ${fmt(r.limit - r.spent)}`;
    return el('li', isArchived() ? { class: `b-row ${st}` } : { class: `b-row ${st}`, onclick: () => openBudget(r.b) },
      el('div', { class: 'b-top' }, el('span', { class: 'b-name' }, r.name),
        el('span', { class: 'b-amt' }, fmt(r.spent), el('small', {}, ` de ${fmt(r.limit)}`))),
      budgetBar(r.ratio, r.expected, st),
      el('div', { class: 'b-note' }, note));
  }));
  list.hidden = rows.length === 0;

  // Gasto por categoria sem limite (inclui "por classificar")
  const withLimit = new Set(state.budgets.map((b) => b.category_id));
  const free = [...spentBy.entries()].filter(([id]) => !withLimit.has(id))
    .sort((x, y) => y[1] - x[1]);
  $('#budget-free-title').hidden = free.length === 0 || rows.length === 0;
  $('#budget-empty').hidden = rows.length > 0 || free.length > 0;
  $('#budget-free').replaceChildren(...free.map(([id, v]) =>
    el('li', (isArchived() || id == null) ? { class: 'readonly' } : { onclick: () => openBudget(null, id) },
      el('div', { class: 'item-main' },
        el('div', { class: 'item-desc' }, id == null ? 'Por classificar' : catName(id) ?? '?'),
        el('div', { class: 'item-meta' }, id == null ? 'Classifica estas despesas em Movimentos'
          : 'Sem limite')),
      el('div', { class: 'item-amount' }, fmt(v)))));
}

/** Onde deviam estar hoje (0–1): as fixas contam por inteiro, o resto do limite reparte-se pelos dias. */
function expectedRatio(fixed, limit, pace) {
  if (pace == null) return null;
  const f = Math.min(fixed, limit);
  return (f + (limit - f) * pace) / limit;
}

function statusOf(ratio, pace, isCurrent) {
  if (ratio > 1.0001) return 'over';
  if (isCurrent ? ratio > pace + 0.05 : ratio >= 0.8) return 'warn';
  return 'ok';
}

function budgetBar(ratio, pace, st) {
  const bar = el('div', { class: `bar ${st}`, role: 'progressbar', 'aria-valuenow': String(Math.round(ratio * 100)),
    'aria-valuemin': '0', 'aria-valuemax': '100' });
  const fill = el('div', { class: 'bar-fill' });
  fill.style.width = `${Math.min(ratio, 1) * 100}%`;
  bar.append(fill);
  if (pace != null && pace > 0 && pace < 1) {
    const mark = el('div', { class: 'bar-pace', title: 'Onde deviam estar hoje' });
    mark.style.left = `${pace * 100}%`;
    bar.append(mark);
  }
  return bar;
}

const budForm = $('#budget-form');
const budCat = categoryPicker($('#budget-cats'), { onPick: (id) => {
  const existing = state.budgets.find((b) => b.category_id === id);
  if (existing && existing !== state.editingBudget) { openBudget(existing); }
} });
function openBudget(b = null, categoryId = null) {
  state.editingBudget = b;
  budForm.reset();
  $('#budget-error').textContent = '';
  const monthly = isDefaultGroup();
  $('#budget-title').textContent = b ? `Limite: ${catName(b.category_id) ?? ''}` : 'Definir limite';
  $('#budget-amount-label').firstChild.textContent = monthly ? 'Limite mensal (€)' : 'Limite para o grupo (€)';
  $('#budget-cat-field').hidden = !!b;
  $('#budget-delete').hidden = !b;
  budCat.set(b?.category_id ?? categoryId ?? null);
  budForm.elements.amount.value = b ? amountToInput(b.amount) : '';
  if (!$('#budget-sheet').open) $('#budget-sheet').showModal();
  if (b || categoryId) budForm.elements.amount.focus();
}

budForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const amount = parseAmount(budForm.elements.amount.value);
  const category_id = state.editingBudget?.category_id ?? budCat.get();
  if (!category_id) { $('#budget-error').textContent = 'Escolhe uma categoria.'; return; }
  if (!(amount > 0)) { $('#budget-error').textContent = 'Valor inválido.'; return; }
  const { error } = await sb.from('budgets')
    .upsert({ group_id: state.groupId, category_id, amount }, { onConflict: 'group_id,category_id' });
  if (error) { $('#budget-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  $('#budget-sheet').close();
  refresh();
});

$('#budget-delete').addEventListener('click', async () => {
  const b = state.editingBudget;
  if (!b || !confirm(`Remover o limite de ${catName(b.category_id)}?`)) return;
  await sb.from('budgets').delete().eq('id', b.id);
  $('#budget-sheet').close();
  refresh();
});

// ---------- compras ----------
const currentList = () => state.lists.find((l) => l.id === state.listId);
const itemKey = (s) => String(s ?? '').trim().toLowerCase();
const qtyFmt = (q) => q == null ? '' : `× ${Number(q) % 1 === 0 ? Number(q) : String(Number(q)).replace('.', ',')}`;

async function loadShopping() {
  const [l, i, f] = await Promise.all([
    sb.from('shopping_lists').select('*').order('sort').order('name'),
    sb.from('shopping_items').select('*').is('cleared_at', null).order('created_at'),
    sb.from('shopping_frequent').select('*'),
  ]);
  state.lists = l.data ?? [];
  state.items = i.data ?? [];
  state.frequent = f.data ?? [];
  if (!state.lists.some((x) => x.id === state.listId)) state.listId = state.lists[0]?.id ?? null;
}

function setModule(m) {
  if (m !== state.module) window.scrollTo(0, 0); // cada módulo abre no topo
  state.module = m; lsSet('module', m);
  closePickers();
  render();
}
document.querySelectorAll('[data-module]').forEach((b) => b.addEventListener('click', () => setModule(b.dataset.module)));

function selectList(id) {
  state.listId = id; lsSet('listId', id);
  state.module = 'shopping'; lsSet('module', 'shopping');
  closePickers();
  render();
}

/** "6 Leite", "Leite x6", "Leite ×1,5" → {name, quantity} */
export function parseItem(text) {
  const t = String(text ?? '').trim().replace(/\s+/g, ' ');
  let m = t.match(/^(\d+(?:[.,]\d+)?)\s*[x×]?\s+(.+)$/i);
  if (m) return { name: m[2].trim(), quantity: Number(m[1].replace(',', '.')) };
  m = t.match(/^(.+?)\s*[x×]\s*(\d+(?:[.,]\d+)?)$/i);
  if (m) return { name: m[1].trim(), quantity: Number(m[2].replace(',', '.')) };
  return { name: t, quantity: null };
}

function listItems() {
  const items = state.items.filter((i) => i.list_id === state.listId);
  return {
    pending: items.filter((i) => !i.checked),
    cart: items.filter((i) => i.checked).sort((x, y) => (y.checked_at ?? '').localeCompare(x.checked_at ?? '')),
  };
}

function shopRow(i) {
  const check = el('button', { class: `check${i.checked ? ' on' : ''}`, type: 'button',
    'aria-label': i.checked ? `Tirar ${i.name} do carrinho` : `Meter ${i.name} no carrinho`,
    onclick: (ev) => { ev.stopPropagation(); toggleItem(i); } });
  return swipeToDelete(el('li', { class: `shop-row${i.checked ? ' done' : ''}`, onclick: () => openItem(i) },
    check,
    el('div', { class: 'item-main' },
      el('div', { class: 'item-desc' }, i.name, i.quantity != null ? el('span', { class: 'qty' }, ` ${qtyFmt(i.quantity)}`) : null),
      i.note ? el('div', { class: 'item-meta' }, i.note) : null)),
    () => deleteWithUndo('shopping_items', i, `Apagaste «${i.name}»`, async () => { await loadShopping(); render(); }));
}

function renderShopping() {
  const { pending, cart } = listItems();
  fill($('#shop-pending'), ...pending.map(shopRow));
  $('#shop-empty').hidden = pending.length > 0;
  fill($('#shop-cart'), ...cart.map(shopRow));
  $('#shop-cart-block').hidden = cart.length === 0;
  $('#shop-cart-title').textContent = `No carrinho · ${cart.length}`;
  renderHabituais();
  renderSuggest();
  const done = pending.length === 0 && cart.length > 0 && !state.finishDismissed.has(state.listId);
  $('#shop-finish').hidden = !done;
}

function frequentForList() {
  const active = new Set(state.items.filter((i) => i.list_id === state.listId && !i.checked).map((i) => itemKey(i.name)));
  return state.frequent.filter((f) => f.list_id === state.listId && !active.has(f.key))
    .sort((x, y) => y.uses - x.uses || String(y.last_used).localeCompare(String(x.last_used)));
}

function renderHabituais() {
  const box = $('#shop-habituais');
  const show = !$('#shop-input').value.trim();
  const top = show ? frequentForList().slice(0, 10) : [];
  box.hidden = top.length === 0;
  fill(box, top.length ? el('span', { class: 'hab-label' }, 'Habituais') : null,
    ...top.map((f) => el('button', { type: 'button', class: 'chip', onclick: () => addItem(f.name) }, `+ ${f.name}`)));
}

function renderSuggest() {
  const raw = $('#shop-input').value;
  const { name } = parseItem(raw);
  const q = itemKey(name);
  const list = $('#shop-suggest');
  if (!q) { list.hidden = true; list.replaceChildren(); return; }
  const matches = frequentForList()
    .filter((f) => f.key !== q && (f.key.startsWith(q) || f.key.includes(` ${q}`)))
    .slice(0, 5);
  list.hidden = matches.length === 0;
  fill(list, ...matches.map((f) => el('li', {}, el('button', { type: 'button', onclick: () => {
    const { quantity } = parseItem(raw);
    addItem(quantity != null ? `${quantity} ${f.name}` : f.name);
  } }, f.name, el('small', {}, f.uses > 1 ? ` · ${f.uses}×` : '')))));
}

$('#shop-input').addEventListener('input', () => { renderSuggest(); renderHabituais(); });
$('#shop-add').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const v = $('#shop-input').value;
  if (v.trim()) addItem(v);
});

async function addItem(text) {
  const { name, quantity } = parseItem(text);
  if (!name || !state.listId) return;
  $('#shop-input').value = '';
  state.finishDismissed.delete(state.listId);
  const existing = state.items.find((i) => i.list_id === state.listId && itemKey(i.name) === itemKey(name));
  if (existing) {
    // já está na lista: se estava no carrinho volta para "por comprar"; atualiza a quantidade se foi indicada
    const patch = { checked: false, checked_at: null, checked_by: null };
    if (quantity != null) patch.quantity = quantity;
    Object.assign(existing, patch);
    renderShopping();
    await sb.from('shopping_items').update(patch).eq('id', existing.id);
  } else {
    const temp = { id: `tmp-${Date.now()}`, list_id: state.listId, name, quantity, note: null, checked: false, created_at: new Date().toISOString() };
    state.items.push(temp);
    renderShopping();
    const { data, error } = await sb.from('shopping_items').insert({ list_id: state.listId, name, quantity }).select().single();
    if (error) { alert(`Não foi possível adicionar: ${error.message}`); }
    else Object.assign(temp, data);
  }
  await loadShopping(); render();
  $('#shop-input').focus();
}

async function toggleItem(i) {
  const checked = !i.checked;
  const patch = { checked, checked_at: checked ? new Date().toISOString() : null, checked_by: checked ? state.user.id : null };
  Object.assign(i, patch);
  renderShopping(); renderDrawer();
  const { error } = await sb.from('shopping_items').update(patch).eq('id', i.id);
  if (error) { await loadShopping(); render(); }
}

$('#shop-clear').addEventListener('click', async () => {
  const { cart } = listItems();
  if (!cart.length) return;
  const ids = cart.map((i) => i.id);
  state.items = state.items.filter((i) => !ids.includes(i.id));
  render();
  await sb.from('shopping_items').update({ cleared_at: new Date().toISOString() }).in('id', ids);
  await loadShopping(); render();
});

$('#shop-finish-close').addEventListener('click', () => { state.finishDismissed.add(state.listId); renderShopping(); });
$('#shop-expense').addEventListener('click', async () => {
  const l = currentList();
  state.finishDismissed.add(state.listId);
  state.module = 'finance'; lsSet('module', 'finance');
  const casa = state.groups.find((g) => g.is_default);
  if (casa && state.groupId !== casa.id) { state.groupId = casa.id; lsSet('groupId', casa.id); }
  const now = new Date(); state.month = new Date(now.getFullYear(), now.getMonth(), 1);
  state.tab = 'expenses';
  await refresh();
  openExpense(null, 'split');
  expForm.elements.description.value = l?.name ?? '';
  if (l?.category_id) { expCat.set(l.category_id); catTouched = true; $('#cat-hint').textContent = `Categoria da lista ${l.name}`; }
  expForm.elements.amount.focus();
});

// detalhe do artigo
const itemForm = $('#item-form');
function openItem(i) {
  if (String(i.id).startsWith('tmp-')) return;
  state.editingItem = i;
  itemForm.reset();
  $('#item-error').textContent = '';
  itemForm.elements.name.value = i.name;
  itemForm.elements.quantity.value = i.quantity != null ? String(Number(i.quantity)).replace('.', ',') : '';
  itemForm.elements.note.value = i.note ?? '';
  $('#item-sheet').showModal();
}
itemForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = itemForm.elements;
  const qRaw = f.quantity.value.trim();
  const quantity = qRaw ? Number(qRaw.replace(',', '.')) : null;
  if (qRaw && !(quantity > 0)) { $('#item-error').textContent = 'Quantidade inválida.'; return; }
  const patch = { name: f.name.value.trim(), quantity, note: f.note.value.trim() || null };
  if (!patch.name) { $('#item-error').textContent = 'Escreve o nome.'; return; }
  const { error } = await sb.from('shopping_items').update(patch).eq('id', state.editingItem.id);
  if (error) { $('#item-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  $('#item-sheet').close();
  await loadShopping(); render();
});
$('#item-delete').addEventListener('click', async () => {
  const i = state.editingItem;
  if (!i) return;
  $('#item-sheet').close();
  await deleteWithUndo('shopping_items', i, `Apagaste «${i.name}»`, async () => { await loadShopping(); render(); });
});

// listas
const listForm = $('#list-form');
const listCat = categoryPicker($('#list-cats'));
function openList(l = null) {
  state.editingList = l;
  listForm.reset();
  $('#list-error').textContent = '';
  $('#list-title').textContent = l ? 'Editar lista' : 'Nova lista';
  $('#list-delete').hidden = !l;
  listForm.elements.name.value = l?.name ?? '';
  listCat.set(l?.category_id ?? null);
  closePickers();
  $('#list-sheet').showModal();
}
$('#new-list').addEventListener('click', () => openList());
$('#topbar-action').addEventListener('click', () => openList(currentList()));
listForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = listForm.elements.name.value.trim();
  if (!name) { $('#list-error').textContent = 'Escreve o nome.'; return; }
  const row = { name, category_id: listCat.get() };
  const res = state.editingList
    ? await sb.from('shopping_lists').update(row).eq('id', state.editingList.id).select().single()
    : await sb.from('shopping_lists').insert({ ...row, sort: 100 + state.lists.length }).select().single();
  if (res.error) { $('#list-error').textContent = /duplicate|unique/i.test(res.error.message) ? 'Já existe uma lista com esse nome.' : `Não foi possível guardar. ${res.error.message}`; return; }
  $('#list-sheet').close();
  state.listId = res.data.id; lsSet('listId', res.data.id);
  state.module = 'shopping'; lsSet('module', 'shopping');
  await loadShopping(); render();
});
$('#list-delete').addEventListener('click', async () => {
  const l = state.editingList;
  if (!l) return;
  const n = state.items.filter((i) => i.list_id === l.id).length;
  if (!confirm(`Apagar a lista "${l.name}"${n ? ` e os seus ${n} artigos` : ''}? Não dá para desfazer.`)) return;
  await sb.from('shopping_lists').delete().eq('id', l.id);
  $('#list-sheet').close();
  state.listId = null;
  await loadShopping(); render();
});

// ---------- património ----------
const KINDS = { checking: 'Conta à ordem', savings: 'Depósito / poupança', ppr: 'PPR', certificates: 'Certificados', etf: 'ETFs e ações', other: 'Outro' };
const VIS = { shared: 'Partilhada', total: 'Só o total', private: 'Privada' };
const VIS_HINT = {
  shared: (o) => `${o} vê esta conta e o seu valor.`,
  total: (o) => `${o} não vê esta conta, só a soma no total da família.`,
  private: (o) => `Só tu vês. Não entra no total da família que ${o} vê.`,
};
const monthStart = (d = new Date()) => isoDate(new Date(d.getFullYear(), d.getMonth(), 1));
const monthShort = (iso) => new Intl.DateTimeFormat('pt-PT', { month: 'short' }).format(new Date(iso + 'T12:00')).replace('.', '');
const monthLong = (iso) => new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(new Date(iso + 'T12:00'));
const fmt0 = (n) => privacy ? MASK : new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: 'always' }).format(Number(n) || 0);
const canEditAsset = (x) => x.owner == null || x.owner === state.user?.id;

async function loadWealth() {
  const since = isoDate(new Date(new Date().getFullYear(), new Date().getMonth() - 13, 1));
  const [as, sn, se, go, al, pr] = await Promise.all([
    sb.from('assets').select('*').eq('archived', false).order('sort').order('created_at'),
    sb.from('asset_snapshots').select('*').gte('month', since),
    sb.rpc('wealth_series', { months: 12 }),
    sb.from('goals').select('*').eq('archived', false).order('created_at'),
    sb.from('goal_allocations').select('*'),
    sb.rpc('goal_progress'),
  ]);
  state.assets = as.data ?? []; state.snaps = sn.data ?? []; state.series = se.data ?? [];
  state.goals = go.data ?? []; state.allocs = al.data ?? []; state.progress = pr.data ?? [];
}
function lastSnap(assetId, upTo = monthStart()) {
  return state.snaps.filter((s) => s.asset_id === assetId && s.month <= upTo).sort((x, y) => y.month.localeCompare(x.month))[0];
}
function assetsMissingThisMonth() {
  const m = monthStart();
  return state.assets.filter((x) => canEditAsset(x) && !state.snaps.some((s) => s.asset_id === x.id && s.month === m));
}

/** Gráfico de linha do total (SVG simples, só números). */
function lineChartSvg(points) {
  const W = 320, H = 90, P = 8;
  const vals = points.map((p) => Number(p.total));
  const max = Math.max(...vals), min = Math.min(...vals);
  const span = max - min || 1;
  const x = (i) => P + (i * (W - 2 * P)) / Math.max(points.length - 1, 1);
  const y = (v) => H - 18 - ((v - min) / span) * (H - 30);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(Number(p.total)).toFixed(1)}`).join(' ');
  const last = points.length - 1;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Evolução do património">
    <path d="${path}" fill="none" stroke="var(--pos)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(last)}" cy="${y(vals[last])}" r="3.5" fill="var(--pos)"/>
    <text x="${x(0)}" y="${H - 3}" font-size="11" fill="var(--muted)">${monthShort(points[0].month)}</text>
    <text x="${x(last)}" y="${H - 3}" font-size="11" fill="var(--muted)" text-anchor="end">${monthShort(points[last].month)}</text>
  </svg>`;
}

/** Barras mensais da variação: reforço + valorização (a valorização negativa fica abaixo do zero). */
function changeBarsSvg(rows) {
  const W = 320, H = 110, P = 8, base = 70;
  const ups = rows.map((r) => Math.max(r.contribution, 0) + Math.max(r.valuation, 0));
  const downs = rows.map((r) => Math.min(r.valuation, 0) + Math.min(r.contribution, 0));
  const scaleUp = Math.max(...ups, 1), scaleDown = Math.max(...downs.map((d) => -d), 1);
  const maxAbs = Math.max(scaleUp, scaleDown);
  const hUp = 58, hDown = 22;
  const bw = Math.min(18, (W - 2 * P) / rows.length - 6);
  let out = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Variação mensal: reforço e valorização">`;
  out += `<line x1="${P}" x2="${W - P}" y1="${base}" y2="${base}" stroke="var(--line)"/>`;
  rows.forEach((r, i) => {
    const cx = P + (i + 0.5) * ((W - 2 * P) / rows.length);
    let top = base;
    const c = Math.max(r.contribution, 0) / maxAbs * hUp;
    if (c > 0) { top -= c; out += `<rect x="${cx - bw / 2}" y="${top}" width="${bw}" height="${c}" fill="var(--accent)" rx="2"/>`; }
    const v = Math.max(r.valuation, 0) / maxAbs * hUp;
    if (v > 0) { top -= v; out += `<rect x="${cx - bw / 2}" y="${top}" width="${bw}" height="${v}" fill="var(--warn)" rx="2"/>`; }
    const n = -Math.min(r.valuation, 0) / maxAbs * hDown;
    if (n > 0) out += `<rect x="${cx - bw / 2}" y="${base}" width="${bw}" height="${n}" fill="var(--neg)" rx="2"/>`;
    out += `<text x="${cx}" y="${H - 3}" font-size="10" fill="var(--muted)" text-anchor="middle">${monthShort(r.month)}</text>`;
  });
  return out + '</svg>';
}

function goalRow(g, { compact = false } = {}) {
  const p = state.progress.find((x) => x.goal_id === g.id);
  const cur = Number(p?.current ?? 0);
  const target = Number(g.target);
  const ratio = cur / target;
  const remaining = Math.max(target - cur, 0);
  const notes = [];
  let warn = false;
  if (remaining <= 0) notes.push('Objetivo atingido.');
  else {
    notes.push(`Faltam ${fmt0(remaining)}`);
    const pace = p?.three_months_ago != null ? (cur - Number(p.three_months_ago)) / 3 : null;
    if (g.target_date) {
      const now = new Date(); const td = new Date(g.target_date + 'T12:00');
      const monthsLeft = Math.max((td.getFullYear() - now.getFullYear()) * 12 + td.getMonth() - now.getMonth(), 1);
      const need = remaining / monthsLeft;
      notes.push(`até ${monthLong(g.target_date)} · ${fmt0(need)}/mês`);
      if (pace != null) {
        if (pace >= need) notes.push(`Ao ritmo atual (${fmt0(pace)}/mês) chegam a tempo.`);
        else {
          warn = true;
          if (pace > 0) {
            const eta = new Date(now.getFullYear(), now.getMonth() + Math.ceil(remaining / pace), 1);
            notes.push(`Ao ritmo atual (${fmt0(pace)}/mês) chegam em ${monthLong(isoDate(eta))}.`);
          } else notes.push('Nos últimos 3 meses não houve subida.');
        }
      }
    } else if (pace != null && pace > 0) {
      const eta = new Date(new Date().getFullYear(), new Date().getMonth() + Math.ceil(remaining / pace), 1);
      notes.push(`ao ritmo atual (${fmt0(pace)}/mês), em ${monthLong(isoDate(eta))}`);
    }
  }
  const st = remaining <= 0 ? 'ok' : warn ? 'warn' : 'ok';
  const attrs = compact
    ? { onclick: async () => { state.module = 'finance'; lsSet('module', 'finance'); state.tab = 'wealth'; await refresh(); } }
    : { onclick: () => openGoal(g) };
  return el(compact ? 'li' : 'div', { class: compact ? '' : 'goal-card', ...attrs },
    el('div', { class: 'item-main' },
      el('div', { class: 'b-top' }, el('span', { class: 'b-name' }, g.name),
        el('span', { class: 'b-amt' }, fmt0(cur), el('small', {}, ` de ${fmt0(target)} · ${Math.round(ratio * 100)}%`))),
      budgetBar(Math.min(ratio, 1), null, st),
      el('div', { class: `b-note ${warn ? 'warn-text' : ''}` }, notes.join(' · ').replace(' · Ao', '. Ao').replace(' · Nos', '. Nos'))));
}

function renderWealth() {
  if ($('#tab-wealth').hidden) return;
  const o = other()?.name ?? 'o outro';
  const series = state.series.map((r) => ({ month: r.month, total: Number(r.total), contribution: Number(r.contribution) }));
  const firstIdx = series.findIndex((r) => r.total !== 0);
  const shown = firstIdx >= 0 ? series.slice(firstIdx) : [];
  const head = $('#wealth-head');
  const missing = assetsMissingThisMonth();
  if (!state.assets.length) {
    fill(head, el('p', { class: 'b-label' }, 'Património da família'),
      el('p', { class: 'b-sub' }, 'Começa por adicionar as vossas contas e investimentos com o +. Depois, uma vez por mês, atualizam os saldos.'));
  } else {
    const last = shown[shown.length - 1];
    const prev = shown[shown.length - 2];
    const change = last && prev ? last.total - prev.total : null;
    const contrib = last?.contribution ?? 0;
    const valuation = change != null ? change - contrib : null;
    const priv = Number(state.series[state.series.length - 1]?.private_total ?? 0);
    const rows = shown.map((r, i) => i === 0 ? null : { month: r.month, contribution: r.contribution, valuation: r.total - shown[i - 1].total - r.contribution }).filter(Boolean);
    const lineBox = el('div', { class: 'chart' }); if (shown.length > 1) lineBox.innerHTML = lineChartSvg(shown);
    const barBox = el('div', { class: 'chart' }); if (rows.length) barBox.innerHTML = changeBarsSvg(rows.slice(-8));
    fill(head,
      el('p', { class: 'b-label' }, 'Património da família'),
      el('p', { class: 'b-total' }, fmt0(last?.total ?? 0)),
      change != null ? el('p', { class: `b-cmp ${change >= 0 ? 'pos-text' : 'neg-text'}` },
        `${change >= 0 ? '+' : '−'}${fmt0(Math.abs(change))} face a ${monthShort(prev.month)}`,
        el('span', { class: 'muted-inline' }, ` · reforço ${fmt0(contrib)} · valorização ${valuation >= 0 ? '+' : '−'}${fmt0(Math.abs(valuation))}`)) : null,
      priv > 0 ? el('p', { class: 'b-sub' }, `+ as tuas contas privadas: ${fmt0(priv)} (só tu vês)`) : null,
      shown.length > 1 ? lineBox : null,
      rows.length ? el('div', { class: 'legend' }, el('span', { class: 'lg acc' }, 'Reforço'), el('span', { class: 'lg warn' }, 'Valorização'), el('span', { class: 'lg neg' }, 'Desvalorização')) : null,
      rows.length ? barBox : null,
      missing.length ? el('button', { class: 'banner', type: 'button', onclick: () => openBalances() },
        el('span', {}, missing.length === 1 ? `1 saldo por atualizar em ${monthShort(monthStart())}` : `${missing.length} saldos por atualizar em ${monthShort(monthStart())}`),
        el('span', { class: 'btn ghost small' }, 'Atualizar')) : null);
  }

  // objetivos
  fill($('#goal-list'), ...(state.goals.length ? state.goals.map((g) => goalRow(g))
    : [el('p', { class: 'group-empty card-empty' }, 'Ainda sem objetivos. Cria o primeiro, por exemplo "Casa nova".')]));

  // portefólio por tipo (contas que vês em detalhe) + o que só se vê no total
  const m = monthStart();
  const pm = isoDate(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
  const byKind = new Map();
  let visibleShared = 0;
  for (const x of state.assets) {
    if (x.visibility === 'private' && x.owner !== state.user.id) continue;
    const now = Number(lastSnap(x.id, m)?.value ?? 0);
    const before = Number(lastSnap(x.id, pm)?.value ?? 0);
    const k = byKind.get(x.kind) ?? { now: 0, before: 0 };
    k.now += now; k.before += before; byKind.set(x.kind, k);
    if (x.visibility !== 'private') visibleShared += now;
  }
  const hidden = Math.max(Number(state.series[state.series.length - 1]?.total ?? 0) - visibleShared, 0);
  const kindRows = [...byKind.entries()].filter(([, v]) => v.now || v.before).sort((x, y) => y[1].now - x[1].now)
    .map(([k, v]) => {
      const d = v.now - v.before;
      return el('li', { class: 'readonly' }, el('div', { class: 'item-main' }, el('div', { class: 'item-desc' }, KINDS[k]),
        el('div', { class: `item-meta ${d > 0 ? 'pos-text' : d < 0 ? 'neg-text' : ''}` }, d ? `${d > 0 ? '+' : '−'}${fmt0(Math.abs(d))} este mês` : 'sem variação')),
        el('div', { class: 'item-amount' }, fmt0(v.now)));
    });
  if (hidden > 0.5) kindRows.push(el('li', { class: 'readonly' }, el('div', { class: 'item-main' },
    el('div', { class: 'item-desc' }, `Contas de ${o}`), el('div', { class: 'item-meta' }, 'Só o total é partilhado')), el('div', { class: 'item-amount' }, fmt0(hidden))));
  $('#kinds-block').hidden = kindRows.length === 0;
  fill($('#wealth-kinds'), ...kindRows);

  // contas
  fill($('#asset-list'), ...(state.assets.length ? state.assets.map((x) => {
    const s = lastSnap(x.id);
    const who = x.owner == null ? 'Família' : x.owner === state.user.id ? 'Tu' : nameOf(x.owner);
    const stale = s && s.month !== m ? ` · valor de ${monthShort(s.month)}` : '';
    return el('li', canEditAsset(x) ? { onclick: () => openAsset(x) } : { class: 'readonly' },
      el('div', { class: 'item-main' }, el('div', { class: 'item-desc' }, x.name),
        el('div', { class: 'item-meta' }, `${KINDS[x.kind]} · ${who}${x.owner ? ` · ${VIS[x.visibility]}` : ''}${stale}`)),
      el('div', { class: 'item-amount' }, s ? fmt0(s.value) : '—'));
  }) : [el('li', { class: 'readonly' }, el('div', { class: 'item-main' }, el('div', { class: 'item-desc' }, 'Ainda sem contas'),
    el('div', { class: 'item-meta' }, 'Toca em + para adicionar a primeira.')))]));
}

// folha: conta / investimento
const assetForm = $('#asset-form');
const assetState = { kind: 'checking', owner: 'me', vis: 'shared' };
function drawAssetChoices() {
  const o = other()?.name ?? 'o outro';
  fill($('#asset-kind'), ...Object.entries(KINDS).map(([k, label]) => el('button', { type: 'button', class: 'chip',
    'aria-pressed': String(assetState.kind === k), onclick: () => { assetState.kind = k; drawAssetChoices(); } }, label)));
  fill($('#asset-owner'), ...[['me', 'Minha'], ['family', 'Da família (conjunta)']].map(([v, label]) => el('button', { type: 'button',
    'aria-pressed': String(assetState.owner === v), onclick: () => { assetState.owner = v; if (v === 'family') assetState.vis = 'shared'; drawAssetChoices(); } }, label)));
  $('#asset-vis-field').hidden = assetState.owner === 'family';
  fill($('#asset-vis'), ...Object.entries(VIS).map(([v, label]) => el('button', { type: 'button',
    'aria-pressed': String(assetState.vis === v), onclick: () => { assetState.vis = v; drawAssetChoices(); } }, label)));
  $('#asset-vis-hint').textContent = VIS_HINT[assetState.vis](o);
}
function openAsset(x = null) {
  state.editingAsset = x;
  assetForm.reset();
  $('#asset-error').textContent = '';
  $('#asset-title').textContent = x ? 'Editar conta' : 'Nova conta ou investimento';
  $('#asset-delete').hidden = !x;
  assetForm.elements.name.value = x?.name ?? '';
  assetState.kind = x?.kind ?? 'checking';
  assetState.owner = x ? (x.owner == null ? 'family' : 'me') : 'me';
  assetState.vis = x?.visibility ?? 'shared';
  drawAssetChoices();
  $('#asset-sheet').showModal();
}
$('#asset-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = assetForm.elements.name.value.trim();
  if (!name) { $('#asset-error').textContent = 'Escreve o nome.'; return; }
  const row = { name, kind: assetState.kind, owner: assetState.owner === 'family' ? null : state.user.id,
    visibility: assetState.owner === 'family' ? 'shared' : assetState.vis };
  const { error } = state.editingAsset
    ? await sb.from('assets').update(row).eq('id', state.editingAsset.id)
    : await sb.from('assets').insert({ ...row, sort: 100 + state.assets.length });
  if (error) { $('#asset-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  $('#asset-sheet').close();
  await loadWealth(); render();
  if (!state.editingAsset) openBalances();
});
$('#asset-delete').addEventListener('click', async () => {
  const x = state.editingAsset;
  if (!x || !confirm(`Apagar "${x.name}" e todo o seu histórico de saldos? Não dá para desfazer.`)) return;
  await sb.from('assets').delete().eq('id', x.id);
  $('#asset-sheet').close();
  await loadWealth(); render();
});

// folha: saldos do mês
let balMonth = monthStart();
function openBalances(month = monthStart()) {
  balMonth = month;
  $('#balances-error').textContent = '';
  const m0 = monthStart(); const m1 = isoDate(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
  fill($('#balances-month'), ...[[m0, cap(monthLong(m0))], [m1, cap(monthLong(m1))]].map(([v, label]) => el('button', { type: 'button', class: 'chip',
    'aria-pressed': String(balMonth === v), onclick: () => openBalances(v) }, label)));
  $('#balances-title').textContent = 'Saldos do mês';
  const editable = state.assets.filter(canEditAsset);
  fill($('#balances-list'), ...(editable.length ? editable.map((x) => {
    const own = state.snaps.find((s) => s.asset_id === x.id && s.month === balMonth);
    const prev = own ?? lastSnap(x.id, balMonth);
    const val = el('input', { name: `v-${x.id}`, inputmode: 'decimal', placeholder: 'Valor', autocomplete: 'off' });
    val.value = prev ? amountToInput(prev.value) : '';
    const con = el('input', { name: `c-${x.id}`, inputmode: 'decimal', placeholder: 'Reforço', autocomplete: 'off' });
    con.value = own?.contribution != null ? amountToInput(own.contribution) : '';
    return el('div', { class: 'bal-row' },
      el('div', { class: 'bal-name' }, x.name, el('small', {}, `${KINDS[x.kind]}${own ? '' : prev ? ` · último: ${monthShort(prev.month)}` : ' · sem registo'}`)),
      el('div', { class: 'bal-inputs' }, val, con));
  }) : [el('p', { class: 'group-empty' }, 'Ainda não tens contas. Adiciona uma com o + no Património.')]));
  if (!$('#balances-sheet').open) $('#balances-sheet').showModal();
}
$('#update-balances').addEventListener('click', () => openBalances());
$('#balances-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const rows = [];
  for (const x of state.assets.filter(canEditAsset)) {
    const vRaw = $('#balances-form').elements[`v-${x.id}`]?.value.trim();
    const cRaw = $('#balances-form').elements[`c-${x.id}`]?.value.trim();
    if (!vRaw) continue;
    const value = parseSigned(vRaw);
    const contribution = cRaw ? parseSigned(cRaw) : null;
    if (!Number.isFinite(value) || (cRaw && !Number.isFinite(contribution))) {
      $('#balances-error').textContent = `Valor inválido em "${x.name}".`; return;
    }
    rows.push({ asset_id: x.id, month: balMonth, value, contribution, updated_at: new Date().toISOString() });
  }
  if (!rows.length) { $('#balances-sheet').close(); return; }
  const { error } = await sb.from('asset_snapshots').upsert(rows, { onConflict: 'asset_id,month' });
  if (error) { $('#balances-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  $('#balances-sheet').close();
  await loadWealth(); render();
});
/** Aceita valores negativos (ex.: "-150,00") além do formato normal. */
function parseSigned(v) {
  const s = String(v).trim();
  const neg = s.startsWith('-') || s.startsWith('−');
  const n = parseAmount(s.replace(/^[-−]/, ''));
  return neg ? -n : n;
}

// folha: objetivo
const goalForm = $('#goal-form');
let allocDraft = new Map(); // asset_id → {mode, amount, percent} | null
function drawAllocs() {
  const editable = state.assets.filter(canEditAsset);
  const othersCount = state.allocs.filter((a) => state.editingGoal && a.goal_id === state.editingGoal.id
    && !editable.some((x) => x.id === a.asset_id)).length;
  $('#goal-alloc-hint').textContent = 'Escolhe que parte de cada conta conta para este objetivo.'
    + (othersCount ? ` Inclui também ${othersCount === 1 ? '1 conta' : `${othersCount} contas`} de ${other()?.name ?? 'outro'}.` : '');
  fill($('#goal-allocs'), ...(editable.length ? editable.map((x) => {
    const d = allocDraft.get(x.id);
    const mode = d?.mode ?? 'none';
    const s = lastSnap(x.id);
    const input = el('input', { inputmode: 'decimal', autocomplete: 'off', placeholder: mode === 'percent' ? '%' : '€' });
    if (mode === 'amount') input.value = d.amount != null ? amountToInput(d.amount) : '';
    if (mode === 'percent') input.value = d.percent != null ? String(d.percent).replace('.', ',') : '';
    input.addEventListener('input', () => {
      const n = parseAmount(input.value);
      allocDraft.set(x.id, { ...allocDraft.get(x.id), [mode === 'percent' ? 'percent' : 'amount']: Number.isFinite(n) ? n : null });
    });
    return el('div', { class: 'alloc-row' },
      el('div', { class: 'bal-name' }, x.name, el('small', {}, s ? `${fmt0(s.value)} · ${KINDS[x.kind]}` : KINDS[x.kind])),
      el('div', { class: 'chips' }, ...[['none', 'Nada'], ['all', 'Tudo'], ['amount', 'Valor'], ['percent', '%']].map(([v, label]) =>
        el('button', { type: 'button', class: 'chip', 'aria-pressed': String(mode === v), onclick: () => {
          allocDraft.set(x.id, v === 'none' ? null : { mode: v, amount: v === 'amount' ? (d?.amount ?? null) : null, percent: v === 'percent' ? (d?.percent ?? null) : null });
          drawAllocs();
        } }, label))),
      (mode === 'amount' || mode === 'percent') ? input : null);
  }) : [el('p', { class: 'group-empty' }, 'Adiciona primeiro as tuas contas no Património.')]));
}
function openGoal(g = null) {
  state.editingGoal = g;
  goalForm.reset();
  $('#goal-error').textContent = '';
  $('#goal-title').textContent = g ? 'Editar objetivo' : 'Novo objetivo';
  $('#goal-delete').hidden = !g;
  goalForm.elements.name.value = g?.name ?? '';
  goalForm.elements.target.value = g ? amountToInput(g.target) : '';
  goalForm.elements.target_date.value = g?.target_date ? g.target_date.slice(0, 7) : '';
  allocDraft = new Map();
  if (g) for (const a of state.allocs.filter((x) => x.goal_id === g.id)) allocDraft.set(a.asset_id, { mode: a.mode, amount: a.amount, percent: a.percent });
  drawAllocs();
  $('#goal-sheet').showModal();
}
$('#new-goal').addEventListener('click', () => openGoal());
goalForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = goalForm.elements.name.value.trim();
  const target = parseAmount(goalForm.elements.target.value.replace(/\s/g, ''));
  if (!name) { $('#goal-error').textContent = 'Escreve o nome.'; return; }
  if (!(target > 0)) { $('#goal-error').textContent = 'Valor a atingir inválido.'; return; }
  for (const [id, d] of allocDraft) {
    if (!d) continue;
    if (d.mode === 'amount' && !(d.amount >= 0)) { $('#goal-error').textContent = 'Falta o valor numa das contas.'; return; }
    if (d.mode === 'percent' && !(d.percent >= 0 && d.percent <= 100)) { $('#goal-error').textContent = 'A percentagem tem de estar entre 0 e 100.'; return; }
  }
  const row = { name, target, target_date: goalForm.elements.target_date.value ? `${goalForm.elements.target_date.value}-01` : null };
  const res = state.editingGoal
    ? await sb.from('goals').update(row).eq('id', state.editingGoal.id).select().single()
    : await sb.from('goals').insert(row).select().single();
  if (res.error) { $('#goal-error').textContent = `Não foi possível guardar. ${res.error.message}`; return; }
  const gid = res.data.id;
  const editableIds = state.assets.filter(canEditAsset).map((x) => x.id);
  const upserts = []; const removes = [];
  for (const id of editableIds) {
    const d = allocDraft.get(id);
    if (d) upserts.push({ goal_id: gid, asset_id: id, mode: d.mode, amount: d.mode === 'amount' ? d.amount : null, percent: d.mode === 'percent' ? d.percent : null });
    else removes.push(id);
  }
  if (upserts.length) {
    const { error } = await sb.from('goal_allocations').upsert(upserts, { onConflict: 'goal_id,asset_id' });
    if (error) { $('#goal-error').textContent = `Não foi possível guardar as contas. ${error.message}`; return; }
  }
  if (removes.length) await sb.from('goal_allocations').delete().eq('goal_id', gid).in('asset_id', removes);
  $('#goal-sheet').close();
  await loadWealth(); render();
});
$('#goal-delete').addEventListener('click', async () => {
  const g = state.editingGoal;
  if (!g || !confirm(`Apagar o objetivo "${g.name}"? As contas não são afetadas.`)) return;
  await sb.from('goals').delete().eq('id', g.id);
  $('#goal-sheet').close();
  await loadWealth(); render();
});

// ---------- tarefas ----------
const REPEAT = { daily: 'todos os dias', weekly: 'todas as semanas', biweekly: 'de 2 em 2 semanas', monthly: 'todos os meses', yearly: 'todos os anos' };
const REPEAT_CHIPS = [[null, 'Não'], ['daily', 'Todos os dias'], ['weekly', 'Semanal'], ['biweekly', 'Quinzenal'], ['monthly', 'Mensal'], ['yearly', 'Anual']];

async function loadTasks() {
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const { data } = await sb.from('tasks').select('*').or(`done_at.is.null,done_at.gte.${since}`)
    .order('due_on', { ascending: true, nullsFirst: false }).order('created_at');
  state.tasks = data ?? [];
}
const isMyTask = (t) => t.assignee == null || t.assignee === state.user?.id;
function myDueTasks() {
  const td = today();
  return state.tasks.filter((t) => !t.done_at && t.due_on && t.due_on <= td && isMyTask(t))
    .sort((x, y) => x.due_on.localeCompare(y.due_on));
}
function dayDiff(iso) {
  const a = new Date(iso + 'T12:00'); const b = new Date(today() + 'T12:00');
  return Math.round((a - b) / 864e5);
}
function dueLabel(iso) {
  if (!iso) return 'Sem data';
  const d = dayDiff(iso);
  if (d === 0) return 'Hoje';
  if (d === 1) return 'Amanhã';
  if (d === -1) return 'Ontem';
  if (d < 0) return `Há ${-d} dias`;
  if (d < 7) return cap(new Intl.DateTimeFormat('pt-PT', { weekday: 'long' }).format(new Date(iso + 'T12:00')));
  return new Intl.DateTimeFormat('pt-PT', { day: 'numeric', month: 'short' }).format(new Date(iso + 'T12:00'));
}
const whoLabel = (t) => t.assignee == null ? 'Os dois' : t.assignee === state.user?.id ? 'Tu' : nameOf(t.assignee);

function taskRow(t, { compact = false } = {}) {
  const done = !!t.done_at;
  const overdue = !done && t.due_on && t.due_on < today();
  const check = el('button', { class: `check${done ? ' on' : ''}`, type: 'button',
    'aria-label': done ? `Reabrir ${t.title}` : `Marcar ${t.title} como feita`,
    onclick: (ev) => { ev.stopPropagation(); toggleTask(t); } });
  const meta = [];
  if (!done) meta.push(el('span', { class: overdue ? 'neg-text' : '' }, dueLabel(t.due_on)));
  else meta.push(el('span', {}, `Feita por ${t.done_by === state.user?.id ? 'ti' : nameOf(t.done_by)}`));
  meta.push(` · ${whoLabel(t)}`);
  if (t.repeat) meta.push(` · ↻ ${REPEAT[t.repeat]}`);
  const li = el('li', { class: `shop-row task-row${done ? ' done' : ''}`, onclick: () => compact ? setModule('tasks') : openTask(t) },
    check,
    el('div', { class: 'item-main' },
      el('div', { class: 'item-desc' }, t.title),
      el('div', { class: 'item-meta' }, ...meta),
      !compact && t.note ? el('div', { class: 'item-meta' }, t.note) : null));
  return compact ? li : swipeToDelete(li, () => deleteWithUndo('tasks', t, `Apagaste «${t.title}»`, async () => { await loadTasks(); render(); }));
}

function renderTasks() {
  document.querySelectorAll('[data-tfilter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tfilter === state.tfilter)));
  const td = today();
  const list = state.tasks.filter((t) => state.tfilter === 'all' || isMyTask(t));
  const open = list.filter((t) => !t.done_at);
  const groups = [
    ['Atrasadas', open.filter((t) => t.due_on && t.due_on < td), 'danger'],
    ['Hoje', open.filter((t) => t.due_on === td)],
    ['Próximas', open.filter((t) => t.due_on && t.due_on > td)],
    ['Sem data', open.filter((t) => !t.due_on)],
    ['Feitas nos últimos 7 dias', list.filter((t) => t.done_at).sort((x, y) => y.done_at.localeCompare(x.done_at)).slice(0, 15), 'muted'],
  ];
  fill($('#task-sections'), ...groups.filter(([, items]) => items.length).map(([title, items, tone]) =>
    el('section', { class: 'block' },
      el('header', { class: 'block-head' }, el('h2', { class: tone ? `${tone}-h` : '' }, `${title} · ${items.length}`)),
      el('ul', { class: 'list' }, ...items.map((t) => taskRow(t))))));
  $('#tasks-empty').hidden = open.length > 0;
}
document.querySelectorAll('[data-tfilter]').forEach((b) => b.addEventListener('click', () => {
  state.tfilter = b.dataset.tfilter; lsSet('tfilter', state.tfilter); renderTasks();
}));

async function toggleTask(t) {
  const wasDone = !!t.done_at;
  t.done_at = wasDone ? null : new Date().toISOString();
  t.done_by = wasDone ? null : state.user.id;
  render();
  const { error } = wasDone ? await sb.rpc('reopen_task', { tid: t.id }) : await sb.rpc('complete_task', { tid: t.id });
  if (error) toast('Não foi possível atualizar a tarefa. Tenta de novo.');
  else if (!wasDone) {
    notifyTask('completed', t.id);
    toast('Tarefa concluída', async () => { await sb.rpc('reopen_task', { tid: t.id }); await loadTasks(); render(); });
  }
  await loadTasks(); render();
}

// folha da tarefa
const taskForm = $('#task-form');
const taskState = { who: null, when: null, repeat: null };
function drawTaskChoices() {
  const others = state.members.filter((m) => m.user_id !== state.user.id);
  const whoOpts = [[state.user.id, me()?.name ?? 'Eu'], ...others.map((m) => [m.user_id, m.name]), ['both', 'Os dois']];
  fill($('#task-who'), ...whoOpts.map(([v, label]) => el('button', { type: 'button', 'aria-pressed': String(taskState.who === v),
    onclick: () => { taskState.who = v; drawTaskChoices(); } }, label)));
  const td = today();
  const tm = isoDate(new Date(Date.now() + 864e5));
  const nextMon = (() => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return isoDate(d); })();
  const custom = taskState.when && ![td, tm, nextMon].includes(taskState.when);
  const whenOpts = [[td, 'Hoje'], [tm, 'Amanhã'], [nextMon, 'Próxima segunda'], [null, 'Sem data']];
  fill($('#task-when'), ...whenOpts.map(([v, label]) => el('button', { type: 'button', class: 'chip',
      'aria-pressed': String(!custom && taskState.when === v), onclick: () => { taskState.when = v; $('#task-date').hidden = true; drawTaskChoices(); } }, label)),
    el('button', { type: 'button', class: 'chip', 'aria-pressed': String(!!custom),
      onclick: () => { $('#task-date').hidden = false; $('#task-date').value = taskState.when ?? td; taskState.when = $('#task-date').value; drawTaskChoices(); $('#task-date').focus(); } },
      custom ? dueLabel(taskState.when) : 'Escolher data…'));
  $('#task-date').hidden = !custom && $('#task-date').hidden;
  fill($('#task-repeat'), ...REPEAT_CHIPS.map(([v, label]) => el('button', { type: 'button', class: 'chip',
    'aria-pressed': String(taskState.repeat === v), onclick: () => { taskState.repeat = v; drawTaskChoices(); } }, label)));
}
$('#task-date').addEventListener('change', () => { taskState.when = $('#task-date').value || null; drawTaskChoices(); });

function openTask(t = null) {
  state.editingTask = t;
  taskForm.reset();
  $('#task-error').textContent = '';
  $('#task-sheet-title').textContent = t ? 'Editar tarefa' : 'Nova tarefa';
  $('#task-delete').hidden = !t;
  taskForm.elements.title.value = t?.title ?? '';
  taskForm.elements.note.value = t?.note ?? '';
  taskState.who = t ? (t.assignee ?? 'both') : state.user.id;
  taskState.when = t ? t.due_on : today();
  taskState.repeat = t?.repeat ?? null;
  $('#task-date').hidden = true;
  drawTaskChoices();
  $('#task-sheet').showModal();
  if (!t) taskForm.elements.title.focus();
}
$('#task-fab').addEventListener('click', () => openTask());

taskForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const title = taskForm.elements.title.value.trim();
  if (!title) { $('#task-error').textContent = 'Escreve a tarefa.'; return; }
  if (taskState.repeat && !taskState.when) { $('#task-error').textContent = 'Uma tarefa que se repete precisa de data.'; return; }
  const row = { title, note: taskForm.elements.note.value.trim() || null,
    assignee: taskState.who === 'both' ? null : taskState.who, due_on: taskState.when, repeat: taskState.repeat };
  const prev = state.editingTask;
  const { data: saved, error } = prev
    ? await sb.from('tasks').update(row).eq('id', prev.id).select('id').single()
    : await sb.from('tasks').insert(row).select('id').single();
  if (error) { $('#task-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  // Aviso ao outro só quando a tarefa passa a ser dele (ou dos dois): ao criar, ou ao mudar o responsável.
  const forOther = row.assignee !== state.user.id;
  if (forOther && (!prev || (prev.assignee ?? null) !== row.assignee)) notifyTask('assigned', saved.id);
  $('#task-sheet').close();
  toast(prev ? 'Tarefa atualizada' : 'Tarefa guardada');
  await loadTasks(); render();
});
$('#task-delete').addEventListener('click', async () => {
  const t = state.editingTask;
  if (!t) return;
  $('#task-sheet').close();
  await deleteWithUndo('tasks', t, `Apagaste «${t.title}»`, async () => { await loadTasks(); render(); });
});

// campo rápido: "Regar plantas amanhã", "Ligar ao canalizador sexta para a Sónia"
const quickInput = $('#quick-task-input');
function quickPreview() {
  const v = quickInput.value.trim();
  const hint = $('#quick-task-hint');
  if (!v) { hint.hidden = true; return; }
  const p = parseTask(v, state.members, state.user.id, new Date());
  const who = p.assignee === 'both' ? 'Para os dois' : p.assignee === state.user.id ? 'Para ti' : `Para ${nameOf(p.assignee)}`;
  hint.textContent = `${who} · ${p.due_on ? dueLabel(p.due_on) : 'sem data'} · Enter para guardar`;
  hint.hidden = false;
}
quickInput.addEventListener('input', quickPreview);
$('#quick-task').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const v = quickInput.value.trim();
  if (!v) return;
  const p = parseTask(v, state.members, state.user.id, new Date());
  if (!p.title) return;
  const row = { title: p.title, assignee: p.assignee === 'both' ? null : p.assignee, due_on: p.due_on };
  const { data: saved, error } = await sb.from('tasks').insert(row).select('id').single();
  if (error) { alert(`Não foi possível guardar: ${error.message}`); return; }
  if (row.assignee !== state.user.id) notifyTask('assigned', saved.id);
  quickInput.value = ''; quickPreview();
  toast('Tarefa guardada');
  await loadTasks(); render();
});

// ---------- início ----------
async function loadHome() {
  const casa = state.groups.find((g) => g.is_default);
  if (!casa) return;
  const now = new Date();
  const start = isoDate(new Date(now.getFullYear(), now.getMonth(), 1));
  const end = isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 1));
  const [b, e] = await Promise.all([
    sb.from('budgets').select('*').eq('group_id', casa.id),
    sb.from('expenses').select('amount,category_id,personal,in_budget,recurring_id').eq('group_id', casa.id)
      .gte('spent_on', start).lt('spent_on', end),
  ]);
  state.home = { budgets: b.data ?? [], expenses: e.data ?? [] };
}

function goFinance({ tab = 'expenses' } = {}) {
  const casa = state.groups.find((g) => g.is_default);
  if (casa) { state.groupId = casa.id; lsSet('groupId', casa.id); }
  const now = new Date(); state.month = new Date(now.getFullYear(), now.getMonth(), 1);
  state.tab = tab;
  state.module = 'finance'; lsSet('module', 'finance');
  return refresh();
}

const MODULE_ICON = {
  fin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/></svg>',
  shop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h2l2.4 11h10.2L20 8H7"/><circle cx="10" cy="20" r="1.2"/><circle cx="17" cy="20" r="1.2"/></svg>',
  goal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>',
  task: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l4 4 10-10"/></svg>',
};
function iconEl(k) { const s = el('span', { class: `ic c-${k}` }); s.innerHTML = MODULE_ICON[k]; return s; }
document.querySelectorAll('[data-icon]').forEach((s) => { s.innerHTML = MODULE_ICON[s.dataset.icon]; });

function renderHome() {
  const now = new Date();
  $('#home-date').textContent = cap(new Intl.DateTimeFormat('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' }).format(now));
  $('#home-name').textContent = `Olá, ${me()?.name ?? ''}`;
  $('#home-user').textContent = `Sessão de ${me()?.name ?? ''}`;
  const casa = state.groups.find((g) => g.is_default);
  const o = other()?.name ?? 'o outro';
  const lab = (k, text) => el('div', { class: `lab c-${k}-t` }, iconEl(k), text);
  const tile = (node, onclick, ...kids) => { node.onclick = onclick; fill(node, ...kids); };
  const monthName = new Intl.DateTimeFormat('pt-PT', { month: 'long' }).format(now);

  // Finanças · Casa: o saldo em grande (+ despesas por classificar)
  if (casa) {
    const b = myBalance(casa.id);
    const txt = Math.abs(b) < 0.005 ? 'Estão quites' : b > 0 ? `${o} deve-te` : `Deves a ${o}`;
    const n = state.uncategorized.length;
    tile($('#home-balance'), () => goFinance({ tab: 'expenses' }),
      lab('fin', 'Finanças · Casa'),
      el('div', { class: 'sub' }, txt),
      el('div', { class: `big huge ${b > 0.005 ? 'pos-text' : b < -0.005 ? 'neg-text' : ''}` }, fmt(Math.abs(b))),
      n ? el('button', { class: 'tile-link warn-text', type: 'button', onclick: async (ev) => { ev.stopPropagation();
        await goFinance({ tab: 'expenses' }); state.queue = true; openExpense(state.uncategorized[0]); } },
        n === 1 ? '1 despesa por classificar ›' : `${n} despesas por classificar ›`) : null);

    // Orçamento do mês
    const counted = state.home.expenses.filter((e) => !e.personal || e.in_budget);
    const limits = state.home.budgets;
    if (limits.length) {
      const lim = limits.reduce((s, x) => s + Number(x.amount), 0);
      const cats = new Set(limits.map((x) => x.category_id));
      const spent = counted.filter((e) => cats.has(e.category_id)).reduce((s, e) => s + Number(e.amount), 0);
      const over = limits.filter((x) => counted.filter((e) => e.category_id === x.category_id)
        .reduce((s, e) => s + Number(e.amount), 0) > Number(x.amount) + 0.004).length;
      const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const fixed = counted.filter((e) => e.recurring_id && cats.has(e.category_id)).reduce((s, e) => s + Number(e.amount), 0);
      const pace = expectedRatio(fixed, lim, now.getDate() / days);
      const ratio = spent / lim;
      tile($('#home-budget'), () => goFinance({ tab: 'budget' }),
        lab('fin', `Orçamento`),
        el('div', { class: 'big' }, `${Math.round(ratio * 100)}%`),
        el('div', { class: 'sub' }, `${fmt0(spent)} de ${fmt0(lim)}`),
        over ? el('div', { class: 'sub warn-text' }, over === 1 ? '1 categoria acima' : `${over} categorias acima`) : null,
        budgetBar(ratio, pace, statusOf(ratio, pace, true)));
    } else {
      tile($('#home-budget'), () => goFinance({ tab: 'budget' }),
        lab('fin', `Gasto de ${monthName}`),
        el('div', { class: 'big' }, fmt0(counted.reduce((s, e) => s + Number(e.amount), 0))),
        el('div', { class: 'sub' }, 'Sem limites · toca para definir'));
    }
  }
  $('#home-balance').hidden = !casa; $('#home-budget').hidden = !casa;

  // Compras: total por comprar e cada lista (um toque abre essa lista)
  const withItems = state.lists.map((l) => ({ l, n: state.items.filter((i) => i.list_id === l.id && !i.checked).length }))
    .filter((x) => x.n > 0);
  const totalItems = withItems.reduce((s, x) => s + x.n, 0);
  tile($('#home-shop'), () => setModule('shopping'),
    lab('shop', 'Compras'),
    el('div', { class: 'big' }, String(totalItems)),
    ...(withItems.length ? withItems.map(({ l, n }) => el('button', { class: 'tile-link', type: 'button',
      onclick: (ev) => { ev.stopPropagation(); selectList(l.id); } }, `${l.name} · ${n}`))
      : [el('div', { class: 'sub' }, 'Nada por comprar')]));

  const goals = state.goals.slice(0, 3);
  const missing = assetsMissingThisMonth().length;
  $('#home-goals-block').hidden = goals.length === 0 && state.assets.length === 0;
  fill($('#home-goals'), ...goals.map((g) => goalRow(g, { compact: true })),
    missing ? el('li', { onclick: async () => { state.module = 'finance'; lsSet('module', 'finance'); state.tab = 'wealth'; await refresh(); openBalances(); } },
      el('div', { class: 'item-main' }, el('div', { class: 'item-desc warn-text' }, missing === 1 ? '1 saldo por atualizar este mês' : `${missing} saldos por atualizar este mês`),
        )) : null,
    !goals.length && state.assets.length ? el('li', { onclick: async () => { state.module = 'finance'; lsSet('module', 'finance'); state.tab = 'wealth'; await refresh(); openGoal(); } },
      el('div', { class: 'item-main' }, el('div', { class: 'item-desc accent-text' }, '+ Criar o primeiro objetivo'))) : null);

  // cartões de objetivos e tarefas: o título leva ao módulo
  $('#home-goals-block').querySelector('.lab').onclick = () => goFinance({ tab: 'wealth' });
  $('#home-tasks-tile').querySelector('.lab').onclick = () => setModule('tasks');
  const due = myDueTasks();
  fill($('#home-tasks'), ...(due.length ? due.slice(0, 5).map((t) => taskRow(t, { compact: true }))
    : [el('li', { class: 'readonly' }, el('div', { class: 'item-main' },
      el('div', { class: 'item-desc' }, 'Nada para hoje'), el('div', { class: 'item-meta' }, 'Sem tarefas atrasadas nem para hoje.')))]),
    due.length > 5 ? el('li', { onclick: () => setModule('tasks') }, el('div', { class: 'item-main' },
      el('div', { class: 'item-desc accent-text' }, `Ver mais ${due.length - 5}`))) : null);
}

$('#home-new-expense').addEventListener('click', async () => {
  await goFinance({ tab: 'expenses' });
  openExpense(null, 'split');
});
$('#home-new-task').addEventListener('click', () => { setModule('tasks'); openTask(); });
$('#home-new-item').addEventListener('click', () => {
  state.module = 'shopping'; lsSet('module', 'shopping');
  render();
  $('#shop-input').focus();
});

// ---------- notificações ----------
const PUSH_FN = 'notificacoes';
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let pushState = 'unknown'; // on | off | denied | ios-browser | unsupported | busy
let pushMsg = '';

/** Pede à Edge Function que avise o outro. Corre em segundo plano: se falhar, a tarefa fica guardada na mesma. */
function notifyTask(event, taskId) {
  sb.functions.invoke(PUSH_FN, { body: { type: 'task', event, task_id: taskId } })
    .then(({ error }) => { if (error) console.warn('notificação:', error.message); })
    .catch((e) => console.warn('notificação:', e));
}

function b64ToBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
async function currentSub() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function saveSub(sub) {
  const j = sub.toJSON();
  const device = isIOS ? 'iPhone' : /android/i.test(navigator.userAgent) ? 'Android' : 'Outro';
  return sb.from('push_subscriptions').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
    user_id: state.user.id, device }, { onConflict: 'endpoint' });
}
async function refreshPushState() {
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
async function forgetThisPhone() {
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
  const c = scrollY > 40;
  if (c !== compactTop) { compactTop = c; topbarEl.classList.toggle('compact', c); }
}, { passive: true });

// ---------- arranque ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
init();
