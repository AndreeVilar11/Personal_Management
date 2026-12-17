import {
  $, cap, catName, currentGroup, dayFmt, deleteWithUndo, el, fill, fmt, isArchived, isDefaultGroup, monthFmt,
  monthIso, nameOf, other, planAt, state, swipeToDelete,
} from './base.js';
import { refresh } from './dados.js';
import { renderDrawer, showTab } from './navegacao.js';
import { deleteSettlement, openExpense, renderRecurring, renderUncategorized } from './despesas.js';
import { renderBudget } from './orcamento.js';
import { currentList, renderShopping } from './compras.js';
import { renderWealth } from './patrimonio.js';
import { renderTasks } from './tarefas.js';
import { renderHome } from './inicio.js';

// ---------- desenho ----------
/** Título do topo: sempre o módulo; por baixo, o grupo ou a lista atual (toca para mudar). */
function setTitle(title, context = null) {
  const t = $('#group-title');
  fill(t, title ? el('span', { class: 't' }, title) : null, context ? el('span', { class: 'ctx' }, context) : null);
  t.classList.toggle('has-ctx', !!context);
  $('.topbar').hidden = !title;
}
export function render() {
  document.body.dataset.module = state.module; // cor do módulo no título e na barra de baixo
  const shop = state.module === 'shopping';
  const home = state.module === 'home';
  const tasks = state.module === 'tasks';
  $('#mod-finance').hidden = shop || home || tasks;
  $('#mod-shopping').hidden = !shop;
  $('#mod-home').hidden = !home;
  $('#mod-tasks').hidden = !tasks;
  const meals = shop && state.shopView === 'meals';
  $('#topbar-action').hidden = !shop || meals;
  $('#topbar-spacer').hidden = shop && !meals;
  $('#group-title').classList.toggle('nodrop', home || tasks || meals);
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
    setTitle('Compras', meals ? 'Refeições da semana' : currentList()?.name ?? 'Escolher lista');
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
  document.querySelector('#tab-expenses .filters').hidden = !monthly;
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
export const isMine = (e) => e.paid_by === state.user.id;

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
        row(label, sum(paid.filter((e) => e.split !== 'full')), 'Despesas divididas'),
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
  // com plano do ano: o que já gastaste do teu dinheiro pessoal do mês (as pessoais incluídas no orçamento não contam)
  const allowance = isDefaultGroup() ? Number(planAt(state.plan, monthIso(state.month))?.personal_each ?? 0) : 0;
  const ownSpend = sum(mine.filter((e) => !e.in_budget));
  $('#mine-sum').textContent = allowance ? `${fmt(ownSpend)} de ${fmt(allowance)} · só tu vês`
    : mine.length ? `${mine.length} ${mine.length === 1 ? 'despesa' : 'despesas'} · ${fmt(total)} · só tu vês` : 'Nenhuma neste período · só tu vês';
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
export function deleteExpense(e) {
  const msg = e.recurring_id ? `Apagaste «${e.description}» deste mês · a fixa continua` : `Apagaste «${e.description}»`;
  return deleteWithUndo('expenses', e, msg, () => refresh('finance'));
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
  document.querySelectorAll('[data-filter]').forEach((b) =>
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
document.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
  state.filter = b.dataset.filter;
  renderList();
}));
