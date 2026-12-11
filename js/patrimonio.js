import {
  $, MASK, amountToInput, cap, el, fill, isoDate, lsSet, nameOf, other, parseAmount, privacy, sb, state,
} from './base.js';
import { refresh } from './dados.js';
import { render } from './financas.js';
import { budgetBar } from './orcamento.js';

// ---------- património ----------
const KINDS = { checking: 'Conta à ordem', savings: 'Depósito / poupança', ppr: 'PPR', certificates: 'Certificados', etf: 'ETFs e ações', other: 'Outro' };
const VIS = { shared: 'Partilhada', total: 'Só o total', private: 'Privada' };
const VIS_HINT = {
  shared: (o) => `${o} vê esta conta e o seu valor.`,
  total: (o) => `${o} não vê esta conta, só a soma no total da família.`,
  private: (o) => `Só tu vês. Não entra no total da família que ${o} vê.`,
};
const monthStart = (d = new Date()) => isoDate(new Date(d.getFullYear(), d.getMonth(), 1));
const monthShort = (iso) => new Intl.DateTimeFormat('pt-PT', { month: 'short' }).format(new Date(iso + 'T12:00')).replace('.', '');
const monthLong = (iso) => new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(new Date(iso + 'T12:00'));
export const fmt0 = (n) => privacy ? MASK : new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: 'always' }).format(Number(n) || 0);
const canEditAsset = (x) => x.owner == null || x.owner === state.user?.id;

export async function loadWealth() {
  const since = isoDate(new Date(new Date().getFullYear(), new Date().getMonth() - 13, 1));
  const [as, sn, se, go, al, pr] = await Promise.all([
    sb.from('assets').select('*').eq('archived', false).order('sort').order('created_at'),
    sb.from('asset_snapshots').select('*').gte('month', since),
    sb.rpc('wealth_series', { months: 12 }),
    sb.from('goals').select('*').eq('archived', false).order('created_at'),
    sb.from('goal_allocations').select('*'),
    sb.rpc('goal_progress'),
  ]);
  state.assets = as.data ?? []; state.snaps = sn.data ?? []; state.series = se.data ?? [];
  state.goals = go.data ?? []; state.allocs = al.data ?? []; state.progress = pr.data ?? [];
}
function lastSnap(assetId, upTo = monthStart()) {
  return state.snaps.filter((s) => s.asset_id === assetId && s.month <= upTo).sort((x, y) => y.month.localeCompare(x.month))[0];
}
export function assetsMissingThisMonth() {
  const m = monthStart();
  return state.assets.filter((x) => canEditAsset(x) && !state.snaps.some((s) => s.asset_id === x.id && s.month === m));
}

/** Gráfico de linha do total (SVG simples, só números). */
function lineChartSvg(points) {
  const W = 320, H = 90, P = 8;
  const vals = points.map((p) => Number(p.total));
  const max = Math.max(...vals), min = Math.min(...vals);
  const span = max - min || 1;
  const x = (i) => P + (i * (W - 2 * P)) / Math.max(points.length - 1, 1);
  const y = (v) => H - 18 - ((v - min) / span) * (H - 30);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(Number(p.total)).toFixed(1)}`).join(' ');
  const last = points.length - 1;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Evolução do património">
    <path d="${path}" fill="none" stroke="var(--pos)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(last)}" cy="${y(vals[last])}" r="3.5" fill="var(--pos)"/>
    <text x="${x(0)}" y="${H - 3}" font-size="12.5" fill="var(--muted)">${monthShort(points[0].month)}</text>
    <text x="${x(last)}" y="${H - 3}" font-size="12.5" fill="var(--muted)" text-anchor="end">${monthShort(points[last].month)}</text>
  </svg>`;
}

