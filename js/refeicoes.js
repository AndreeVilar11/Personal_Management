import { $, cap, el, fill, isoDate, sb, state, toast } from './base.js';
import { loadShopping } from './compras.js';
import { render } from './financas.js';

// ---------- refeições da semana (dentro das Compras) ----------
// Cada dia tem almoço e jantar. Cada prato lembra-se dos ingredientes (só nomes),
// e «O que falta comprar» junta os da semana para pôr na lista de uma vez.
export const SLOTS = [['lunch', 'Almoço'], ['dinner', 'Jantar']];
const key = (s) => String(s ?? '').trim().toLowerCase();
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export function mondayOf(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
const weekShown = () => state.mealWeek ?? mondayOf(new Date());
const wdLongFmt = new Intl.DateTimeFormat('pt-PT', { weekday: 'long' });
const monFmt = new Intl.DateTimeFormat('pt-PT', { month: 'long' });
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const wd = (d) => WD[d.getDay()];
const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

export const dishOf = (id) => state.dishes.find((d) => d.id === id);
export const mealAt = (day, slot) => state.meals.find((m) => m.day === day && m.slot === slot);
export function todayMeals() {
  const t = isoDate(new Date());
  return SLOTS.map(([slot, label]) => ({ slot, label, dish: dishOf(mealAt(t, slot)?.dish_id) })).filter((x) => x.dish);
}

/** Pratos e as refeições da semana à vista (e sempre as de hoje, para o Início). */
export async function loadMeals() {
  const thisWeek = mondayOf(new Date());
  const w = weekShown();
  const from = w < thisWeek ? w : thisWeek;
  const to = addDays(w > thisWeek ? w : thisWeek, 7);
  const [d, m] = await Promise.all([
    sb.from('dishes').select('*').order('updated_at', { ascending: false }),
    sb.from('meals').select('*').gte('day', isoDate(from)).lt('day', isoDate(to)),
  ]);
  if (d.error || m.error) return; // sem a migração 019 ou sem rede: fica o que havia
  state.dishes = d.data ?? [];
  state.meals = m.data ?? [];
}

function weekLabel(w) {
  const end = addDays(w, 6);
  return w.getMonth() === end.getMonth()
    ? `${w.getDate()} a ${end.getDate()} de ${monFmt.format(end)}`
    : `${w.getDate()} de ${monFmt.format(w)} a ${end.getDate()} de ${monFmt.format(end)}`;
}

/** Dias que contam para «O que falta comprar»: na semana atual, só de hoje em diante. */
function upcomingDays() {
  const w = weekShown();
  const t = isoDate(new Date());
  return [...Array(7)].map((_, i) => isoDate(addDays(w, i))).filter((d) => d >= t);
}

export function renderMeals() {
  const w = weekShown();
  const t = isoDate(new Date());
  $('#meal-week-label').textContent = weekLabel(w);
  $('#meal-this-week').hidden = isoDate(w) === isoDate(mondayOf(new Date()));
  fill($('#meal-days'), ...[...Array(7)].map((_, i) => {
    const d = addDays(w, i);
    const iso = isoDate(d);
    return el('li', { class: `meal-day${iso === t ? ' today' : ''}${iso < t ? ' past' : ''}`, 'data-day': iso },
      el('div', { class: 'meal-dname' }, el('b', {}, wd(d)), el('span', {}, String(d.getDate()))),
      el('div', { class: 'meal-slots' }, ...SLOTS.map(([slot, label]) => {
        const dish = dishOf(mealAt(iso, slot)?.dish_id);
        return el('button', { type: 'button', class: `meal-slot${dish ? '' : ' free'}`, 'data-slot': slot,
          onclick: () => openMeal(iso, slot) },
        el('small', {}, label), el('span', {}, dish ? dish.name : '+'));
      })));
  }));
  const n = missingCandidates().length;
  $('#meal-missing').disabled = n === 0;
  $('#meal-hint').textContent = n ? '' : upcomingDays().length
    ? 'Escolhe os pratos da semana. Os ingredientes de cada prato ficam guardados para a próxima vez.'
    : 'Esta semana já passou.';
  $('#meal-hint').hidden = !!n;
}

async function goWeek(w) {
  state.mealWeek = w;
  renderMeals();
  await loadMeals();
  renderMeals();
}
$('#meal-prev').addEventListener('click', () => goWeek(addDays(weekShown(), -7)));
$('#meal-next').addEventListener('click', () => goWeek(addDays(weekShown(), 7)));
$('#meal-this-week').addEventListener('click', () => goWeek(null));

// ---------- folha do prato ----------
const mealForm = $('#meal-form');
let editing = null; // {day, slot, meal}
let ings = [];
let ingTouched = false;

function renderIngs() {
  fill($('#meal-ings'), ...ings.map((n, i) => el('button', { type: 'button', class: 'chip ing', 'aria-label': `Tirar ${n}`,
    onclick: () => { ings.splice(i, 1); ingTouched = true; renderIngs(); } }, n, el('span', { 'aria-hidden': 'true' }, ' ×'))));
}
function addIngs(text) {
  const parts = String(text ?? '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  parts.forEach((p) => { if (!ings.some((x) => key(x) === key(p))) ings.push(p); });
  if (parts.length) { ingTouched = true; renderIngs(); }
}
function useDish(d) {
  mealForm.elements.dish.value = d.name;
  ings = [...(d.ingredients ?? [])];
  ingTouched = false;
  renderIngs();
  $('#meal-suggest').hidden = true;
  $('#meal-ing-input').focus();
}

function openMeal(day, slot) {
  const meal = mealAt(day, slot);
  const dish = dishOf(meal?.dish_id);
  editing = { day, slot, meal };
  mealForm.reset();
  $('#meal-error').textContent = '';
  $('#meal-title').textContent = `${cap(wdLongFmt.format(fromIso(day)))} · ${SLOTS.find((s) => s[0] === slot)[1].toLowerCase()}`;
  mealForm.elements.dish.value = dish?.name ?? '';
  ings = [...(dish?.ingredients ?? [])];
  ingTouched = false;
  renderIngs();
  $('#meal-suggest').hidden = true;
  $('#meal-delete').hidden = !meal;
  $('#meal-sheet').showModal();
  if (!dish) mealForm.elements.dish.focus();
}

mealForm.elements.dish.addEventListener('input', () => {
  const q = key(mealForm.elements.dish.value);
  const exact = state.dishes.find((d) => key(d.name) === q);
  if (exact && !ingTouched) { ings = [...(exact.ingredients ?? [])]; renderIngs(); }
  const list = $('#meal-suggest');
  const matches = q ? state.dishes.filter((d) => key(d.name) !== q && (key(d.name).startsWith(q) || key(d.name).includes(` ${q}`))).slice(0, 5) : [];
  list.hidden = matches.length === 0;
  fill(list, ...matches.map((d) => el('li', {}, el('button', { type: 'button', onclick: () => useDish(d) }, d.name,
    el('small', {}, d.ingredients?.length ? ` · ${d.ingredients.length} ingredientes` : '')))));
});
$('#meal-ing-input').addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  ev.preventDefault();
  addIngs(ev.target.value);
  ev.target.value = '';
});
$('#meal-ing-input').addEventListener('input', (ev) => {
  if (/[,;]/.test(ev.target.value)) { addIngs(ev.target.value); ev.target.value = ''; }
});

mealForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  addIngs($('#meal-ing-input').value);
  $('#meal-ing-input').value = '';
  const name = mealForm.elements.dish.value.trim().replace(/\s+/g, ' ');
  if (!name) { $('#meal-error').textContent = 'Escreve o prato.'; return; }
  const fail = (e) => { $('#meal-error').textContent = `Não foi possível guardar. ${e.message}`; };
  let dish = state.dishes.find((d) => key(d.name) === key(name));
  const row = { name, ingredients: ings, updated_at: new Date().toISOString() };
  if (dish) {
    // o prato já existe: o nome fica como estava (escrever «bacalhau à brás» não o passa a minúsculas)
    const { error } = await sb.from('dishes').update({ ingredients: ings, updated_at: row.updated_at }).eq('id', dish.id);
    if (error) return fail(error);
  } else {
    const { data, error } = await sb.from('dishes').insert(row).select().single();
    if (error) return fail(error);
    dish = data;
  }
  const { error } = await sb.from('meals').upsert({ day: editing.day, slot: editing.slot, dish_id: dish.id }, { onConflict: 'day,slot' });
  if (error) return fail(error);
  $('#meal-sheet').close();
  await loadMeals(); render();
});
$('#meal-delete').addEventListener('click', async () => {
  const m = editing?.meal;
  if (!m) return;
  $('#meal-sheet').close();
  state.meals = state.meals.filter((x) => x.id !== m.id);
  render();
  await sb.from('meals').delete().eq('id', m.id);
  await loadMeals(); render();
});

