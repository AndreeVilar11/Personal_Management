import {
  $, cap, deleteWithUndo, el, fill, isoDate, lsSet, me, nameOf, sb, state, swipeToDelete, toast, today,
} from './base.js';
import { setModule } from './navegacao.js';
import { render } from './financas.js';
import { notifyTask } from './notificacoes.js';

// ---------- leitura do campo rápido das tarefas ----------
const WEEKDAYS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const normWord = (w) => w.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.,;:!?]+$/, '');
/**
 * "Regar plantas amanhã" → { title: 'Regar plantas', due_on: <amanhã>, assignee: <eu> }.
 * Datas: hoje, amanhã, depois de amanhã, dias da semana (segunda… domingo, com ou sem "-feira"), 12/12, sem data.
 * Responsável: "para <nome>", "@<nome>", "para os dois", "para mim". Sem data indicada: hoje.
 */
export function parseTask(text, members, meId, now = new Date()) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const n = words.map(normWord);
  const drop = new Set();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const plus = (k) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + k));
  let due = plus(0);
  let assignee = meId;
  const firstName = (m) => normWord(m.name.split(/\s+/)[0]);
  for (let i = 0; i < n.length; i++) {
    if (drop.has(i)) continue;
    const w = n[i];
    // responsável
    if (w === 'para' && (n[i + 1] === 'os' || n[i + 1] === 'as') && n[i + 2] === 'dois') { assignee = 'both'; [i, i + 1, i + 2].forEach((k) => drop.add(k)); continue; }
    if (w === 'para' && n[i + 1] === 'mim') { assignee = meId; drop.add(i); drop.add(i + 1); continue; }
    const art = n[i + 1] === 'a' || n[i + 1] === 'o';
    const at = w.startsWith('@') ? w.slice(1) : (w === 'para' ? (art ? n[i + 2] : n[i + 1]) : null);
    const who = at ? members.find((m) => firstName(m) === at) : null;
    if (who) {
      assignee = who.user_id; drop.add(i);
      if (w === 'para') { drop.add(i + 1); if (art) drop.add(i + 2); }
      continue;
    }
    // datas
    if (w === 'depois' && n[i + 1] === 'de' && n[i + 2] === 'amanha') { due = plus(2); [i, i + 1, i + 2].forEach((k) => drop.add(k)); continue; }
    if (w === 'amanha') { due = plus(1); drop.add(i); continue; }
    if (w === 'hoje') { due = plus(0); drop.add(i); continue; }
    if (w === 'sem' && n[i + 1] === 'data') { due = null; drop.add(i); drop.add(i + 1); continue; }
    const wd = WEEKDAYS.indexOf(w.replace(/-feira$/, ''));
    if (wd >= 0) {
      let k = (wd - now.getDay() + 7) % 7; if (k === 0) k = 7;
      due = plus(k); drop.add(i);
      if (n[i + 1] === 'feira') drop.add(i + 1);
      if (i > 0 && ['na', 'no', 'proxima', 'proximo', 'ate'].includes(n[i - 1]) && !drop.has(i - 1)) drop.add(i - 1);
      continue;
    }
    const dm = w.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (dm) {
      let d = new Date(now.getFullYear(), Number(dm[2]) - 1, Number(dm[1]));
      if (iso(d) < plus(0)) d = new Date(now.getFullYear() + 1, Number(dm[2]) - 1, Number(dm[1]));
      due = iso(d); drop.add(i);
      if (i > 0 && ['a', 'em', 'ate', 'dia'].includes(n[i - 1]) && !drop.has(i - 1)) drop.add(i - 1);
      continue;
    }
  }
  const title = words.filter((_, i) => !drop.has(i)).join(' ').replace(/[\s,;:–-]+$/, '').trim();
  return { title: title ? title[0].toUpperCase() + title.slice(1) : '', due_on: due, assignee };
}

