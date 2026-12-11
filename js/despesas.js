import {
  $, amountToInput, catName, deleteWithUndo, el, fill, fmt, isDefaultGroup, isoDate, me, nameOf, normDesc,
  other, parseAmount, sb, state, swipeToDelete, toast, today,
} from './base.js';
import { clearQueued, isNetworkError, lastQueued, queueExpense, refresh } from './dados.js';
import { deleteExpense } from './financas.js';
import { openBudget } from './orcamento.js';
import { openAsset } from './patrimonio.js';

// o "€" fica colado ao valor: o campo cresce com o que se escreve
function fitAmount() {
  const i = expForm.elements.amount;
  // mede o texto com um espelho invisível com a mesma letra do campo, para o "€" ficar logo a seguir ao número
  const cs = getComputedStyle(i);
  const m = (fitAmount.m ??= Object.assign(document.createElement('span'), { ariaHidden: 'true' }));
  Object.assign(m.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', left: '-9999px', top: '0',
    fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, letterSpacing: cs.letterSpacing,
    fontVariantNumeric: cs.fontVariantNumeric });
  m.textContent = i.value || i.placeholder || '0';
  if (!m.isConnected) document.body.append(m);
  i.style.width = `${Math.ceil(m.getBoundingClientRect().width) + 2}px`;
}

// ---------- sugestões ao escrever a descrição da despesa ----------
const kindLabel = (e) => e.personal ? 'pessoal' : e.joint ? 'conjunta' : e.split === 'full' ? 'deve tudo' : 'dividido';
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

export function renderRecurring() {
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

// ---------- categorias ----------
function orderedCategories() {
  return state.categories.filter((c) => c.active).sort((x, y) => {
    if (x.name === 'Outros') return 1;
    if (y.name === 'Outros') return -1;
    return (state.usage.get(y.id) ?? 0) - (state.usage.get(x.id) ?? 0) || x.sort - y.sort;
  });
}

/** Desenha os botões de categoria num formulário; devolve funções get/set. */
export function categoryPicker(container, { onPick } = {}) {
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

export function renderUncategorized() {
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
export const expForm = $('#expense-form');
expForm.elements.amount.addEventListener('input', () => fitAmount());
let catTouched = false; // o utilizador escolheu à mão → não sobrepor com sugestão
export function setCatTouched(on) { catTouched = on; }
export const expCat = categoryPicker($('#expense-cats'), {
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
// Uma só fila: Dividido · Deve tudo · Conjunta · Pessoal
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

export function openExpense(e = null, defaultKind = 'split') {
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
  clearQueued();
  refresh('finance');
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
  refresh('finance');
});

export async function deleteSettlement(s) {
  await deleteWithUndo('settlements', s, `Apagaste o acerto de ${fmt(s.amount)}`, () => refresh('finance'));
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
export function openRecurring(r = null) {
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
  refresh('finance');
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
  await refresh('finance');
  toast(`Apagaste a fixa «${r.description}» · as já lançadas ficam`, async () => {
    const { error: e2 } = await sb.from('recurring_expenses').insert(copy);
    if (e2) { alert(`Não foi possível repor: ${e2.message}`); return; }
    const ids = (posted ?? []).map((x) => x.id);
    if (ids.length) await sb.from('expenses').update({ recurring_id: copy.id }).in('id', ids);
    await refresh('finance');
  });
  return true;
}
