// Ponto de entrada. O código está dividido por áreas em js/:
//   base.js         utilitários, estado, avisos (Desfazer), deslizar para apagar
//   dados.js        sessão, leitura dos dados, fila sem rede
//   aspeto.js       tema, modo privado, tamanho de letra
//   navegacao.js    módulos, grupos e listas, barra de baixo
//   financas.js     lista de movimentos e Resumo
//   despesas.js     folhas de despesa, acerto e fixas
//   orcamento.js    limites    · patrimonio.js contas, saldos e objetivos
//   compras.js      listas de compras · tarefas.js tarefas · inicio.js Início
//   notificacoes.js notificações das tarefas
import { init } from './js/dados.js';
import './js/base.js';
import './js/aspeto.js';
import './js/navegacao.js';
import './js/financas.js';
import './js/despesas.js';
import './js/orcamento.js';
import './js/compras.js';
import './js/refeicoes.js';
import './js/patrimonio.js';
import './js/tarefas.js';
import './js/inicio.js';
import './js/notificacoes.js';

// ---------- arranque ----------
// A app abre com os ficheiros guardados no telemóvel. Quando há uma versão nova no GitHub,
// o telemóvel descarrega-a em segundo plano e aparece o aviso "Atualizar".
if ('serviceWorker' in navigator) {
  const bar = document.getElementById('update-bar');
  let reloading = false;
  const offer = (worker) => {
    bar.hidden = false;
    document.getElementById('update-btn').onclick = () => { bar.querySelector('button').disabled = true; worker.postMessage('skipWaiting'); };
  };
  navigator.serviceWorker.register('sw.js').then((reg) => {
    if (!reg) return; // service worker indisponível (ex.: navegação privada)
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
      });
    });
    // procurar versão nova ao abrir e sempre que se volta à app
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!reloading && !bar.hidden) { reloading = true; location.reload(); }
  });
}
init();
