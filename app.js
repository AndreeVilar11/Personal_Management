import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

// ---------- utilitários ----------
const $ = (s) => document.querySelector(s);
const eur = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' });
const fmt = (n) => eur.format(Number(n) || 0);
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
  $('#drawer').close();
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
$('#logout').addEventListener('click', () => sb.auth.signOut());

// ---------- dados ----------
async function refresh() {
  const { data: groups } = await sb.from('groups').select('*').order('created_at');
  state.groups = groups ?? [];
  if (!state.groups.some((g) => g.id === state.groupId)) {
    state.groupId = state.groups.find((g) => g.is_default)?.id ?? null;
  }
  const gid = state.groupId;
  // Casa: vista por mês. Outros grupos: o período todo.
  let expQ = sb.from('expenses').select('*').eq('group_id', gid);
  let setQ = sb.from('settlements').select('*').eq('group_id', gid);
  if (isDefaultGroup()) {
    const start = isoDate(state.month);
    const end = isoDate(new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1));
    expQ = expQ.gte('spent_on', start).lt('spent_on', end);
    setQ = setQ.gte('settled_on', start).lt('settled_on', end);
  }

  const [bal, exp, set, rec, cats, use, sug, unc] = await Promise.all([
    sb.from('group_balances').select('*'),
    expQ.order('spent_on', { ascending: false }).order('created_at', { ascending: false }),
    setQ,
    sb.from('recurring_expenses').select('*').order('day_of_month'),
    sb.from('categories').select('*').order('sort').order('name'),
    sb.from('category_usage').select('*'),
    sb.from('category_suggestions').select('*'),
    sb.from('expenses').select('*').is('category_id', null)
      .order('spent_on', { ascending: false }).limit(200),
  ]);
  state.categories = cats.data ?? [];
  state.usage = new Map((use.data ?? []).map((u) => [u.category_id, u.n]));
  state.suggest = new Map((sug.data ?? []).map((s) => [s.key, s.category_id]));
  state.uncategorized = (unc.data ?? []).filter((e) =>
    !e.category_id && groupOpen(e.group_id) && (!e.personal || isMine(e)));
  state.allBalances = bal.data ?? [];
  state.balances = state.allBalances.filter((b) => b.group_id === gid);
  state.expenses = exp.data ?? [];
  state.settlements = set.data ?? [];
  state.recurring = rec.data ?? [];
  render();
}

let channel;
function subscribe() {
  if (channel) return;
  let t;
  const later = () => { clearTimeout(t); t = setTimeout(refresh, 300); };
  channel = sb.channel('changes')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'settlements' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, later)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'groups' }, later)
    .subscribe();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}

// ---------- desenho ----------
function render() {
  const g = currentGroup();
  $('#group-title').textContent = g?.name ?? '';
  const monthly = isDefaultGroup();
  $('#month-label').textContent = monthly ? cap(monthFmt.format(state.month)) : 'Todo o período';
  $('#prev-month').hidden = !monthly;
  $('#next-month').hidden = !monthly;
  const now = new Date();
  $('#next-month').disabled =
    state.month.getFullYear() === now.getFullYear() && state.month.getMonth() === now.getMonth();
  $('#archived-banner').hidden = !isArchived();
  document.querySelector('.tab-btn[data-tab=recurring]').hidden = !monthly;
  if (!monthly && state.tab === 'recurring') showTab('expenses'); else showTab(state.tab);
  renderDrawer();
  renderBalance();
  renderSummary();
  renderList();
  renderPersonal();
  renderUncategorized();
  renderRecurring();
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
}

const sum = (arr) => arr.reduce((s, e) => s + Number(e.amount), 0);
const isMine = (e) => e.paid_by === state.user.id;

function renderSummary() {
  const shared = state.expenses.filter((e) => !e.personal);
  const budgetPersonal = state.expenses.filter((e) => e.personal && e.in_budget);
  const cards = [
    ...state.members.map((m) =>
      el('div', {}, el('span', {}, `Dividido · pago por ${m.name}`),
        el('strong', {}, fmt(sum(shared.filter((e) => !e.joint && e.paid_by === m.user_id)))))),
    el('div', {}, el('span', {}, 'Conta conjunta'), el('strong', {}, fmt(sum(shared.filter((e) => e.joint))))),
    el('div', {}, el('span', {}, 'Pessoais no orçamento'), el('strong', {}, fmt(sum(budgetPersonal)))),
  ];
  $('#summary').replaceChildren(
    el('div', { class: 'total' }, el('span', {}, isDefaultGroup() ? 'Gasto da casa no mês' : 'Gasto total do grupo'),
      el('strong', {}, fmt(sum(shared) + sum(budgetPersonal)))),
    ...cards,
  );
}

