import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../config.js';
import { $, groupOpen, isDefaultGroup, isOwnEcho, isoDate, sb, state, toast } from './base.js';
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

  // 1) Mostrar já os últimos dados guardados neste telemóvel (se houver); a rede atualiza a seguir.
  if (restoreSnapshot()) render();

  // 2) Tudo em paralelo: membros, lançar as fixas do mês e os dados de cada módulo.
  //    Só as despesas esperam pelas fixas (para as deste mês já aparecerem).
  // .then(...) torna-o numa promessa normal: o pedido do Supabase corre de novo a cada await, assim só corre uma vez
  const membersP = sb.from('members').select('user_id,name').order('name').then((r) => r);
  const fixedP = sb.rpc('post_recurring_expenses').then((r) => r); // lança as fixas do mês, se faltarem
  // os nomes têm de estar prontos antes de desenhar (o ecrã mostra quem pagou)
  const namesP = membersP.then(({ data }) => { if (data?.length) state.members = data; });
  const dataP = refresh('all', { after: fixedP, ready: namesP });

  const { data: members, error } = await membersP;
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
  await dataP;
  subscribe();
  refreshPushState();
  updateOnline();
}

// ---------- últimos dados guardados no telemóvel (para abrir instantâneo) ----------
// Só se guarda a vista com que a app abre: grupo Casa, mês corrente. Ao sair da conta, apaga-se.
const SNAP_V = 4; // v30: refeições
const SNAP_KEYS = ['members', 'groups', 'expenses', 'settlements', 'recurring', 'categories', 'uncategorized',
  'allBalances', 'balances', 'budgetRows', 'plan', 'monthSpend', 'extras', 'receipts', 'prevTotal', 'prevSameDay', 'home', 'lists', 'items', 'frequent', 'dishes', 'meals', 'tasks',
  'assets', 'snaps', 'series', 'goals', 'allocs', 'progress', 'history'];
const snapKey = () => `snap:${state.user?.id}`;
const thisMonth = () => { const d = new Date(); return isoDate(new Date(d.getFullYear(), d.getMonth(), 1)); };
let snapTimer;
function saveSnapshot() {
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => {
    if (!state.user || !isDefaultGroup() || isoDate(state.month) !== thisMonth()) return;
    const data = Object.fromEntries(SNAP_KEYS.map((k) => [k, state[k]]));
    data.usage = [...state.usage]; data.suggest = [...state.suggest];
    data.expenses = state.expenses.filter((e) => !e._pending);
    try { localStorage.setItem(snapKey(), JSON.stringify({ v: SNAP_V, month: thisMonth(), groupId: state.groupId, data })); }
    catch { /* sem espaço: abre como antes, só com a rede */ }
  }, 800);
}
function restoreSnapshot() {
  let snap;
  try { snap = JSON.parse(localStorage.getItem(snapKey()) || 'null'); } catch { return false; }
  if (!snap || snap.v !== SNAP_V || snap.month !== thisMonth()) return false;
  const { data } = snap;
  SNAP_KEYS.forEach((k) => { if (k in data) state[k] = data[k]; });
  state.usage = new Map(data.usage ?? []); state.suggest = new Map(data.suggest ?? []);
  if (!state.groupId || !state.groups.some((g) => g.id === state.groupId)) state.groupId = snap.groupId;
  if (state.groupId !== snap.groupId) return false; // abre noutro grupo: esperar pela rede
  state.expenses = [...state.expenses, ...pendingFor(state.groupId)];
  return true;
}
export function forgetSnapshots() {
  try { Object.keys(localStorage).filter((k) => k.startsWith('snap:')).forEach((k) => localStorage.removeItem(k)); } catch { /* nada */ }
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
  forgetSnapshots(); // e deixa de guardar os dados desta pessoa
  sb.auth.signOut();
});