/** Barras mensais da variação: reforço + valorização (a valorização negativa fica abaixo do zero). */
function changeBarsSvg(rows) {
  const W = 320, H = 110, P = 8, base = 70;
  const ups = rows.map((r) => Math.max(r.contribution, 0) + Math.max(r.valuation, 0));
  const downs = rows.map((r) => Math.min(r.valuation, 0) + Math.min(r.contribution, 0));
  const scaleUp = Math.max(...ups, 1), scaleDown = Math.max(...downs.map((d) => -d), 1);
  const maxAbs = Math.max(scaleUp, scaleDown);
  const hUp = 58, hDown = 22;
  const bw = Math.min(18, (W - 2 * P) / rows.length - 6);
  let out = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Variação mensal: reforço e valorização">`;
  out += `<line x1="${P}" x2="${W - P}" y1="${base}" y2="${base}" stroke="var(--line)"/>`;
  rows.forEach((r, i) => {
    const cx = P + (i + 0.5) * ((W - 2 * P) / rows.length);
    let top = base;
    const c = Math.max(r.contribution, 0) / maxAbs * hUp;
    if (c > 0) { top -= c; out += `<rect x="${cx - bw / 2}" y="${top}" width="${bw}" height="${c}" fill="var(--accent)" rx="2"/>`; }
    const v = Math.max(r.valuation, 0) / maxAbs * hUp;
    if (v > 0) { top -= v; out += `<rect x="${cx - bw / 2}" y="${top}" width="${bw}" height="${v}" fill="var(--pos)" rx="2"/>`; }
    const n = -Math.min(r.valuation, 0) / maxAbs * hDown;
    if (n > 0) out += `<rect x="${cx - bw / 2}" y="${base}" width="${bw}" height="${n}" fill="var(--neg)" rx="2"/>`;
    out += `<text x="${cx}" y="${H - 3}" font-size="12.5" fill="var(--muted)" text-anchor="middle">${monthShort(r.month)}</text>`;
  });
  return out + '</svg>';
}

export function goalRow(g, { compact = false } = {}) {
  const p = state.progress.find((x) => x.goal_id === g.id);
  const cur = Number(p?.current ?? 0);
  const target = Number(g.target);
  const ratio = cur / target;
  const remaining = Math.max(target - cur, 0);
  const notes = [];
  let warn = false;
  if (remaining <= 0) notes.push('Objetivo atingido.');
  else {
    notes.push(`Faltam ${fmt0(remaining)}`);
    const pace = p?.three_months_ago != null ? (cur - Number(p.three_months_ago)) / 3 : null;
    if (g.target_date) {
      const now = new Date(); const td = new Date(g.target_date + 'T12:00');
      const monthsLeft = Math.max((td.getFullYear() - now.getFullYear()) * 12 + td.getMonth() - now.getMonth(), 1);
      const need = remaining / monthsLeft;
      notes.push(`até ${monthLong(g.target_date)} · ${fmt0(need)}/mês`);
      if (pace != null) {
        if (pace >= need) notes.push(`Ao ritmo atual (${fmt0(pace)}/mês) chegam a tempo.`);
        else {
          warn = true;
          if (pace > 0) {
            const eta = new Date(now.getFullYear(), now.getMonth() + Math.ceil(remaining / pace), 1);
            notes.push(`Ao ritmo atual (${fmt0(pace)}/mês) chegam em ${monthLong(isoDate(eta))}.`);
          } else notes.push('Nos últimos 3 meses não houve subida.');
        }
      }
    } else if (pace != null && pace > 0) {
      const eta = new Date(new Date().getFullYear(), new Date().getMonth() + Math.ceil(remaining / pace), 1);
      notes.push(`ao ritmo atual (${fmt0(pace)}/mês), em ${monthLong(isoDate(eta))}`);
    }
  }
  const st = remaining <= 0 ? 'ok' : warn ? 'warn' : 'ok';
  const attrs = compact
    ? { onclick: async () => { state.module = 'finance'; lsSet('module', 'finance'); state.tab = 'wealth'; await refresh('wealth'); } }
    : { onclick: () => openGoal(g) };
  return el(compact ? 'li' : 'div', { class: compact ? '' : 'goal-card', ...attrs },
    el('div', { class: 'item-main' },
      el('div', { class: 'b-top' }, el('span', { class: 'b-name' }, g.name),
        el('span', { class: 'b-amt' }, fmt0(cur), el('small', {}, ` de ${fmt0(target)} · ${Math.round(ratio * 100)}%`))),
      budgetBar(Math.min(ratio, 1), null, `${st} goal`),
      el('div', { class: `b-note ${warn ? 'warn-text' : ''}` }, notes.join(' · ').replace(' · Ao', '. Ao').replace(' · Nos', '. Nos'))));
}