function expenseItem(e, { showPayer = true } = {}) {
  const editable = !isArchived() && (!e.personal || isMine(e));
  let meta;
  if (e.personal) meta = isMine(e) ? 'Pessoal' : `Pessoal · ${nameOf(e.paid_by)}`;
  else if (e.joint) meta = 'Conta conjunta';
  else meta = `Dividido · pago por ${nameOf(e.paid_by)}`;
  if (!showPayer && e.personal) meta = null;
  const cat = catName(e.category_id);
  const catNode = cat ? el('span', { class: 'cat' }, cat)
    : el('span', { class: 'tag warn' }, 'por classificar');
  return el('li', editable ? { onclick: () => openExpense(e) } : { class: 'readonly' },
    el('div', { class: 'item-main' },
      el('div', { class: 'item-desc' }, e.description),
      el('div', { class: 'item-meta' }, catNode, meta ? ` · ${meta}` : null,
        e.recurring_id ? el('span', { class: 'tag' }, 'fixa') : null,
        e.personal && e.in_budget ? el('span', { class: 'tag' }, 'no orçamento') : null)),
    el('div', { class: 'item-amount' }, fmt(e.amount)));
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
  const items = [
    ...state.expenses.filter((e) => !e.personal || e.in_budget)
      .map((e) => ({ date: e.spent_on, ts: e.created_at, node: expenseItem(e) })),
    ...state.settlements.map((s) => ({
      date: s.settled_on, ts: s.created_at,
      node: el('li', isArchived() ? { class: 'settlement readonly' } : { class: 'settlement', onclick: () => deleteSettlement(s) },
        el('div', { class: 'item-main' },
          el('div', { class: 'item-desc' }, `Acerto: ${nameOf(s.from_user)} → ${nameOf(s.to_user)}`)),
        el('div', { class: 'item-amount' }, fmt(s.amount))),
    })),
  ].sort(byDateDesc);
  fillList($('#expense-list'), items);
  $('#empty').hidden = items.length > 0;
}

function renderPersonal() {
  const mine = state.expenses.filter((e) => e.personal && isMine(e));
  $('#personal-total').textContent = fmt(sum(mine));
  const inBudget = sum(mine.filter((e) => e.in_budget));
  $('#personal-budget').textContent = inBudget > 0 ? `${fmt(inBudget)} incluídos no orçamento conjunto` : 'Só tu vês estas despesas';
  fillList($('#personal-list'),
    mine.map((e) => ({ date: e.spent_on, ts: e.created_at, node: expenseItem(e, { showPayer: false }) })).sort(byDateDesc));
  $('#personal-empty').hidden = mine.length > 0;
}

function renderRecurring() {
  const list = $('#recurring-list');
  list.replaceChildren(...state.recurring.map((r) =>
    el('li', { class: r.active ? '' : 'inactive', onclick: () => openRecurring(r) },
      el('div', { class: 'item-main' },
        el('div', { class: 'item-desc' }, r.description),
        el('div', { class: 'item-meta' },
          `Dia ${r.day_of_month} · ${catName(r.category_id) ?? 'Outros'} · ${r.joint ? 'Conta conjunta' : `Pago por ${nameOf(r.paid_by)}`}`,
          r.active ? null : ' · inativa')),
      el('div', { class: 'item-amount' }, fmt(r.amount)))));
}

// ---------- navegação ----------
function showTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab-btn').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
  $('#tab-expenses').hidden = tab !== 'expenses';
  $('#tab-personal').hidden = tab !== 'personal';
  $('#tab-recurring').hidden = tab !== 'recurring';
  $('#fab').hidden = isArchived();
  $('#fab').setAttribute('aria-label',
    tab === 'personal' ? 'Nova despesa pessoal' : tab === 'recurring' ? 'Nova despesa fixa' : 'Nova despesa');
}