// ---------- tarefas ----------
const REPEAT = { daily: 'todos os dias', weekly: 'todas as semanas', biweekly: 'de 2 em 2 semanas', monthly: 'todos os meses', yearly: 'todos os anos' };
const REPEAT_CHIPS = [[null, 'Não'], ['daily', 'Todos os dias'], ['weekly', 'Semanal'], ['biweekly', 'Quinzenal'], ['monthly', 'Mensal'], ['yearly', 'Anual']];

export async function loadTasks() {
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const { data } = await sb.from('tasks').select('*').or(`done_at.is.null,done_at.gte.${since}`)
    .order('due_on', { ascending: true, nullsFirst: false }).order('created_at');
  state.tasks = data ?? [];
}
const isMyTask = (t) => t.assignee == null || t.assignee === state.user?.id;
export function myDueTasks() {
  const td = today();
  return state.tasks.filter((t) => !t.done_at && t.due_on && t.due_on <= td && isMyTask(t))
    .sort((x, y) => x.due_on.localeCompare(y.due_on));
}
function dayDiff(iso) {
  const a = new Date(iso + 'T12:00'); const b = new Date(today() + 'T12:00');
  return Math.round((a - b) / 864e5);
}
function dueLabel(iso) {
  if (!iso) return 'Sem data';
  const d = dayDiff(iso);
  if (d === 0) return 'Hoje';
  if (d === 1) return 'Amanhã';
  if (d === -1) return 'Ontem';
  if (d < 0) return `Há ${-d} dias`;
  if (d < 7) return cap(new Intl.DateTimeFormat('pt-PT', { weekday: 'long' }).format(new Date(iso + 'T12:00')));
  return new Intl.DateTimeFormat('pt-PT', { day: 'numeric', month: 'short' }).format(new Date(iso + 'T12:00'));
}
const whoLabel = (t) => t.assignee == null ? 'Os dois' : t.assignee === state.user?.id ? 'Tu' : nameOf(t.assignee);

export function taskRow(t, { compact = false } = {}) {
  const done = !!t.done_at;
  const overdue = !done && t.due_on && t.due_on < today();
  const check = el('button', { class: `check${done ? ' on' : ''}`, type: 'button',
    'aria-label': done ? `Reabrir ${t.title}` : `Marcar ${t.title} como feita`,
    onclick: (ev) => { ev.stopPropagation(); toggleTask(t); } });
  const parts = [];
  // "Hoje" e "Sem data" já são o título da secção (e do cartão do Início): não repetir na linha
  const due = dueLabel(t.due_on);
  if (!done && due !== 'Hoje' && due !== 'Sem data') parts.push(el('span', { class: overdue ? 'neg-text' : '' }, due));
  if (done) parts.push(el('span', {}, `Feita por ${t.done_by === state.user?.id ? 'ti' : nameOf(t.done_by)}`));
  parts.push(whoLabel(t));
  if (t.repeat) parts.push(`↻ ${REPEAT[t.repeat]}`);
  const meta = parts.flatMap((p, i) => (i ? [' · ', p] : [p]));
  const li = el('li', { class: `shop-row task-row${done ? ' done' : ''}`, onclick: () => compact ? setModule('tasks') : openTask(t) },
    check,
    el('div', { class: 'item-main' },
      el('div', { class: 'item-desc' }, t.title),
      el('div', { class: 'item-meta' }, ...meta),
      !compact && t.note ? el('div', { class: 'item-meta' }, t.note) : null));
  return compact ? li : swipeToDelete(li, () => deleteWithUndo('tasks', t, `Apagaste «${t.title}»`, async () => { await loadTasks(); render(); }));
}