// ---------- dados ----------
// O que cada recarga traz. Recarregar só o que mudou poupa pedidos (e bateria) nos dois telemóveis.
//   all      tudo (ao abrir, ao voltar à app)
//   finance  despesas, acertos, fixas, categorias, orçamento, saldos + cartões do Início
//   groups   o mesmo que finance e também a lista de grupos (raramente muda)
//   plan     o mesmo que finance e também o plano e as entradas extra (só mudam quando se editam)
//   month    só o que depende do mês visível (mudar de mês)
//   shopping · tasks · wealth   o módulo respetivo
let lastFull = 0;
export async function refresh(scope = 'all', { after = null, ready = null } = {}) {
  if (!navigator.onLine && state.groups.length) { // sem rede: manter o que já está no ecrã
    state.expenses = [...state.expenses.filter((e) => !e._pending), ...pendingFor(state.groupId)];
    render(); return;
  }
  const all = scope === 'all';
  if (all) lastFull = Date.now();
  const jobs = [];
  if (all || scope === 'shopping') jobs.push(loadShopping());
  if (all || scope === 'tasks') jobs.push(loadTasks());
  if (all || scope === 'wealth') jobs.push(loadWealth());
  if (all || ['finance', 'groups', 'plan', 'month'].includes(scope)) jobs.push(loadFinance(scope, after));
  await Promise.all(jobs);
  if (ready) await ready;
  render();
  saveSnapshot();
  if (all || ['finance', 'groups', 'plan'].includes(scope)) flushQueue();
}

async function loadFinance(scope, after) {
  const monthOnly = scope === 'month';
  // a lista de grupos só se pede ao abrir, quando um grupo muda, ou se ainda não houver
  if (scope === 'all' || scope === 'groups' || !state.groups.length) {
    const { data: groups } = await sb.from('groups').select('*').order('created_at');
    state.groups = groups ?? [];
    if (!state.groups.some((g) => g.id === state.groupId)) {
      state.groupId = state.groups.find((g) => g.is_default)?.id ?? null;
    }
  }
  if (after) await after; // as fixas do mês já foram lançadas
  const gid = state.groupId;
  const homeP = monthOnly ? null : loadHome();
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
  const skip = Promise.resolve(null);
  const casaId = state.groups.find((g) => g.is_default)?.id;
  // o plano e as entradas extra só se leem ao abrir, ao mudar de grupo ou quando são editados
  const withPlan = ['all', 'groups', 'plan'].includes(scope);
  const since = isoDate(new Date(new Date().getFullYear(), new Date().getMonth() - 12, 1));
  const [exp, set, prev, bal, rec, cats, use, sug, unc, bud, hist, plan, spend, xtr, rcp] = await Promise.all([
    expQ.order('spent_on', { ascending: false }).order('created_at', { ascending: false }),
    setQ,
    prevQ,
    // o resto não depende do mês: ao mudar de mês fica como está
    monthOnly ? skip : sb.from('group_balances').select('*'),
    monthOnly ? skip : sb.from('recurring_expenses').select('*').order('day_of_month'),
    monthOnly ? skip : sb.from('categories').select('*').order('sort').order('name'),
    monthOnly ? skip : sb.from('category_usage').select('*'),
    monthOnly ? skip : sb.from('category_suggestions').select('*'),
    monthOnly ? skip : sb.from('expenses').select('*').is('category_id', null)
      .order('spent_on', { ascending: false }).limit(200),
    monthOnly ? skip : sb.from('budgets').select('*').eq('group_id', gid).order('valid_from'),
    monthOnly ? skip : sb.from('expenses').select('description,category_id,split,joint,personal,paid_by,amount,spent_on')
      .eq('group_id', gid).order('spent_on', { ascending: false }).limit(400),
    // plano do ano e gasto por mês (fecho do mês, irregulares, sugestões de limites)
    !withPlan || !casaId ? skip : sb.from('budget_plan').select('*').eq('group_id', casaId).order('valid_from'),
    monthOnly ? skip : sb.from('category_month_spend').select('*').gte('month', since),
    !withPlan || !casaId ? skip : sb.from('income_extras').select('*').eq('group_id', casaId).order('created_at'),
    !withPlan || !casaId ? skip : sb.from('income_receipts').select('*').eq('group_id', casaId).gte('month', since),
  ]);
  const prevCounted = prev.data ? prev.data.filter((e) => !e.personal || e.in_budget) : null;
  state.prevTotal = prevCounted ? prevCounted.reduce((s, e) => s + Number(e.amount), 0) : null;
  // até ao mesmo dia do mês anterior (para comparar um mês ainda a decorrer de forma justa)
  const today = new Date().getDate();
  state.prevSameDay = prevCounted ? prevCounted
    .filter((e) => Number(e.spent_on.slice(8, 10)) <= today).reduce((s, e) => s + Number(e.amount), 0) : null;
  state.expenses = [...(exp.data ?? []), ...pendingFor(gid).filter((e) => !isDefaultGroup()
    || (e.spent_on >= isoDate(state.month) && e.spent_on < isoDate(new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1))))];
  state.settlements = set.data ?? [];
  if (!monthOnly) {
    // Se a leitura falhar (ex.: falta correr uma migração), manter o que havia e avisar:
    // uma lista vazia faria parecer que não há limites.
    const failed = [bud, plan, spend, xtr, rcp].filter((r) => r?.error);
    if (!bud.error) state.budgetRows = bud.data ?? [];
    if (plan && !plan.error) state.plan = plan.data ?? [];
    if (spend && !spend.error) state.monthSpend = spend.data ?? [];
    if (xtr && !xtr.error) state.extras = xtr.data ?? [];
    if (rcp && !rcp.error) state.receipts = rcp.data ?? [];
    if (failed.length) {
      console.error('orçamento:', failed.map((r) => r.error));
      const schema = failed.some((r) => ['42703', '42P01', 'PGRST204', 'PGRST205'].includes(r.error.code));
      toast(schema ? 'Não foi possível ler o orçamento: falta correr uma migração no Supabase.'
        : 'Não foi possível ler o orçamento. Estás a ver os últimos dados guardados.');
    }
    state.categories = cats.data ?? [];
    state.usage = new Map((use.data ?? []).map((u) => [u.category_id, u.n]));
    state.suggest = new Map((sug.data ?? []).map((x) => [x.key, x.category_id]));
    state.uncategorized = (unc.data ?? []).filter((e) =>
      !e.category_id && groupOpen(e.group_id) && (!e.personal || isMine(e)));
    state.allBalances = bal.data ?? [];
    state.balances = state.allBalances.filter((b) => b.group_id === gid);
    state.history = (hist.data ?? []).filter((e) => !e.personal || isMine(e));
    state.recurring = rec.data ?? [];
    await homeP;
  }
}

