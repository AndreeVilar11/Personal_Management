import { $, lsGet, lsSet, privacy, setPrivacy, toast } from './base.js';
import { render } from './financas.js';

// ---------- Resumo: secções recolhidas ----------
document.querySelectorAll('.fold > .fold-row').forEach((b) => b.addEventListener('click', () => {
  const sec = b.parentElement;
  sec.classList.toggle('open');
  b.setAttribute('aria-expanded', String(sec.classList.contains('open')));
}));

// ---------- tamanho de letra do sistema (iPhone) ----------
// A app acompanha o tamanho escolhido em Definições → Ecrã e brilho → Tamanho do texto.
(function systemTextSize() {
  if (!window.CSS?.supports?.('font', '-apple-system-body')) return;
  const probe = document.createElement('span');
  probe.style.cssText = 'font:-apple-system-body;position:absolute;visibility:hidden';
  probe.textContent = 'x';
  document.body.append(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  if (px > 0 && px !== 17) document.documentElement.style.fontSize = `${Math.min(Math.max(px / 17, 0.85), 1.4) * 100}%`;
})();

// ---------- aspeto: Automático (como o telemóvel) → Claro → Escuro ----------
const THEMES = ['auto', 'light', 'dark'];
const THEME_LABEL = { auto: 'Aspeto automático (como o telemóvel)', light: 'Modo claro', dark: 'Modo escuro' };
const THEME_ICON = {
  auto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
};
function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = dark ? '#111214' : '#ffffff'; m.removeAttribute('media'); });
  const b = $('#theme-btn');
  if (b) { b.innerHTML = THEME_ICON[t]; b.setAttribute('aria-label', `${THEME_LABEL[t]} · tocar para mudar`); }
}
let theme = THEMES.includes(lsGet('theme')) ? lsGet('theme') : 'auto';
applyTheme(theme);
$('#theme-btn').addEventListener('click', () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  lsSet('theme', theme); applyTheme(theme);
  toast(THEME_LABEL[theme]);
});
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (theme === 'auto') applyTheme('auto'); });

// ---------- modo privado (olho) ----------
const EYE_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function drawPrivacyBtn() {
  const b = $('#privacy-btn');
  b.innerHTML = privacy ? EYE_OFF : EYE_ON;
  b.setAttribute('aria-label', privacy ? 'Mostrar valores' : 'Esconder valores');
  b.setAttribute('aria-pressed', String(privacy));
  document.body.classList.toggle('private', privacy);
}
drawPrivacyBtn();
$('#privacy-btn').addEventListener('click', () => {
  setPrivacy(!privacy);
  lsSet('privacy', privacy ? '1' : '0');
  drawPrivacyBtn(); render();
  toast(privacy ? 'Valores escondidos · toca no olho para os mostrar' : 'Valores visíveis');
});