// ---------- menu lateral ----------
function renderDrawer() {
  const open = state.groups.filter((g) => !g.archived_at)
    .sort((x, y) => (y.is_default - x.is_default) || x.created_at.localeCompare(y.created_at));
  const archived = state.groups.filter((g) => g.archived_at)
    .sort((x, y) => y.archived_at.localeCompare(x.archived_at));
  const groupRow = (g) => {
    const b = myBalance(g.id);
    const label = Math.abs(b) < 0.005 ? 'quites' : b > 0 ? `+${fmt(b)}` : `−${fmt(-b)}`;
    return el('li', {},
      el('button', { class: `drawer-item${g.id === state.groupId ? ' active' : ''}`, onclick: () => selectGroup(g.id) },
        el('span', {}, g.name),
        el('small', { class: Math.abs(b) < 0.005 ? '' : b > 0 ? 'pos' : 'neg' }, g.archived_at ? 'arquivado' : label)));
  };
  $('#drawer-groups').replaceChildren(...open.map(groupRow));
  $('#drawer-archived').replaceChildren(...archived.map(groupRow));
  $('#archived-count').textContent = archived.length ? `(${archived.length})` : '';
  $('#archived-toggle').hidden = archived.length === 0;
  $('#drawer-user').textContent = me()?.name ?? '';
}
$('#menu-btn').addEventListener('click', () => { renderDrawer(); $('#drawer').showModal(); });
$('#group-title').addEventListener('click', () => { renderDrawer(); $('#drawer').showModal(); });
$('#drawer').addEventListener('click', (ev) => { if (ev.target === $('#drawer')) $('#drawer').close(); });
$('#archived-toggle').addEventListener('click', () => {
  const list = $('#drawer-archived');
  list.hidden = !list.hidden;
  $('#archived-toggle').setAttribute('aria-expanded', String(!list.hidden));
});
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
document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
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
    container.replaceChildren(
      ...orderedCategories().map((c) => el('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(c.id === value),
        onclick: () => { set(c.id); onPick?.(c.id); },
      }, c.name)),
      el('button', { type: 'button', class: 'chip add', onclick: addCategory }, '+ Nova'),
    );
  };
  const set = (id) => { value = id; draw(); };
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
let catTouched = false; // o utilizador escolheu à mão → não sobrepor com sugestão
const expCat = categoryPicker($('#expense-cats'), {
  onPick: () => { catTouched = true; $('#cat-hint').textContent = ''; },
});
expForm.elements.description.addEventListener('input', () => {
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
  expForm.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === kind)));
  $('#kind-hint').textContent = KIND_HINT[kind]();
  $('#budget-row').hidden = kind !== 'personal';
  $('#paid-by-row').hidden = kind === 'personal';
}
expForm.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => setKind(b.dataset.kind)));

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
  if (!e) expForm.elements.description.focus();
}
$('#fab').addEventListener('click', () => {
  if (state.tab === 'recurring') openRecurring();
  else openExpense(null, state.tab === 'personal' ? 'personal' : 'split');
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
  };
  const btn = expForm.querySelector('[type=submit]');
  btn.disabled = true;
  const { error } = state.editingExpense
    ? await sb.from('expenses').update(row).eq('id', state.editingExpense.id)
    : await sb.from('expenses').insert({ ...row, group_id: state.groupId });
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
  refresh();
});
$('#expense-sheet').addEventListener('close', () => {
  if (!$('#expense-sheet').open) setTimeout(() => { if (!$('#expense-sheet').open) state.queue = false; }, 0);
});

$('#expense-delete').addEventListener('click', async () => {
  const e = state.editingExpense;
  if (!e || !confirm(`Apagar "${e.description}" (${fmt(e.amount)})?`)) return;
  await sb.from('expenses').delete().eq('id', e.id);
  $('#expense-sheet').close();
  refresh();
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
  refresh();
});

async function deleteSettlement(s) {
  if (!confirm(`Apagar o acerto de ${fmt(s.amount)} (${nameOf(s.from_user)} → ${nameOf(s.to_user)})?`)) return;
  await sb.from('settlements').delete().eq('id', s.id);
  refresh();
}

// ---------- recorrentes ----------
const recForm = $('#recurring-form');
const recCat = categoryPicker($('#recurring-cats'));
function openRecurring(r = null) {
  state.editingRecurring = r;
  recForm.reset();
  $('#recurring-error').textContent = '';
  $('#recurring-title').textContent = r ? 'Editar despesa fixa' : 'Nova despesa fixa';
  $('#recurring-delete').hidden = !r;
  recForm.elements.description.value = r?.description ?? '';
  recForm.elements.amount.value = r ? amountToInput(r.amount) : '';
  recForm.elements.day_of_month.value = r?.day_of_month ?? '';
  recForm.elements.joint.checked = r?.joint ?? true;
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
    joint: f.joint.checked, active: f.active.checked,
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
  if (!r || !confirm(`Apagar a despesa fixa "${r.description}"? As já lançadas ficam.`)) return;
  await sb.from('recurring_expenses').delete().eq('id', r.id);
  $('#recurring-sheet').close();
  refresh();
});

// ---------- arranque ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
init();