export function renderTasks() {
  document.querySelectorAll('[data-tfilter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tfilter === state.tfilter)));
  const td = today();
  const list = state.tasks.filter((t) => state.tfilter === 'all' || isMyTask(t));
  const open = list.filter((t) => !t.done_at);
  const groups = [
    ['Atrasadas', open.filter((t) => t.due_on && t.due_on < td), 'danger'],
    ['Hoje', open.filter((t) => t.due_on === td)],
    ['Próximas', open.filter((t) => t.due_on && t.due_on > td)],
    ['Sem data', open.filter((t) => !t.due_on)],
    ['Feitas nos últimos 7 dias', list.filter((t) => t.done_at).sort((x, y) => y.done_at.localeCompare(x.done_at)).slice(0, 15), 'muted'],
  ];
  fill($('#task-sections'), ...groups.filter(([, items]) => items.length).map(([title, items, tone]) =>
    el('section', { class: 'block' },
      el('header', { class: 'block-head' }, el('h2', { class: tone ? `${tone}-h` : '' }, `${title} · ${items.length}`)),
      el('ul', { class: 'list' }, ...items.map((t) => taskRow(t))))));
  $('#tasks-empty').hidden = open.length > 0;
}
document.querySelectorAll('[data-tfilter]').forEach((b) => b.addEventListener('click', () => {
  state.tfilter = b.dataset.tfilter; lsSet('tfilter', state.tfilter); renderTasks();
}));

async function toggleTask(t) {
  const wasDone = !!t.done_at;
  t.done_at = wasDone ? null : new Date().toISOString();
  t.done_by = wasDone ? null : state.user.id;
  render();
  const { error } = wasDone ? await sb.rpc('reopen_task', { tid: t.id }) : await sb.rpc('complete_task', { tid: t.id });
  if (error) toast('Não foi possível atualizar a tarefa. Tenta de novo.');
  else if (!wasDone) {
    notifyTask('completed', t.id);
    toast('Tarefa concluída', async () => { await sb.rpc('reopen_task', { tid: t.id }); await loadTasks(); render(); });
  }
  await loadTasks(); render();
}

// folha da tarefa
const taskForm = $('#task-form');
const taskState = { who: null, when: null, repeat: null };
function drawTaskChoices() {
  const others = state.members.filter((m) => m.user_id !== state.user.id);
  const whoOpts = [[state.user.id, me()?.name ?? 'Eu'], ...others.map((m) => [m.user_id, m.name]), ['both', 'Os dois']];
  fill($('#task-who'), ...whoOpts.map(([v, label]) => el('button', { type: 'button', 'aria-pressed': String(taskState.who === v),
    onclick: () => { taskState.who = v; drawTaskChoices(); } }, label)));
  const td = today();
  const tm = isoDate(new Date(Date.now() + 864e5));
  const nextMon = (() => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return isoDate(d); })();
  const custom = taskState.when && ![td, tm, nextMon].includes(taskState.when);
  const whenOpts = [[td, 'Hoje'], [tm, 'Amanhã'], [nextMon, 'Próxima segunda'], [null, 'Sem data']];
  fill($('#task-when'), ...whenOpts.map(([v, label]) => el('button', { type: 'button', class: 'chip',
      'aria-pressed': String(!custom && taskState.when === v), onclick: () => { taskState.when = v; $('#task-date').hidden = true; drawTaskChoices(); } }, label)),
    el('button', { type: 'button', class: 'chip', 'aria-pressed': String(!!custom),
      onclick: () => { $('#task-date').hidden = false; $('#task-date').value = taskState.when ?? td; taskState.when = $('#task-date').value; drawTaskChoices(); $('#task-date').focus(); } },
      custom ? dueLabel(taskState.when) : 'Escolher data…'));
  $('#task-date').hidden = !custom && $('#task-date').hidden;
  fill($('#task-repeat'), ...REPEAT_CHIPS.map(([v, label]) => el('button', { type: 'button', class: 'chip',
    'aria-pressed': String(taskState.repeat === v), onclick: () => { taskState.repeat = v; drawTaskChoices(); } }, label)));
}
$('#task-date').addEventListener('change', () => { taskState.when = $('#task-date').value || null; drawTaskChoices(); });

export function openTask(t = null) {
  state.editingTask = t;
  taskForm.reset();
  $('#task-error').textContent = '';
  $('#task-sheet-title').textContent = t ? 'Editar tarefa' : 'Nova tarefa';
  $('#task-delete').hidden = !t;
  taskForm.elements.title.value = t?.title ?? '';
  taskForm.elements.note.value = t?.note ?? '';
  taskState.who = t ? (t.assignee ?? 'both') : state.user.id;
  taskState.when = t ? t.due_on : today();
  taskState.repeat = t?.repeat ?? null;
  $('#task-date').hidden = true;
  drawTaskChoices();
  $('#task-sheet').showModal();
  if (!t) taskForm.elements.title.focus();
}

taskForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const title = taskForm.elements.title.value.trim();
  if (!title) { $('#task-error').textContent = 'Escreve a tarefa.'; return; }
  if (taskState.repeat && !taskState.when) { $('#task-error').textContent = 'Uma tarefa que se repete precisa de data.'; return; }
  const row = { title, note: taskForm.elements.note.value.trim() || null,
    assignee: taskState.who === 'both' ? null : taskState.who, due_on: taskState.when, repeat: taskState.repeat };
  const prev = state.editingTask;
  const { data: saved, error } = prev
    ? await sb.from('tasks').update(row).eq('id', prev.id).select('id').single()
    : await sb.from('tasks').insert(row).select('id').single();
  if (error) { $('#task-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  // Aviso ao outro só quando a tarefa passa a ser dele (ou dos dois): ao criar, ou ao mudar o responsável.
  const forOther = row.assignee !== state.user.id;
  if (forOther && (!prev || (prev.assignee ?? null) !== row.assignee)) notifyTask('assigned', saved.id);
  $('#task-sheet').close();
  toast(prev ? 'Tarefa atualizada' : 'Tarefa guardada');
  await loadTasks(); render();
});
$('#task-delete').addEventListener('click', async () => {
  const t = state.editingTask;
  if (!t) return;
  $('#task-sheet').close();
  await deleteWithUndo('tasks', t, `Apagaste «${t.title}»`, async () => { await loadTasks(); render(); });
});

// campo rápido: "Regar plantas amanhã", "Ligar ao canalizador sexta para a Sónia"
const quickInput = $('#quick-task-input');
// Para quem: os botões seguem a frase ("para a Sónia"), mas um toque manda (fica em quickWho).
let quickWho = null;
const quickParse = () => {
  const p = parseTask(quickInput.value.trim(), state.members, state.user.id, new Date());
  return { ...p, assignee: quickWho ?? p.assignee };
};
function quickPreview() {
  const v = quickInput.value.trim();
  const hint = $('#quick-task-hint');
  const seg = $('#quick-who');
  if (!v) { hint.hidden = true; seg.hidden = true; quickWho = null; return; }
  const p = quickParse();
  const other = state.members.find((m) => m.user_id !== state.user.id);
  const opts = [[state.user.id, 'Eu'], ...(other ? [[other.user_id, other.name.split(/\s+/)[0]]] : []), ['both', 'Os dois']];
  fill(seg, ...opts.map(([id, label]) => el('button', {
    type: 'button', 'aria-pressed': String(p.assignee === id),
    onclick: () => { quickWho = id; quickPreview(); quickInput.focus(); },
  }, label)));
  seg.hidden = false;
  const who = p.assignee === 'both' ? 'Para os dois' : p.assignee === state.user.id ? 'Para ti' : `Para ${nameOf(p.assignee)}`;
  hint.textContent = `${who} · ${p.due_on ? dueLabel(p.due_on) : 'sem data'} · toca + para guardar`;
  hint.hidden = false;
}
quickInput.addEventListener('input', quickPreview);
$('#quick-task').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const v = quickInput.value.trim();
  if (!v) { openTask(); return; } // + com o campo vazio: folha completa (pessoa, data, repetir, nota)
  const p = quickParse();
  if (!p.title) return;
  const row = { title: p.title, assignee: p.assignee === 'both' ? null : p.assignee, due_on: p.due_on };
  const { data: saved, error } = await sb.from('tasks').insert(row).select('id').single();
  if (error) { alert(`Não foi possível guardar: ${error.message}`); return; }
  if (row.assignee !== state.user.id) notifyTask('assigned', saved.id);
  quickInput.value = ''; quickWho = null; quickPreview(); // a próxima volta a começar em "Eu"
  toast('Tarefa guardada');
  await loadTasks(); render();
});
