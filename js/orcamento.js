import {
  $, amountToInput, cap, catName, el, extrasInMonth, fill, fmt, incomeInMonth, incomePerMonth, isArchived, isDefaultGroup, limitsAt, lsGet, lsSet,
  monthIso, parseAmount, planAt, sb, state,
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

/** Limites em vigor no mês visível: na Casa, os mensais e os anuais; nos grupos, os do período todo. */
function currentLimits() {
  const casa = isDefaultGroup();
  const all = limitsAt(state.budgetRows, casa ? monthIso(state.month) : '9999-12-01');
  const monthly = new Map(); const yearly = new Map();
  for (const [k, r] of all) (casa && r.period === 'year' ? yearly : monthly).set(k, r);
  return { monthly, yearly };
}

export function renderBudget() {
  const { monthly, yearly } = currentLimits();
  state.budgets = [...monthly.values()];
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
  const casa = isDefaultGroup();

  const rows = state.budgets
    .map((b) => ({ b, name: catName(b.category_id) ?? '?', spent: spentBy.get(b.category_id) ?? 0,
      fixed: fixedBy.get(b.category_id) ?? 0, limit: Number(b.amount) }))
    .map((r) => ({ ...r, ratio: r.spent / r.limit, expected: expectedRatio(r.fixed, r.limit, pace) }))
    .sort((x, y) => y.ratio - x.ratio);
  const totalLimit = rows.reduce((s, r) => s + r.limit, 0);
  const totalSpentBudgeted = rows.reduce((s, r) => s + r.spent, 0);
  const totalFixed = rows.reduce((s, r) => s + Math.min(r.fixed, r.limit), 0);
  const totalAll = counted.reduce((s, e) => s + Number(e.amount), 0);

  // Cartão do topo: gasto total, comparação e o dia a dia (limites mensais)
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
    el('p', { class: 'b-label' }, casa ? 'Gasto da casa no mês' : 'Gasto total do grupo'),
    el('p', { class: 'b-total' }, fmt(totalAll)),
    cmp ? el('p', { class: 'b-cmp' }, cmp) : null,
  ];
  if (rows.length) {
    const r = totalSpentBudgeted / totalLimit;
    const exp = expectedRatio(totalFixed, totalLimit, pace);
    const st = statusOf(r, exp, isCurrent);
    fill(head, ...topLines,
      el('p', { class: 'b-label b-gap' }, casa ? 'Dia a dia' : 'Orçamento',
        el('span', { class: 'b-of' }, ` ${fmt(totalSpentBudgeted)} de ${fmt(totalLimit)}`)),
      budgetBar(r, exp, st),
      // em palavras, não ao cêntimo: mostrar "quanto falta" com precisão faz gastar mais no fim do mês
      el('p', { class: `b-sub ${st === 'over' ? 'neg-text' : st === 'warn' ? 'warn-text' : ''}` }, paceWords(st, isCurrent, totalSpentBudgeted - totalLimit)));
  } else {
    fill(head, ...topLines,
      el('p', { class: 'b-sub' }, isArchived() ? 'Grupo arquivado.'
        : 'Ainda sem limites. Toca em + para definir o primeiro limite de uma categoria.'),
    );
  }
  $('#budget-period').textContent = isArchived() ? 'Grupo arquivado: só consulta.'
    : casa ? '' : 'Limites para o período todo do grupo.';
  $('#budget-period').hidden = !$('#budget-period').textContent;

  // Categorias com limite mensal
  const list = $('#budget-list');
  list.replaceChildren(...rows.map((r) => {
    const st = statusOf(r.ratio, r.expected, isCurrent);
    return el('li', isArchived() ? { class: `b-row ${st}` } : { class: `b-row ${st}`, onclick: () => openBudget(r.b) },
      el('div', { class: 'b-top' }, el('span', { class: 'b-name' }, r.name),
        el('span', { class: 'b-amt' }, fmt(r.spent), el('small', {}, ` de ${fmt(r.limit)}`))),
      budgetBar(r.ratio, r.expected, st),
      el('div', { class: 'b-note' }, paceWords(st, isCurrent, r.spent - r.limit)));
  }));
  list.hidden = rows.length === 0;

  // Gasto por categoria sem limite (inclui "por classificar"); as irregulares têm bloco próprio
  const withLimit = new Set([...monthly.keys(), ...yearly.keys()]);
  const free = [...spentBy.entries()].filter(([id]) => !withLimit.has(id))
    .sort((x, y) => y[1] - x[1]);
  $('#budget-free-title').hidden = free.length === 0 || rows.length === 0;
  $('#budget-empty').hidden = rows.length > 0 || free.length > 0;
  $('#budget-free').replaceChildren(...free.map(([id, v]) =>
    el('li', (isArchived() || id == null) ? { class: 'readonly' } : { onclick: () => openBudget(null, id) },
      el('div', { class: 'item-main' },
        el('div', { class: 'item-desc' }, id == null ? 'Por classificar' : catName(id) ?? '?'),
        id == null ? el('div', { class: 'item-meta' }, 'Classifica estas despesas em Movimentos') : null),
      el('div', { class: 'item-amount' }, fmt(v)))));

  renderIrregular(yearly);
  renderPlanRow();
  renderClose();
}

