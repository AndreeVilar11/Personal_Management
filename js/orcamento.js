import {
  $, amountToInput, catName, el, fill, fmt, isArchived, isDefaultGroup, parseAmount, sb, state,
} from './base.js';
import { refresh } from './dados.js';
import { categoryPicker } from './despesas.js';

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

export function renderBudget() {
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
export function expectedRatio(fixed, limit, pace) {
  if (pace == null) return null;
  const f = Math.min(fixed, limit);
  return (f + (limit - f) * pace) / limit;
}

export function statusOf(ratio, pace, isCurrent) {
  if (ratio > 1.0001) return 'over';
  if (isCurrent ? ratio > pace + 0.05 : ratio >= 0.8) return 'warn';
  return 'ok';
}

export function budgetBar(ratio, pace, st) {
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
export function openBudget(b = null, categoryId = null) {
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