export function renderWealth() {
  if ($('#tab-wealth').hidden) return;
  const o = other()?.name ?? 'o outro';
  const series = state.series.map((r) => ({ month: r.month, total: Number(r.total), contribution: Number(r.contribution) }));
  const firstIdx = series.findIndex((r) => r.total !== 0);
  const shown = firstIdx >= 0 ? series.slice(firstIdx) : [];
  const head = $('#wealth-head');
  const missing = assetsMissingThisMonth();
  if (!state.assets.length) {
    fill(head, el('p', { class: 'b-label' }, 'Património da família'),
      el('p', { class: 'b-sub' }, 'Começa por adicionar as vossas contas e investimentos com o +. Depois, uma vez por mês, atualizam os saldos.'));
  } else {
    const last = shown[shown.length - 1];
    const prev = shown[shown.length - 2];
    const change = last && prev ? last.total - prev.total : null;
    const contrib = last?.contribution ?? 0;
    const valuation = change != null ? change - contrib : null;
    const priv = Number(state.series[state.series.length - 1]?.private_total ?? 0);
    const rows = shown.map((r, i) => i === 0 ? null : { month: r.month, contribution: r.contribution, valuation: r.total - shown[i - 1].total - r.contribution }).filter(Boolean);
    const lineBox = el('div', { class: 'chart' }); if (shown.length > 1) lineBox.innerHTML = lineChartSvg(shown);
    const barBox = el('div', { class: 'chart' }); if (rows.length) barBox.innerHTML = changeBarsSvg(rows.slice(-8));
    fill(head,
      el('p', { class: 'b-label' }, 'Património da família'),
      el('p', { class: 'b-total' }, fmt0(last?.total ?? 0)),
      change != null ? el('p', { class: `b-cmp ${change >= 0 ? 'pos-text' : 'neg-text'}` },
        `${change >= 0 ? '+' : '−'}${fmt0(Math.abs(change))} face a ${monthShort(prev.month)}`,
        el('span', { class: 'muted-inline' }, ` · reforço ${fmt0(contrib)} · valorização ${valuation >= 0 ? '+' : '−'}${fmt0(Math.abs(valuation))}`)) : null,
      priv > 0 ? el('p', { class: 'b-sub' }, `+ as tuas contas privadas: ${fmt0(priv)} (só tu vês)`) : null,
      shown.length > 1 ? lineBox : null,
      rows.length ? el('div', { class: 'legend' }, el('span', { class: 'lg acc' }, 'Reforço'), el('span', { class: 'lg pos' }, 'Valorização'), el('span', { class: 'lg neg' }, 'Desvalorização')) : null,
      rows.length ? barBox : null,
      missing.length ? el('button', { class: 'banner', type: 'button', onclick: () => openBalances() },
        el('span', {}, missing.length === 1 ? `1 saldo por atualizar em ${monthShort(monthStart())}` : `${missing.length} saldos por atualizar em ${monthShort(monthStart())}`),
        el('span', { class: 'btn ghost small' }, 'Atualizar')) : null);
  }

  // objetivos
  fill($('#goal-list'), ...(state.goals.length ? state.goals.map((g) => goalRow(g))
    : [el('p', { class: 'group-empty card-empty' }, 'Ainda sem objetivos. Cria o primeiro, por exemplo "Casa nova".')]));

  // portefólio por tipo (contas que vês em detalhe) + o que só se vê no total
  const m = monthStart();
  const pm = isoDate(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
  const byKind = new Map();
  let visibleShared = 0;
  for (const x of state.assets) {
    if (x.visibility === 'private' && x.owner !== state.user.id) continue;
    const now = Number(lastSnap(x.id, m)?.value ?? 0);
    const before = Number(lastSnap(x.id, pm)?.value ?? 0);
    const k = byKind.get(x.kind) ?? { now: 0, before: 0 };
    k.now += now; k.before += before; byKind.set(x.kind, k);
    if (x.visibility !== 'private') visibleShared += now;
  }
  const hidden = Math.max(Number(state.series[state.series.length - 1]?.total ?? 0) - visibleShared, 0);
  const kindRows = [...byKind.entries()].filter(([, v]) => v.now || v.before).sort((x, y) => y[1].now - x[1].now)
    .map(([k, v]) => {
      const d = v.now - v.before;
      return el('li', { class: 'readonly' }, el('div', { class: 'item-main' }, el('div', { class: 'item-desc' }, KINDS[k]),
        el('div', { class: `item-meta ${d > 0 ? 'pos-text' : d < 0 ? 'neg-text' : ''}` }, d ? `${d > 0 ? '+' : '−'}${fmt0(Math.abs(d))} este mês` : 'sem variação')),
        el('div', { class: 'item-amount' }, fmt0(v.now)));
    });
  if (hidden > 0.5) kindRows.push(el('li', { class: 'readonly' }, el('div', { class: 'item-main' },
    el('div', { class: 'item-desc' }, `Contas de ${o}`), el('div', { class: 'item-meta' }, 'Só o total é partilhado')), el('div', { class: 'item-amount' }, fmt0(hidden))));
  $('#kinds-block').hidden = kindRows.length === 0;
  fill($('#wealth-kinds'), ...kindRows);

  // contas
  fill($('#asset-list'), ...(state.assets.length ? state.assets.map((x) => {
    const s = lastSnap(x.id);
    const who = x.owner == null ? 'Família' : x.owner === state.user.id ? 'Tu' : nameOf(x.owner);
    const stale = s && s.month !== m ? ` · valor de ${monthShort(s.month)}` : '';
    return el('li', canEditAsset(x) ? { onclick: () => openAsset(x) } : { class: 'readonly' },
      el('div', { class: 'item-main' }, el('div', { class: 'item-desc' }, x.name),
        el('div', { class: 'item-meta' }, `${KINDS[x.kind]} · ${who}${x.owner ? ` · ${VIS[x.visibility]}` : ''}${stale}`)),
      el('div', { class: 'item-amount' }, s ? fmt0(s.value) : '—'));
  }) : [el('li', { class: 'readonly' }, el('div', { class: 'item-main' }, el('div', { class: 'item-desc' }, 'Ainda sem contas'),
    el('div', { class: 'item-meta' }, 'Toca em + para adicionar a primeira.')))]));
}

// folha: conta / investimento
const assetForm = $('#asset-form');
const assetState = { kind: 'checking', owner: 'me', vis: 'shared' };
function drawAssetChoices() {
  const o = other()?.name ?? 'o outro';
  fill($('#asset-kind'), ...Object.entries(KINDS).map(([k, label]) => el('button', { type: 'button', class: 'chip',
    'aria-pressed': String(assetState.kind === k), onclick: () => { assetState.kind = k; drawAssetChoices(); } }, label)));
  fill($('#asset-owner'), ...[['me', 'Minha'], ['family', 'Da família (conjunta)']].map(([v, label]) => el('button', { type: 'button',
    'aria-pressed': String(assetState.owner === v), onclick: () => { assetState.owner = v; if (v === 'family') assetState.vis = 'shared'; drawAssetChoices(); } }, label)));
  $('#asset-vis-field').hidden = assetState.owner === 'family';
  fill($('#asset-vis'), ...Object.entries(VIS).map(([v, label]) => el('button', { type: 'button',
    'aria-pressed': String(assetState.vis === v), onclick: () => { assetState.vis = v; drawAssetChoices(); } }, label)));
  $('#asset-vis-hint').textContent = VIS_HINT[assetState.vis](o);
}
export function openAsset(x = null) {
  state.editingAsset = x;
  assetForm.reset();
  $('#asset-error').textContent = '';
  $('#asset-title').textContent = x ? 'Editar conta' : 'Nova conta ou investimento';
  $('#asset-delete').hidden = !x;
  assetForm.elements.name.value = x?.name ?? '';
  assetState.kind = x?.kind ?? 'checking';
  assetState.owner = x ? (x.owner == null ? 'family' : 'me') : 'me';
  assetState.vis = x?.visibility ?? 'shared';
  drawAssetChoices();
  $('#asset-sheet').showModal();
}
$('#asset-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = assetForm.elements.name.value.trim();
  if (!name) { $('#asset-error').textContent = 'Escreve o nome.'; return; }
  const row = { name, kind: assetState.kind, owner: assetState.owner === 'family' ? null : state.user.id,
    visibility: assetState.owner === 'family' ? 'shared' : assetState.vis };
  const { error } = state.editingAsset
    ? await sb.from('assets').update(row).eq('id', state.editingAsset.id)
    : await sb.from('assets').insert({ ...row, sort: 100 + state.assets.length });
  if (error) { $('#asset-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  $('#asset-sheet').close();
  await loadWealth(); render();
  if (!state.editingAsset) openBalances();
});
$('#asset-delete').addEventListener('click', async () => {
  const x = state.editingAsset;
  if (!x || !confirm(`Apagar "${x.name}" e todo o seu histórico de saldos? Não dá para desfazer.`)) return;
  await sb.from('assets').delete().eq('id', x.id);
  $('#asset-sheet').close();
  await loadWealth(); render();
});

// folha: saldos do mês
let balMonth = monthStart();
export function openBalances(month = monthStart()) {
  balMonth = month;
  $('#balances-error').textContent = '';
  const m0 = monthStart(); const m1 = isoDate(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
  fill($('#balances-month'), ...[[m0, cap(monthLong(m0))], [m1, cap(monthLong(m1))]].map(([v, label]) => el('button', { type: 'button', class: 'chip',
    'aria-pressed': String(balMonth === v), onclick: () => openBalances(v) }, label)));
  $('#balances-title').textContent = 'Saldos do mês';
  const editable = state.assets.filter(canEditAsset);
  fill($('#balances-list'), ...(editable.length ? editable.map((x) => {
    const own = state.snaps.find((s) => s.asset_id === x.id && s.month === balMonth);
    const prev = own ?? lastSnap(x.id, balMonth);
    const val = el('input', { name: `v-${x.id}`, inputmode: 'decimal', placeholder: 'Valor', autocomplete: 'off' });
    val.value = prev ? amountToInput(prev.value) : '';
    const con = el('input', { name: `c-${x.id}`, inputmode: 'decimal', placeholder: 'Reforço', autocomplete: 'off' });
    con.value = own?.contribution != null ? amountToInput(own.contribution) : '';
    return el('div', { class: 'bal-row' },
      el('div', { class: 'bal-name' }, x.name, el('small', {}, `${KINDS[x.kind]}${own ? '' : prev ? ` · último: ${monthShort(prev.month)}` : ' · sem registo'}`)),
      el('div', { class: 'bal-inputs' }, val, con));
  }) : [el('p', { class: 'group-empty' }, 'Ainda não tens contas. Adiciona uma com o + no Património.')]));
  if (!$('#balances-sheet').open) $('#balances-sheet').showModal();
}
$('#update-balances').addEventListener('click', () => openBalances());
$('#balances-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const rows = [];
  for (const x of state.assets.filter(canEditAsset)) {
    const vRaw = $('#balances-form').elements[`v-${x.id}`]?.value.trim();
    const cRaw = $('#balances-form').elements[`c-${x.id}`]?.value.trim();
    if (!vRaw) continue;
    const value = parseSigned(vRaw);
    const contribution = cRaw ? parseSigned(cRaw) : null;
    if (!Number.isFinite(value) || (cRaw && !Number.isFinite(contribution))) {
      $('#balances-error').textContent = `Valor inválido em "${x.name}".`; return;
    }
    rows.push({ asset_id: x.id, month: balMonth, value, contribution, updated_at: new Date().toISOString() });
  }
  if (!rows.length) { $('#balances-sheet').close(); return; }
  const { error } = await sb.from('asset_snapshots').upsert(rows, { onConflict: 'asset_id,month' });
  if (error) { $('#balances-error').textContent = `Não foi possível guardar. ${error.message}`; return; }
  $('#balances-sheet').close();
  await loadWealth(); render();
});
/** Aceita valores negativos (ex.: "-150,00") além do formato normal. */
function parseSigned(v) {
  const s = String(v).trim();
  const neg = s.startsWith('-') || s.startsWith('−');
  const n = parseAmount(s.replace(/^[-−]/, ''));
  return neg ? -n : n;
}

// folha: objetivo
const goalForm = $('#goal-form');
let allocDraft = new Map(); // asset_id → {mode, amount, percent} | null
function drawAllocs() {
  const editable = state.assets.filter(canEditAsset);
  const othersCount = state.allocs.filter((a) => state.editingGoal && a.goal_id === state.editingGoal.id
    && !editable.some((x) => x.id === a.asset_id)).length;
  $('#goal-alloc-hint').textContent = 'Escolhe quanto de cada conta é para este objetivo.'
    + (othersCount ? ` Inclui também ${othersCount === 1 ? '1 conta' : `${othersCount} contas`} de ${other()?.name ?? 'outro'}.` : '');
  fill($('#goal-allocs'), ...(editable.length ? editable.map((x) => {
    const d = allocDraft.get(x.id);
    const mode = d?.mode ?? 'none';
    const s = lastSnap(x.id);
    const input = el('input', { inputmode: 'decimal', autocomplete: 'off', placeholder: mode === 'percent' ? '%' : '€' });
    if (mode === 'amount') input.value = d.amount != null ? amountToInput(d.amount) : '';
    if (mode === 'percent') input.value = d.percent != null ? String(d.percent).replace('.', ',') : '';
    input.addEventListener('input', () => {
      const n = parseAmount(input.value);
      allocDraft.set(x.id, { ...allocDraft.get(x.id), [mode === 'percent' ? 'percent' : 'amount']: Number.isFinite(n) ? n : null });
    });
    return el('div', { class: 'alloc-row' },
      el('div', { class: 'bal-name' }, x.name, el('small', {}, s ? `${fmt0(s.value)} · ${KINDS[x.kind]}` : KINDS[x.kind])),
      el('div', { class: 'seg pick' }, ...[['none', 'Nada'], ['all', 'Tudo'], ['amount', 'Valor'], ['percent', '%']].map(([v, label]) =>
        el('button', { type: 'button', 'aria-pressed': String(mode === v), onclick: () => {
          allocDraft.set(x.id, v === 'none' ? null : { mode: v, amount: v === 'amount' ? (d?.amount ?? null) : null, percent: v === 'percent' ? (d?.percent ?? null) : null });
          drawAllocs();
        } }, label))),
      (mode === 'amount' || mode === 'percent') ? input : null);
  }) : [el('p', { class: 'group-empty' }, 'Adiciona primeiro as tuas contas no Património.')]));
}
/** Valor do objetivo no campo como se lê no resto da app: "40 000" (ou "40 000,50"). */
const fmtTarget = (v) => new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 2, useGrouping: 'always' }).format(Number(v)).replace(/\u202f|\u00a0/g, ' ');
export function openGoal(g = null) {
  state.editingGoal = g;
  goalForm.reset();
  $('#goal-error').textContent = '';
  $('#goal-title').textContent = g ? 'Editar objetivo' : 'Novo objetivo';
  $('#goal-delete').hidden = !g;
  goalForm.elements.name.value = g?.name ?? '';
  goalForm.elements.target.value = g ? fmtTarget(g.target) : '';
  goalForm.elements.target_date.value = g?.target_date ? g.target_date.slice(0, 7) : '';
  allocDraft = new Map();
  if (g) for (const a of state.allocs.filter((x) => x.goal_id === g.id)) allocDraft.set(a.asset_id, { mode: a.mode, amount: a.amount, percent: a.percent });
  drawAllocs();
  $('#goal-sheet').showModal();
}
$('#new-goal').addEventListener('click', () => openGoal());
goalForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = goalForm.elements.name.value.trim();
  const target = parseAmount(goalForm.elements.target.value.replace(/\s/g, ''));
  if (!name) { $('#goal-error').textContent = 'Escreve o nome.'; return; }
  if (!(target > 0)) { $('#goal-error').textContent = 'Valor a atingir inválido.'; return; }
  for (const [id, d] of allocDraft) {
    if (!d) continue;
    if (d.mode === 'amount' && !(d.amount >= 0)) { $('#goal-error').textContent = 'Falta o valor numa das contas.'; return; }
    if (d.mode === 'percent' && !(d.percent >= 0 && d.percent <= 100)) { $('#goal-error').textContent = 'A percentagem tem de estar entre 0 e 100.'; return; }
  }
  const row = { name, target, target_date: goalForm.elements.target_date.value ? `${goalForm.elements.target_date.value}-01` : null };
  const res = state.editingGoal
    ? await sb.from('goals').update(row).eq('id', state.editingGoal.id).select().single()
    : await sb.from('goals').insert(row).select().single();
  if (res.error) { $('#goal-error').textContent = `Não foi possível guardar. ${res.error.message}`; return; }
  const gid = res.data.id;
  const editableIds = state.assets.filter(canEditAsset).map((x) => x.id);
  const upserts = []; const removes = [];
  for (const id of editableIds) {
    const d = allocDraft.get(id);
    if (d) upserts.push({ goal_id: gid, asset_id: id, mode: d.mode, amount: d.mode === 'amount' ? d.amount : null, percent: d.mode === 'percent' ? d.percent : null });
    else removes.push(id);
  }
  if (upserts.length) {
    const { error } = await sb.from('goal_allocations').upsert(upserts, { onConflict: 'goal_id,asset_id' });
    if (error) { $('#goal-error').textContent = `Não foi possível guardar as contas. ${error.message}`; return; }
  }
  if (removes.length) await sb.from('goal_allocations').delete().eq('goal_id', gid).in('asset_id', removes);
  $('#goal-sheet').close();
  await loadWealth(); render();
});
$('#goal-delete').addEventListener('click', async () => {
  const g = state.editingGoal;
  if (!g || !confirm(`Apagar o objetivo "${g.name}"? As contas não são afetadas.`)) return;
  await sb.from('goals').delete().eq('id', g.id);
  $('#goal-sheet').close();
  await loadWealth(); render();
});
