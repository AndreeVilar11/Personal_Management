import { $, cap, el, fill, fmt, isoDate, limitsAt, lsSet, me, myBalance, other, sb, state } from './base.js';
import { refresh } from './dados.js';
import { setModule } from './navegacao.js';
import { render } from './financas.js';
import { openExpense } from './despesas.js';
import { budgetBar, expectedRatio, statusOf } from './orcamento.js';
import { selectList, setShopView } from './compras.js';
import { todayMeals } from './refeicoes.js';
import { assetsMissingThisMonth, fmt0, goalRow, openBalances, openGoal } from './patrimonio.js';
import { myDueTasks, openTask, taskRow } from './tarefas.js';

// ---------- início ----------
export async function loadHome() {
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
  const limits = limitsAt(b.data ?? [], start); // limites em vigor este mês; os anuais não entram no mês
  state.home = { budgets: [...limits.values()].filter((x) => x.period !== 'year'), expenses: e.data ?? [] };
}

function goFinance({ tab = 'expenses' } = {}) {
  const casa = state.groups.find((g) => g.is_default);
  if (casa) { state.groupId = casa.id; lsSet('groupId', casa.id); }
  const now = new Date(); state.month = new Date(now.getFullYear(), now.getMonth(), 1);
  state.tab = tab;
  state.module = 'finance'; lsSet('module', 'finance');
  return refresh('finance');
}

const MODULE_ICON = {
  fin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/></svg>',
  shop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h2l2.4 11h10.2L20 8H7"/><circle cx="10" cy="20" r="1.2"/><circle cx="17" cy="20" r="1.2"/></svg>',
  goal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>',
  task: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l4 4 10-10"/></svg>',
};
function iconEl(k) { const s = el('span', { class: `ic c-${k}` }); s.innerHTML = MODULE_ICON[k]; return s; }
document.querySelectorAll('[data-icon]').forEach((s) => { s.innerHTML = MODULE_ICON[s.dataset.icon]; });

export function renderHome() {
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

  // Refeições de hoje: só aparece depois de começarem a planear
  const tm = todayMeals();
  $('#home-meals').hidden = tm.length === 0 && state.dishes.length === 0;
  tile($('#home-meals'), () => setShopView('meals'),
    lab('shop', 'Refeições de hoje'),
    ...(tm.length ? tm.map((m) => el('div', { class: 'meal-today' }, el('small', {}, m.label), el('span', {}, m.dish.name)))
      : [el('div', { class: 'sub' }, 'Nada planeado · toca para planear')]));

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
  state.shopView = 'list'; lsSet('shopView', 'list');
  render();
  $('#shop-input').focus();
});
