import { $, currentGroup, el, fill, fmt, isArchived, lsSet, myBalance, sb, state } from './base.js';
import { refresh } from './dados.js';
import { render } from './financas.js';
import { openRecurring, renderRecurring } from './despesas.js';
import { selectList } from './compras.js';
import { renderWealth } from './patrimonio.js';
import { myDueTasks } from './tarefas.js';

function selectGroup(id) {
  state.groupId = id;
  try { localStorage.setItem('groupId', id); } catch { /* sem armazenamento */ }
  closePickers();
  refresh('groups'); // inclui criar ou arquivar um grupo: a lista também muda
}

// ---------- navegação ----------
export function showTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab-btn').forEach((x) => {
    x.classList.toggle('active', x.dataset.tab === tab);
    x.setAttribute('aria-pressed', String(x.dataset.tab === tab));
  });
  $('#tab-expenses').hidden = tab !== 'expenses';
  $('#tab-budget').hidden = tab !== 'budget';
  $('#tab-wealth').hidden = tab !== 'wealth';
  document.querySelector('.periodbar').hidden = tab === 'wealth';
  $('#fab').hidden = isArchived();
  $('#fab').setAttribute('aria-label', tab === 'budget' ? 'Definir limite' : tab === 'wealth' ? 'Nova conta ou investimento' : 'Nova despesa');
}

// ---------- folhas de escolha e barra de módulos ----------
export function closePickers() {
  ['#group-sheet', '#list-pick-sheet'].forEach((s) => { if ($(s).open) $(s).close(); });
}

/** Barra de módulos e conteúdo das folhas de escolha (grupos e listas). */
export function renderDrawer() {
  document.querySelectorAll('[data-module]').forEach((b) => b.classList.toggle('active', b.dataset.module === state.module));
  const pendingAll = state.items.filter((i) => !i.checked).length;
  $('#shop-total-count').textContent = pendingAll ? String(pendingAll) : '';
  const dueMine = myDueTasks().length;
  $('#task-count').textContent = dueMine ? String(dueMine) : '';
  const tick = (on) => el('span', { class: `tick${on ? ' on' : ''}`, 'aria-hidden': 'true' }, on ? '✓' : '');
  fill($('#drawer-lists'), ...state.lists.map((l) => {
    const n = state.items.filter((i) => i.list_id === l.id && !i.checked).length;
    const on = l.id === state.listId;
    return el('li', {}, el('button', { class: `row-btn${on ? ' active' : ''}`, type: 'button', onclick: () => selectList(l.id) },
      tick(on), el('span', {}, l.name), el('small', {}, n ? `${n} por comprar` : '')));
  }));
  const open = state.groups.filter((g) => !g.archived_at)
    .sort((x, y) => (y.is_default - x.is_default) || x.created_at.localeCompare(y.created_at));
  const archived = state.groups.filter((g) => g.archived_at)
    .sort((x, y) => y.archived_at.localeCompare(x.archived_at));
  const groupRow = (g) => {
    const b = myBalance(g.id);
    const on = g.id === state.groupId;
    const label = g.archived_at ? 'arquivado' : Math.abs(b) < 0.005 ? 'quites' : b > 0 ? `+${fmt(b)}` : `−${fmt(-b)}`;
    return el('li', {},
      el('button', { class: `row-btn${on ? ' active' : ''}`, type: 'button', onclick: () => selectGroup(g.id) },
        tick(on), el('span', {}, g.name),
        el('small', { class: g.archived_at || Math.abs(b) < 0.005 ? '' : b > 0 ? 'pos' : 'neg' }, label)));
  };
  fill($('#drawer-groups'), ...open.map(groupRow));
  fill($('#drawer-archived'), ...archived.map(groupRow));
  $('#archived-count').textContent = archived.length ? String(archived.length) : '0';
  $('#recurring-count').textContent = String(state.recurring.length);
}
$('#group-title').addEventListener('click', () => {
  if (state.module === 'finance') { renderDrawer(); $('#group-sheet').showModal(); }
  else if (state.module === 'shopping' && state.shopView !== 'meals') { renderDrawer(); $('#list-pick-sheet').showModal(); }
});
// tocar fora de uma folha de escolha fecha-a
document.querySelectorAll('dialog.picker').forEach((d) => d.addEventListener('click', (ev) => { if (ev.target === d) d.close(); }));
$('#archived-toggle').addEventListener('click', () => {
  const list = $('#drawer-archived');
  list.hidden = !list.hidden;
  $('#archived-toggle').setAttribute('aria-expanded', String(!list.hidden));
});
$('#drawer-recurring').addEventListener('click', () => {
  closePickers();
  renderRecurring();
  $('#recurring-manager').showModal();
});
$('#add-recurring').addEventListener('click', () => openRecurring());
$('#fixed-open').addEventListener('click', () => { renderRecurring(); $('#recurring-manager').showModal(); });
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
  refresh('groups');
});
document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => { showTab(b.dataset.tab); renderWealth(); }));
$('#prev-month').addEventListener('click', () => {
  state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1); refresh('month');
});
$('#next-month').addEventListener('click', () => {
  state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1); refresh('month');
});
document.querySelectorAll('[data-close]').forEach((b) =>
  b.addEventListener('click', () => b.closest('dialog').close()));

export function setModule(m) {
  if (m !== state.module) window.scrollTo(0, 0); // cada módulo abre no topo
  state.module = m; lsSet('module', m);
  closePickers();
  render();
}