// ---------- o que falta comprar ----------
/** Ingredientes dos próximos dias da semana à vista, sem repetidos, com os dias em que entram. */
function missingCandidates() {
  const out = new Map();
  upcomingDays().forEach((day) => SLOTS.forEach(([slot]) => {
    const dish = dishOf(mealAt(day, slot)?.dish_id);
    (dish?.ingredients ?? []).forEach((n) => {
      const k = key(n);
      if (!out.has(k)) out.set(k, { name: n, days: new Set() });
      out.get(k).days.add(day);
    });
  }));
  return [...out.values()];
}
const pendingIn = (listId) => new Set(state.items.filter((i) => i.list_id === listId && !i.checked).map((i) => key(i.name)));
const defaultList = () => state.lists.find((l) => /supermercado/i.test(l.name))?.id ?? state.listId ?? state.lists[0]?.id;

function renderMissing() {
  const listId = $('#missing-list-pick').value;
  const pending = pendingIn(listId);
  const rows = missingCandidates().sort((a, b) => (pending.has(key(a.name)) - pending.has(key(b.name))) || [...a.days][0].localeCompare([...b.days][0]));
  fill($('#missing-list'), ...rows.map((x) => {
    const there = pending.has(key(x.name));
    const days = [...x.days].sort();
    const tag = there ? 'já na lista' : days.length <= 2 ? days.map((d) => wd(fromIso(d))).join(', ') : `${days.length} dias`;
    return el('li', { class: `missing-row${there ? ' there' : ''}`, 'data-name': x.name },
      el('label', { class: 'review-check' }, Object.assign(el('input', { type: 'checkbox', 'aria-label': `Falta ${x.name}` }), { disabled: there })),
      el('div', { class: 'item-main' }, el('div', { class: 'item-desc' }, x.name)),
      el('span', { class: 'missing-tag' }, tag));
  }));
  updateMissingBtn();
}
function updateMissingBtn() {
  const n = $('#missing-list').querySelectorAll('input:checked').length;
  const b = $('#missing-apply');
  b.disabled = n === 0;
  b.textContent = n === 0 ? 'Adicionar' : `Adicionar ${n} à lista`;
}
$('#missing-list').addEventListener('change', updateMissingBtn);
// tocar na linha marca (como numa lista de compras)
$('#missing-list').addEventListener('click', (ev) => {
  const li = ev.target.closest('.missing-row');
  if (!li || ev.target.closest('label')) return;
  const box = li.querySelector('input');
  if (!box.disabled) { box.checked = !box.checked; updateMissingBtn(); }
});
$('#missing-list-pick').addEventListener('change', renderMissing);

$('#meal-missing').addEventListener('click', () => {
  fill($('#missing-list-pick'), ...state.lists.map((l) => el('option', { value: l.id }, l.name)));
  $('#missing-list-pick').value = defaultList() ?? '';
  $('#missing-error').textContent = '';
  renderMissing();
  $('#missing-sheet').showModal();
});

$('#missing-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const listId = $('#missing-list-pick').value;
  const names = [...$('#missing-list').querySelectorAll('.missing-row')]
    .filter((li) => li.querySelector('input').checked).map((li) => li.dataset.name);
  if (!names.length || !listId) return;
  // os que estão no carrinho dessa lista voltam para «por comprar»; os outros entram novos
  const inCart = state.items.filter((i) => i.list_id === listId && i.checked && names.some((n) => key(n) === key(i.name)));
  const fresh = names.filter((n) => !inCart.some((i) => key(i.name) === key(n)));
  const jobs = [];
  if (inCart.length) jobs.push(sb.from('shopping_items').update({ checked: false, checked_at: null, checked_by: null }).in('id', inCart.map((i) => i.id)));
  if (fresh.length) jobs.push(sb.from('shopping_items').insert(fresh.map((name) => ({ list_id: listId, name }))));
  const res = await Promise.all(jobs);
  const err = res.find((r) => r.error)?.error;
  if (err) { $('#missing-error').textContent = `Não foi possível adicionar. ${err.message}`; return; }
  $('#missing-sheet').close();
  state.finishDismissed.delete(listId);
  await loadShopping(); render();
  const l = state.lists.find((x) => x.id === listId);
  toast(names.length === 1 ? `1 artigo adicionado a ${l?.name ?? 'lista'}` : `${names.length} artigos adicionados a ${l?.name ?? 'lista'}`);
});