/** O ritmo em palavras. delta = gasto − limite. */
function paceWords(st, isCurrent, delta) {
  if (st === 'over') return isCurrent ? `Acima do limite em ${fmt(delta)}` : `Passou o limite em ${fmt(delta)}`;
  if (!isCurrent) return st === 'warn' ? 'Perto do limite' : 'Dentro do limite';
  return st === 'warn' ? 'Acima do ritmo' : 'Dentro do ritmo';
}

// ---------- irregulares: limite por ano ----------
const yearOf = () => state.month.getFullYear();
const casaId = () => state.groups.find((g) => g.is_default)?.id;
/** Gasto de um ano: numa categoria da Casa, ou (category = 'trips') nos grupos de viagem. */
function spentInYear(year, category, untilMonth = '9999-12-01') {
  const from = `${year}-01-01`; const to = `${year + 1}-01-01`;
  return state.monthSpend.filter((r) => r.month >= from && r.month < to && r.month <= untilMonth
    && (category === 'trips' ? r.group_id !== casaId() : r.group_id === casaId() && r.category_id === category))
    .reduce((s, r) => s + Number(r.total), 0);
}
function renderIrregular(yearly) {
  const block = $('#irregular-block');
  const p = planAt(state.plan, monthIso(state.month));
  const holidays = Number(p?.holidays_year ?? 0);
  if (!isDefaultGroup() || (!yearly.size && !holidays)) { block.hidden = true; return; }
  block.hidden = false;
  const y = yearOf();
  $('#irregular-title').textContent = `Irregulares · ${y}`;
  // a fração do ano decorrida serve de ritmo (até ao fim do mês visível)
  const pace = Math.min(1, (state.month.getMonth() + 1) / 12);
  const line = (name, spent, limit, onclick) => {
    const ratio = limit ? spent / limit : 0;
    const st = ratio > 1.0001 ? 'over' : ratio > pace + 0.15 ? 'warn' : 'ok';
    return el('li', isArchived() ? { class: `b-row ${st}` } : { class: `b-row ${st}`, onclick },
      el('div', { class: 'b-top' }, el('span', { class: 'b-name' }, name),
        el('span', { class: 'b-amt' }, fmt(spent), el('small', {}, ` de ${fmt(limit)}`))),
      budgetBar(Math.min(ratio, 1), null, st),
      el('div', { class: 'b-note' }, st === 'over' ? `Acima do previsto para o ano em ${fmt(spent - limit)}`
        : `Faltam ${fmt(limit - spent)} até ao fim do ano`));
  };
  const items = [...yearly.values()].map((b) => ({ b, name: catName(b.category_id) ?? '?',
    spent: spentInYear(y, b.category_id, monthIso(state.month)), limit: Number(b.amount) }))
    .sort((a, b2) => b2.spent / b2.limit - a.spent / a.limit)
    .map((r) => line(r.name, r.spent, r.limit, () => openBudget(r.b)));
  if (holidays) items.push(line('Férias (viagens)', spentInYear(y, 'trips', monthIso(state.month)), holidays, () => openPlan()));
  $('#irregular-list').replaceChildren(...items);
}

// ---------- plano do ano ----------
/** As contas do plano num mês: rendimento, fixas, dia a dia, irregulares, pessoal e o que sobra. */
export function planNumbers(month) {
  const p = planAt(state.plan, month);
  const limits = limitsAt(state.budgetRows.filter((b) => b.group_id === casaId()), month);
  const monthlyL = [...limits.values()].filter((b) => b.period !== 'year');
  const yearlyL = [...limits.values()].filter((b) => b.period === 'year');
  const fixedRows = state.recurring.filter((r) => r.active !== false && !r.personal);
  const fixed = fixedRows.reduce((s, r) => s + Number(r.amount), 0);
  // as fixas que caem numa categoria com limite mensal já estão nesse limite: não contar duas vezes
  const limitedCats = new Set(monthlyL.map((b) => b.category_id));
  const fixedInLimits = fixedRows.filter((r) => limitedCats.has(r.category_id)).reduce((s, r) => s + Number(r.amount), 0);
  const daily = Math.max(0, monthlyL.reduce((s, b) => s + Number(b.amount), 0) - fixedInLimits);
  const irregular = (yearlyL.reduce((s, b) => s + Number(b.amount), 0) + Number(p?.holidays_year ?? 0)) / 12;
  const personal = Number(p?.personal_each ?? 0) * Math.max(state.members.length, 1);
  const income = incomePerMonth(p, state.extras);
  return { p, income, fixed, daily, irregular, personal, rest: income - fixed - daily - irregular - personal };
}

function renderPlanRow() {
  const block = $('#plan-block');
  if (!isDefaultGroup() || isArchived()) { block.hidden = true; return; }
  block.hidden = false;
  const n = planNumbers(monthIso(state.month));
  $('#plan-title').textContent = `Plano de ${yearOf()}`;
  $('#plan-sum').textContent = !n.p || !n.income ? 'Rendimento, irregulares e o que sobra para poupar'
    : n.rest >= 0 ? `Sobram ${fmt(n.rest)} por mês para poupar` : `Faltam ${fmt(-n.rest)} por mês: o plano gasta mais do que entra`;
}

