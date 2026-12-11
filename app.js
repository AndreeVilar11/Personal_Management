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
import './js/patrimonio.js';
import './js/tarefas.js';
import './js/inicio.js';
import './js/notificacoes.js';

// ---------- arranque ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
init();
