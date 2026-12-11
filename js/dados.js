import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../config.js';
import { $, groupOpen, isDefaultGroup, isoDate, sb, state, toast } from './base.js';
import { isMine, render } from './financas.js';
import { loadShopping } from './compras.js';
import { loadWealth } from './patrimonio.js';
import { loadTasks } from './tarefas.js';
import { loadHome } from './inicio.js';
import { forgetThisPhone, refreshPushState } from './notificacoes.js';

// ---------- autenticação ----------
export async function init() {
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
export async function refresh() {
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

// ---------- sem rede: despesas guardadas no telemóvel até haver ligação ----------
const QKEY = 'pendingExpenses';
export let lastQueued = false;
export function clearQueued() { lastQueued = false; }
const readQueue = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const writeQueue = (q) => { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch { /* sem espaço: fica só em memória */ } };
export const isNetworkError = (err) => /fetch|network|load failed|offline|timed? ?out/i.test(String(err?.message ?? err ?? ''));
export function queueExpense(row) { writeQueue([...readQueue(), row]); lastQueued = true; }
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