const planForm = $('#plan-form');
let planPayments = 14;
function drawPayments() {
  $('#plan-payments').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.n) === planPayments)));
  $('#plan-months').hidden = planPayments !== 14;
}
// meses dos subsídios (com 14 meses)
const MONTHS = Array.from({ length: 12 }, (_, i) => cap(new Intl.DateTimeFormat('pt-PT', { month: 'long' }).format(new Date(2027, i, 1))));
['holiday_month', 'xmas_month'].forEach((k) => {
  fill(planForm.elements[k], ...MONTHS.map((name, i) => el('option', { value: String(i + 1) }, name)));
  planForm.elements[k].addEventListener('change', drawPlanSplit);
});
$('#plan-payments').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-n]'); if (!b) return;
  planPayments = Number(b.dataset.n); drawPayments(); drawPlanSplit();
});
/** Barra com a divisão do rendimento, atualizada enquanto se escreve. */
function drawPlanSplit() {
  const f = planForm.elements;
  const draft = { income_monthly: parseAmount(f.income_monthly.value) || 0, income_payments: planPayments,
    holiday_month: Number(f.holiday_month.value), xmas_month: Number(f.xmas_month.value),
    income_extras: Number(planAt(state.plan, monthIso(new Date()))?.income_extras ?? 0), personal_each: parseAmount(f.personal_each.value) || 0,
    holidays_year: parseAmount(f.holidays_year.value) || 0, valid_from: '0000-01-01' };
  const saved = state.plan; state.plan = [draft];
  const n = planNumbers(monthIso(new Date()));
  state.plan = saved;
  const box = $('#plan-split');
  if (!n.income) { fill(box, el('p', { class: 'hint' }, 'Com o rendimento, a app mostra quanto sobra por mês para poupar.')); return; }
  const parts = [['Fixas', n.fixed, 'fixed'], ['Dia a dia', n.daily, 'daily'], ['Irregulares', n.irregular, 'irregular'],
    ['Pessoal', n.personal, 'personal'], ['Para poupar', Math.max(n.rest, 0), 'save']];
  const total = Math.max(n.income, parts.reduce((s, x) => s + x[1], 0) - Math.max(n.rest, 0));
  const bar = el('div', { class: 'split-bar', role: 'img', 'aria-label': 'Divisão do rendimento por mês' },
    ...parts.filter((x) => x[1] > 0).map(([, v, cls]) => { const i = el('i', { class: cls }); i.style.width = `${(v / total) * 100}%`; return i; }));
  fill(box,
    el('p', { class: 'split-income' }, `${fmt(n.income)} por mês`, el('small', {}, planPayments === 14 ? ' · com subsídios repartidos pelo ano' : '')),
    bar,
    el('ul', { class: 'split-legend' }, ...parts.map(([label, v, cls]) =>
      el('li', {}, el('span', { class: `dot ${cls}` }), label, el('b', {}, fmt(v))))),
    n.rest < 0 ? el('p', { class: 'neg-text' }, `O plano gasta mais ${fmt(-n.rest)} por mês do que entra.`) : null,
    // a média esconde que nos meses normais entra menos: dizê-lo, para o mês a mês bater com o banco
    planPayments === 14 && draft.income_monthly ? el('p', { class: 'hint' },
      `Nos meses normais entram ${fmt(draft.income_monthly)}; em ${MONTHS[draft.holiday_month - 1].toLowerCase()}`
      + ` e ${MONTHS[draft.xmas_month - 1].toLowerCase()} entram mais ${fmt(draft.income_monthly)} cada.`
      + (state.extras.some((e) => e.kind === 'certain' && e.active !== false) ? ' A isto juntam-se as entradas extra certas, nos meses delas.' : '')
      + ' É com os subsídios que se pagam as irregulares e se reforça a poupança.') : null);
}
['income_monthly', 'personal_each', 'holidays_year'].forEach((k) => planForm.elements[k].addEventListener('input', drawPlanSplit));