let channel;
function subscribe() {
  if (channel) return;
  const timers = {};
  // junta avisos seguidos (ex.: vários artigos) numa só recarga do módulo
  const later = (scope) => (payload) => {
    if (isOwnEcho(payload)) return; // foi este telemóvel: o ecrã já está atualizado
    clearTimeout(timers[scope]);
    timers[scope] = setTimeout(() => refresh(scope), 300);
  };
  const on = (table, scope) => channel.on('postgres_changes', { event: '*', schema: 'public', table }, later(scope));
  channel = sb.channel('changes');
  ['expenses', 'settlements', 'categories', 'budgets', 'recurring_expenses'].forEach((t) => on(t, 'finance'));
  ['budget_plan', 'income_extras', 'income_receipts'].forEach((t) => on(t, 'plan'));
  on('groups', 'groups');
  ['shopping_items', 'shopping_lists', 'dishes', 'meals'].forEach((t) => on(t, 'shopping'));
  ['assets', 'asset_snapshots', 'goals', 'goal_allocations'].forEach((t) => on(t, 'wealth'));
  on('tasks', 'tasks');
  channel.subscribe();
  // ao voltar à app: recarregar tudo, mas não mais do que uma vez a cada 30 s
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastFull > 30000) refresh();
  });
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
  refresh('finance');
}
function updateOnline() {
  $('#offline-bar').hidden = navigator.onLine;
  if (navigator.onLine && state.user) flushQueue();
}
addEventListener('online', updateOnline);
addEventListener('offline', updateOnline);
