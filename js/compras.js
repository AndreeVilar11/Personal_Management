import { $, deleteWithUndo, el, fill, lsSet, sb, state, swipeToDelete } from './base.js';
import { refresh } from './dados.js';
import { closePickers, renderDrawer, setModule } from './navegacao.js';
import { render } from './financas.js';
import { categoryPicker, expCat, expForm, openExpense, setCatTouched } from './despesas.js';
import { loadMeals, renderMeals } from './refeicoes.js';

// ---------- compras ----------
export const currentList = () => state.lists.find((l) => l.id === state.listId);
const itemKey = (s) => String(s ?? '').trim().toLowerCase();
const qtyFmt = (q) => q == null ? '' : `× ${Number(q) % 1 === 0 ? Number(q) : String(Number(q)).replace('.', ',')}`;

export async function loadShopping() {
  const [l, i, f] = await Promise.all([
    sb.from('shopping_lists').select('*').order('sort').order('name'),
    sb.from('shopping_items').select('*').is('cleared_at', null).order('created_at'),
    sb.from('shopping_frequent').select('*'),
    loadMeals(),
  ]);
  state.lists = l.data ?? [];
  state.items = i.data ?? [];
  state.frequent = f.data ?? [];
  if (!state.lists.some((x) => x.id === state.listId)) state.listId = state.lists[0]?.id ?? null;
}
document.querySelectorAll('[data-module]').forEach((b) => b.addEventListener('click', () => setModule(b.dataset.module)));

export function selectList(id) {
  state.listId = id; lsSet('listId', id);
  state.shopView = 'list'; lsSet('shopView', 'list');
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

/** Compras tem duas vistas: a lista e as refeições da semana. */
export function setShopView(v) {
  state.shopView = v; lsSet('shopView', v);
  state.module = 'shopping'; lsSet('module', 'shopping');
  render();
}
document.querySelectorAll('#shop-view [data-view]').forEach((b) => b.addEventListener('click', () => setShopView(b.dataset.view)));

export function renderShopping() {
  const meals = state.shopView === 'meals';
  document.querySelectorAll('#shop-view [data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.shopView)));
  $('#shop-list-view').hidden = meals;
  $('#shop-meals-view').hidden = !meals;
  if (meals) { $('#shop-finish').hidden = true; renderMeals(); return; }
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
  await refresh('finance');
  openExpense(null, 'split');
  expForm.elements.description.value = l?.name ?? '';
  if (l?.category_id) { expCat.set(l.category_id); setCatTouched(true); $('#cat-hint').textContent = `Categoria da lista ${l.name}`; }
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
  state.shopView = 'list'; lsSet('shopView', 'list');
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