export function openPlan() {
  const month = monthIso(new Date());
  const p = planAt(state.plan, month);
  planForm.reset();
  $('#plan-error').textContent = '';
  $('#plan-sheet-title').textContent = `Plano de ${new Date().getFullYear()}`;
  const f = planForm.elements;
  f.income_monthly.value = p ? amountToInput(p.income_monthly) : '';
  f.personal_each.value = p && Number(p.personal_each) ? amountToInput(p.personal_each) : '';
  f.holidays_year.value = p && Number(p.holidays_year) ? amountToInput(p.holidays_year) : '';
  planPayments = p ? Number(p.income_payments) : 14;
  f.holiday_month.value = String(p?.holiday_month ?? 6);
  f.xmas_month.value = String(p?.xmas_month ?? 11);
  drawPayments();
  drawPlanIrregular();
  drawPlanExtras();
  drawPlanSplit();
  if (!$('#plan-sheet').open) $('#plan-sheet').showModal();
}
function drawPlanIrregular() {
  const casa = casaId();
  const rows = casa ? [...limitsAt(state.budgetRows.filter((b) => b.group_id === casa), monthIso(new Date())).values()]
    .filter((b) => b.period === 'year') : [];
  const y = new Date().getFullYear();
  fill($('#plan-irregular'), ...rows.map((b) => el('li', { onclick: () => openBudget(b) },
    el('div', { class: 'item-main' }, el('div', { class: 'item-desc' }, catName(b.category_id) ?? '?'),
      el('div', { class: 'item-meta' }, `Gasto nos últimos 12 meses: ${fmt(last12(b.category_id))}`)),
    el('div', { class: 'item-amount' }, fmt(b.amount)))),
  rows.length ? null : el('li', { class: 'readonly' }, el('div', { class: 'item-meta' },
    `Ex.: Prendas e festas, Carro (IUC, seguro, revisão), Saúde. Ficam com um limite para ${y}.`)));
}
const last12 = (cat) => state.monthSpend.filter((r) => r.group_id === casaId() && r.category_id === cat)
  .reduce((s, r) => s + Number(r.total), 0);
$('#plan-add-irregular').addEventListener('click', () => openBudget(null, null, 'year'));
$('#plan-open').addEventListener('click', () => openPlan());

planForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = planForm.elements;
  const num = (k) => (f[k].value.trim() ? parseAmount(f[k].value) : 0);
  const row = { group_id: casaId(), valid_from: monthIso(new Date()), income_monthly: num('income_monthly'),
    income_payments: planPayments, personal_each: num('personal_each'),
    holiday_month: Number(f.holiday_month.value), xmas_month: Number(f.xmas_month.value),
    holidays_year: num('holidays_year') };
  if (['income_monthly', 'personal_each', 'holidays_year'].some((k) => !(row[k] >= 0))) {
    $('#plan-error').textContent = 'Há um valor inválido.'; return;
  }
  const { error } = await sb.from('budget_plan').upsert(row, { onConflict: 'group_id,valid_from' });
  if (error) { $('#plan-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  $('#plan-sheet').close();
  refresh('plan');
});

// ---------- fecho do mês e rever limites ----------
const closeKey = (m) => `closeSeen:${m}`;
/** O mês anterior ao corrente, em texto (2027-03-01). */
const prevMonth = () => { const d = new Date(); return monthIso(new Date(d.getFullYear(), d.getMonth() - 1, 1)); };
const monthName = (iso) => new Intl.DateTimeFormat('pt-PT', { month: 'long' }).format(new Date(`${iso}T12:00:00`));

function renderClose() {
  const card = $('#close-card');
  const now = new Date();
  const pm = prevMonth();
  const casaRows = state.monthSpend.filter((r) => r.group_id === casaId() && r.month === pm);
  // só na Casa, no mês corrente, na primeira semana, se o mês anterior tem registos e ainda não foi visto
  if (!isDefaultGroup() || monthIso(state.month) !== monthIso(now) || now.getDate() > 7 || !casaRows.length || lsGet(closeKey(pm))) {
    card.hidden = true; return;
  }
  const limits = limitsAt(state.budgetRows, pm);
  const monthlyL = [...limits.values()].filter((b) => b.period !== 'year');
  const yearlyCats = new Set([...limits.values()].filter((b) => b.period === 'year').map((b) => b.category_id));
  const byCat = new Map(casaRows.map((r) => [r.category_id, r]));
  const fixed = casaRows.reduce((s, r) => s + Number(r.fixed), 0);
  const irregular = casaRows.filter((r) => yearlyCats.has(r.category_id)).reduce((s, r) => s + Number(r.total), 0)
    + state.monthSpend.filter((r) => r.group_id !== casaId() && r.month === pm).reduce((s, r) => s + Number(r.total), 0);
  const total = casaRows.reduce((s, r) => s + Number(r.total), 0);
  const limitedCats = new Set(monthlyL.map((b) => b.category_id));
  const inLimits = casaRows.filter((r) => limitedCats.has(r.category_id)).reduce((s, r) => s + Number(r.total), 0);
  const noLimit = casaRows.filter((r) => !limitedCats.has(r.category_id) && !yearlyCats.has(r.category_id))
    .reduce((s, r) => s + Number(r.total) - Number(r.fixed), 0);
  const dailyLimit = monthlyL.reduce((s, b) => s + Number(b.amount), 0);
  const over = monthlyL.map((b) => ({ b, spent: Number(byCat.get(b.category_id)?.total ?? 0) }))
    .filter((x) => x.spent > Number(x.b.amount) + 0.004).sort((a, b) => (b.spent - b.b.amount) - (a.spent - a.b.amount));
  const n = planNumbers(pm);
  const trips = state.monthSpend.filter((r) => r.group_id !== casaId() && r.month === pm).reduce((s, r) => s + Number(r.total), 0);
  const cameIn = incomeInMonth(n.p, pm, state.extras, state.receipts); // o que entrou de facto: subsídio e entradas extra do mês
  const extraIn = extrasInMonth(pm, state.extras, state.receipts);
  const saved = n.income ? cameIn - total - trips - n.personal : null;
  const plannedRest = cameIn - n.fixed - n.daily - n.irregular - n.personal;
  card.hidden = false;
  fill(card,
    el('div', { class: 'close-top' }, el('p', { class: 'b-label' }, `${cap(monthName(pm))} fechado`),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fechar', onclick: () => { lsSet(closeKey(pm), '1'); renderClose(); } }, '×')),
    saved != null
      ? el('p', { class: 'b-total' }, `${saved >= 0 ? '+' : '−'} ${fmt(Math.abs(saved))}`, el('small', {}, saved >= 0 ? ' para poupar' : ' acima do rendimento'))
      : el('p', { class: 'b-total' }, fmt(total), el('small', {}, ' gastos da casa')),
    saved != null ? el('p', { class: 'b-sub' }, `Entraram ${fmt(cameIn)}${extraIn ? ` (com ${fmt(extraIn)} de entradas extra)` : ''}`
      + ` · o plano previa sobrar ${fmt(plannedRest)}`) : null,
    ...pendingVariable(pm),
    el('ul', { class: 'close-lines' },
      dailyLimit ? el('li', {}, el('span', {}, 'Categorias com limite'), el('span', {}, `${fmt(inLimits)} de ${fmt(dailyLimit)}`)) : null,
      noLimit ? el('li', {}, el('span', {}, 'Sem limite'), el('span', {}, fmt(noLimit))) : null,
      fixed ? el('li', {}, el('span', {}, 'Fixas'), el('span', {}, fmt(fixed))) : null,
      irregular ? el('li', {}, el('span', {}, 'Irregulares e viagens'), el('span', {}, fmt(irregular))) : null,
      ...over.slice(0, 3).map((x) => el('li', {}, el('span', {}, catName(x.b.category_id) ?? '?'),
        el('span', { class: 'neg-text' }, `${fmt(x.spent)} de ${fmt(x.b.amount)}`)))),
    el('button', { class: 'btn primary block-btn', type: 'button', onclick: () => openReview() }, 'Rever limites'));
}
const ceil10 = (v) => Math.ceil(v / 10) * 10;

/**
 * Sugestões de limites mensais a partir do que gastaram de facto (média dos últimos meses completos,
 * até 3; o primeiro mês de registos fica de fora por estar incompleto).
 *  subir: passaram o limite na maioria dos meses · descer: ficaram >15% abaixo em todos
 *  criar: categoria sem limite com gasto em todos os meses (média ≥ 20 €) · manter: o resto
 */
export function limitSuggestions() {
  const casa = casaId();
  const cur = monthIso(new Date());
  const months = [...new Set(state.monthSpend.filter((r) => r.group_id === casa).map((r) => r.month))].sort();
  let base = months.filter((m) => m < cur);          // meses completos
  if (base.length > 1) base = base.slice(1);          // o primeiro mês de registos está incompleto
  base = base.slice(-3);
  if (!base.length) return { base, items: [] };
  const limits = limitsAt(state.budgetRows.filter((b) => b.group_id === casa), cur);
  const yearlyCats = new Set([...limits.values()].filter((b) => b.period === 'year').map((b) => b.category_id));
  const cats = new Set([...[...limits.values()].filter((b) => b.period !== 'year').map((b) => b.category_id),
    ...state.monthSpend.filter((r) => r.group_id === casa && base.includes(r.month) && r.category_id && !yearlyCats.has(r.category_id)).map((r) => r.category_id)]);
  const items = [...cats].map((cat) => {
    const totals = base.map((m) => Number(state.monthSpend.find((r) => r.group_id === casa && r.month === m && r.category_id === cat)?.total ?? 0));
    const mean = totals.reduce((s, v) => s + v, 0) / totals.length;
    const lim = limits.get(cat);
    const L = lim && lim.period !== 'year' ? Number(lim.amount) : null;
    let kind = 'keep'; let value = L;
    if (L != null) {
      const overN = totals.filter((t) => t > L + 0.004).length;
      if (overN > totals.length / 2) { kind = 'up'; value = Math.max(ceil10(mean), ceil10(L + 1)); }
      else if (totals.every((t) => t < 0.85 * L) && ceil10(mean) < L) { kind = 'down'; value = Math.max(ceil10(mean), 10); }
    } else if (totals.every((t) => t > 0) && mean >= 20) { kind = 'new'; value = ceil10(mean); }
    else return null;
    return { cat, name: catName(cat) ?? '?', mean, last: totals[totals.length - 1], L, kind, value };
  }).filter(Boolean).sort((a, b) => ({ up: 0, down: 1, new: 2, keep: 3 })[a.kind] - ({ up: 0, down: 1, new: 2, keep: 3 })[b.kind]
    || a.name.localeCompare(b.name));
  return { base, items };
}

const KIND = { up: 'subir', down: 'descer', new: 'criar limite', keep: 'manter' };
export function openReview() {
  const { base, items } = limitSuggestions();
  $('#review-error').textContent = '';
  const names = base.map((m) => monthName(m));
  $('#review-basis').textContent = !base.length
    ? 'Ainda não há um mês completo de registos. As sugestões aparecem a partir do primeiro mês completo.'
    : `Com base na média de ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`}`
      + ` (${base.length === 1 ? '1 mês completo' : `${base.length} meses completos`}). Os novos limites valem a partir deste mês.`;
  fill($('#review-list'), ...items.map((x) => {
    const on = x.kind !== 'keep';
    return el('li', { class: 'review-row', 'data-cat': x.cat, 'data-kind': x.kind },
      el('label', { class: 'review-check' }, Object.assign(el('input', { type: 'checkbox', 'aria-label': `Aplicar a ${x.name}` }), { checked: on })),
      el('div', { class: 'item-main' },
        el('div', { class: 'item-desc' }, x.name, el('span', { class: `pill ${x.kind}` }, KIND[x.kind])),
        el('div', { class: 'item-meta' }, `${x.L != null ? `${fmt(x.L)} → ` : 'sem limite → '}`,
          el('input', { class: 'review-value', inputmode: 'decimal', value: amountToInput(x.value ?? x.mean), 'aria-label': `Novo limite de ${x.name}` }),
          ` · média ${fmt(x.mean)}`)));
  }));
  $('#review-apply').hidden = !items.length;
  if (!$('#review-sheet').open) $('#review-sheet').showModal();
}
$('#review-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const cur = monthIso(new Date());
  const rows = [...$('#review-list').querySelectorAll('.review-row')]
    .filter((li) => li.querySelector('input[type=checkbox]').checked)
    .map((li) => ({ group_id: casaId(), category_id: li.dataset.cat, period: 'month', valid_from: cur,
      amount: parseAmount(li.querySelector('.review-value').value) }));
  if (rows.some((r) => !(r.amount > 0))) { $('#review-error').textContent = 'Há um valor inválido.'; return; }
  if (rows.length) {
    const { error } = await sb.from('budgets').upsert(rows, { onConflict: 'group_id,category_id,valid_from' });
    if (error) { $('#review-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  }
  lsSet(closeKey(prevMonth()), '1');
  $('#review-sheet').close();
  refresh('finance');
});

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
let budPeriod = 'month';
const budCat = categoryPicker($('#budget-cats'), { onPick: (id) => {
  const { monthly, yearly } = currentLimits();
  const existing = monthly.get(id) ?? yearly.get(id);
  if (existing && existing !== state.editingBudget) { openBudget(existing); }
} });
function drawPeriod() {
  const casa = isDefaultGroup();
  $('#budget-period-seg').hidden = !casa;
  $('#budget-period-seg').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.period === budPeriod)));
  const y = new Date().getFullYear();
  $('#budget-amount-label').firstChild.textContent = !casa ? 'Limite para o grupo (€)'
    : budPeriod === 'year' ? `Limite para ${y} (€)` : 'Limite mensal (€)';
  $('#budget-hint').textContent = !casa ? ''
    : budPeriod === 'year' ? 'Para despesas que caem em poucos meses (IUC, seguros, prendas). Não estragam o mês em que caem.'
      : `Vale a partir de ${new Intl.DateTimeFormat('pt-PT', { month: 'long' }).format(new Date())}; os meses anteriores ficam como estavam.`;
}
$('#budget-period-seg').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-period]'); if (!b) return;
  budPeriod = b.dataset.period; drawPeriod();
});
export function openBudget(b = null, categoryId = null, period = null) {
  state.editingBudget = b;
  budForm.reset();
  $('#budget-error').textContent = '';
  budPeriod = b?.period ?? period ?? 'month';
  $('#budget-title').textContent = b ? `Limite: ${catName(b.category_id) ?? ''}` : 'Definir limite';
  $('#budget-cat-field').hidden = !!b;
  $('#budget-delete').hidden = !b;
  budCat.set(b?.category_id ?? categoryId ?? null);
  budForm.elements.amount.value = b ? amountToInput(b.amount) : '';
  drawPeriod();
  if (!$('#budget-sheet').open) $('#budget-sheet').showModal();
  if (b || categoryId) budForm.elements.amount.focus();
}

/** Guarda um limite "a partir deste mês" (na Casa) — o histórico dos meses anteriores não muda. */
async function saveLimit(category_id, amount, period) {
  return sb.from('budgets').upsert({ group_id: state.groupId, category_id, amount, period, valid_from: monthIso(new Date()) },
    { onConflict: 'group_id,category_id,valid_from' });
}
async function afterLimit() {
  $('#budget-sheet').close();
  await refresh('finance');
  if ($('#plan-sheet').open) { drawPlanIrregular(); drawPlanSplit(); }
}

budForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const amount = parseAmount(budForm.elements.amount.value);
  const category_id = state.editingBudget?.category_id ?? budCat.get();
  if (!category_id) { $('#budget-error').textContent = 'Escolhe uma categoria.'; return; }
  if (!(amount > 0)) { $('#budget-error').textContent = 'Valor inválido.'; return; }
  const { error } = await saveLimit(category_id, amount, isDefaultGroup() ? budPeriod : 'month');
  if (error) { $('#budget-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  afterLimit();
});

$('#budget-delete').addEventListener('click', async () => {
  const b = state.editingBudget;
  if (!b || !confirm(`Remover o limite de ${catName(b.category_id)}? Os meses anteriores ficam como estavam.`)) return;
  // 0 = sem limite a partir deste mês
  const { error } = await saveLimit(b.category_id, 0, b.period ?? 'month');
  if (error) { $('#budget-error').textContent = `Não foi possível remover. ${error.message}`; return; }
  afterLimit();
});

// ---------- entradas extra ----------
const SHORT = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat('pt-PT', { month: 'short' }).format(new Date(2027, i, 1)).replace('.', ''));
const monthsLabel = (e) => (e.months ?? []).map((x) => SHORT[Number(x.m) - 1]).join(', ');
function drawPlanExtras() {
  const list = state.extras.filter((e) => e.active !== false);
  const y = new Date().getFullYear();
  fill($('#plan-extras'), ...list.map((e) => {
    const got = state.receipts.filter((r) => r.extra_id === e.id && r.month.startsWith(String(y))).reduce((s2, r) => s2 + Number(r.amount), 0);
    return el('li', { onclick: () => openExtra(e) },
      el('div', { class: 'item-main' },
        el('div', { class: 'item-desc' }, e.name, el('span', { class: `pill ${e.kind === 'certain' ? 'down' : 'keep'}` }, e.kind === 'certain' ? 'certa' : 'variável')),
        el('div', { class: 'item-meta' }, e.kind === 'certain' ? monthsLabel(e)
          : got ? `Recebido em ${y}: ${fmt(got)} · não conta no plano` : `${monthsLabel(e) ? `${monthsLabel(e)} · ` : ''}quando entrar · não conta no plano`)),
      el('div', { class: 'item-amount' }, e.kind === 'certain' ? fmt(e.annual_amount) : '—'));
  }),
  list.length ? null : el('li', { class: 'readonly' }, el('div', { class: 'item-meta' },
    'Prémios, rendas… As certas contam no plano; as variáveis registam-se quando entram.')));
}
$('#plan-add-extra').addEventListener('click', () => openExtra());

const extraForm = $('#extra-form');
let extraKind = 'certain';
let extraMonths = new Map(); // mês (1–12) → %
function drawExtraKind() {
  $('#extra-kind').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === extraKind)));
  const certain = extraKind === 'certain';
  $('#extra-amount-field').hidden = !certain;
  $('#extra-kind-hint').textContent = certain
    ? 'Valor conhecido (ex.: no contrato). Conta no plano e, no fecho, no mês em que entra.'
    : 'Não se sabe o valor nem se vem. Não conta no plano: regista-se o que entrou quando chegar.';
  $('#extra-months-label').textContent = certain ? 'Meses em que entra e % de cada um' : 'Meses em que costuma entrar (para lembrar no fecho)';
  $('#extra-receive').hidden = certain || !state.editingExtra;
  drawExtraMonths();
}
$('#extra-kind').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-kind]'); if (!b) return;
  extraKind = b.dataset.kind; drawExtraKind();
});
function drawExtraMonths() {
  const certain = extraKind === 'certain';
  fill($('#extra-months'), ...SHORT.map((name, i) => {
    const m = i + 1; const on = extraMonths.has(m);
    const cell = el('div', { class: `month-cell${on ? ' on' : ''}` },
      el('button', { type: 'button', 'aria-pressed': String(on), onclick: () => {
        if (on) extraMonths.delete(m); else extraMonths.set(m, '');
        if (certain) spreadEven();
        drawExtraMonths();
      } }, cap(name)));
    if (on && certain) {
      const inp = el('input', { inputmode: 'decimal', value: String(extraMonths.get(m)).replace('.', ','), 'aria-label': `% em ${name}` });
      inp.addEventListener('input', () => { extraMonths.set(m, inp.value); drawExtraSum(); });
      cell.append(inp, el('span', { class: 'pct' }, '%'));
    }
    return cell;
  }));
  drawExtraSum();
}
/** Ao escolher meses, reparte 100% por igual (depois ajustam-se à mão). */
function spreadEven() {
  const n = extraMonths.size; if (!n) return;
  const each = Math.floor((100 / n) * 100) / 100;
  [...extraMonths.keys()].forEach((m, i) => extraMonths.set(m, String(i === n - 1 ? Math.round((100 - each * (n - 1)) * 100) / 100 : each)));
}
const pctSum = () => [...extraMonths.values()].reduce((s2, v) => s2 + (parseAmount(String(v)) || 0), 0);
function drawExtraSum() {
  const el2 = $('#extra-sum');
  if (extraKind !== 'certain' || !extraMonths.size) { el2.textContent = ''; return; }
  const sum = pctSum();
  const amount = parseAmount(extraForm.elements.annual_amount.value) || 0;
  const ok = Math.abs(sum - 100) < 0.05;
  el2.className = `hint${ok ? '' : ' neg-text'}`;
  el2.textContent = ok
    ? `Soma 100%${amount ? ' · ' + [...extraMonths.entries()].sort((a, b) => a[0] - b[0])
      .map(([m, v]) => `${SHORT[m - 1]}: ${fmt((amount * (parseAmount(String(v)) || 0)) / 100)}`).join(' · ') : ''}`
    : `Soma ${String(Math.round(sum * 100) / 100).replace('.', ',')}% · tem de dar 100%`;
}
extraForm.elements.annual_amount.addEventListener('input', drawExtraSum);

export function openExtra(e = null) {
  state.editingExtra = e;
  extraForm.reset();
  $('#extra-error').textContent = '';
  $('#extra-title').textContent = e ? e.name : 'Entrada extra';
  extraKind = e?.kind ?? 'certain';
  extraMonths = new Map((e?.months ?? []).map((x) => [Number(x.m), String(x.pct ?? '')]));
  extraForm.elements.name.value = e?.name ?? '';
  extraForm.elements.annual_amount.value = e && Number(e.annual_amount) ? amountToInput(e.annual_amount) : '';
  $('#extra-delete').hidden = !e;
  // registar o valor recebido: este mês e os 11 anteriores
  const now = new Date();
  fill(extraForm.elements.received_month, ...Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return el('option', { value: monthIso(d) }, cap(new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(d)));
  }));
  drawReceipts();
  drawExtraKind();
  if (!$('#extra-sheet').open) $('#extra-sheet').showModal();
}
function drawReceipts() {
  const e = state.editingExtra;
  const rows = e ? state.receipts.filter((r) => r.extra_id === e.id).sort((a, b) => b.month.localeCompare(a.month)) : [];
  fill($('#extra-receipts'), ...rows.map((r) => el('li', { class: 'readonly' },
    el('div', { class: 'item-main' }, el('div', { class: 'item-desc' },
      cap(new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(new Date(`${r.month}T12:00:00`))))),
    el('div', { class: 'item-amount' }, fmt(r.amount)),
    el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Apagar este registo', onclick: async () => {
      const { error } = await sb.from('income_receipts').delete().eq('id', r.id);
      if (error) { $('#extra-error').textContent = error.message; return; }
      await refresh('plan'); drawReceipts(); drawPlanExtras();
    } }, '×'))));
}
$('#extra-receive-btn').addEventListener('click', async () => {
  const amount = parseAmount(extraForm.elements.received.value);
  if (!(amount > 0)) { $('#extra-error').textContent = 'Valor recebido inválido.'; return; }
  const { error } = await sb.from('income_receipts').insert({ group_id: casaId(), extra_id: state.editingExtra.id,
    month: extraForm.elements.received_month.value, amount });
  if (error) { $('#extra-error').textContent = `Não foi possível registar. ${error.message}`; return; }
  extraForm.elements.received.value = '';
  $('#extra-error').textContent = '';
  await refresh('plan'); drawReceipts(); drawPlanExtras(); drawPlanSplit();
});

extraForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = extraForm.elements.name.value.trim();
  const certain = extraKind === 'certain';
  const annual = certain ? parseAmount(extraForm.elements.annual_amount.value) : 0;
  if (!name) { $('#extra-error').textContent = 'Dá um nome à entrada.'; return; }
  if (certain && !(annual > 0)) { $('#extra-error').textContent = 'Indica o valor por ano.'; return; }
  if (certain && !extraMonths.size) { $('#extra-error').textContent = 'Escolhe os meses em que entra.'; return; }
  if (certain && Math.abs(pctSum() - 100) >= 0.05) { $('#extra-error').textContent = 'As percentagens têm de somar 100%.'; return; }
  const months = [...extraMonths.entries()].sort((a, b) => a[0] - b[0])
    .map(([m, v]) => ({ m, pct: certain ? parseAmount(String(v)) || 0 : null }));
  const row = { group_id: casaId(), name, kind: extraKind, annual_amount: annual, months };
  const { error } = state.editingExtra
    ? await sb.from('income_extras').update(row).eq('id', state.editingExtra.id)
    : await sb.from('income_extras').insert(row);
  if (error) { $('#extra-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  $('#extra-sheet').close();
  await refresh('plan');
  if ($('#plan-sheet').open) { drawPlanExtras(); drawPlanSplit(); }
});
$('#extra-delete').addEventListener('click', async () => {
  const e = state.editingExtra;
  if (!e || !confirm(`Apagar a entrada «${e.name}»? Os valores já registados ficam nos meses em que entraram.`)) return;
  const { error } = await sb.from('income_extras').update({ active: false }).eq('id', e.id);
  if (error) { $('#extra-error').textContent = error.message; return; }
  $('#extra-sheet').close();
  await refresh('plan');
  if ($('#plan-sheet').open) { drawPlanExtras(); drawPlanSplit(); }
});

/** No fecho: entradas variáveis que costumam chegar nesse mês e ainda não foram registadas. */
function pendingVariable(month) {
  const m = Number(month.slice(5, 7));
  return state.extras.filter((e) => e.active !== false && e.kind === 'variable'
    && (e.months ?? []).some((x) => Number(x.m) === m)
    && !state.receipts.some((r) => r.extra_id === e.id && r.month === month))
    .map((e) => el('button', { type: 'button', class: 'close-extra', onclick: () => openExtra(e) },
      el('span', {}, e.name), el('span', { class: 'pill keep' }, 'chegou? registar')));
}
