# Personal Management — Volta 1 (Finanças)

App web instalável (PWA) para registar despesas partilhadas a 50/50 e ver sempre quem deve a quem.
Base de dados e login: Supabase. Alojamento: GitHub Pages. Custo: 0 €.

## Passo 1 — Base de dados (Supabase, ~5 min)

1. Em supabase.com, cria um projeto novo (região na Europa, por exemplo Frankfurt ou Ireland). Guarda a palavra-passe da base de dados.
2. Abre **SQL Editor → New query**, cola o conteúdo de `supabase/schema.sql` e carrega em **Run**. Deve terminar com "Success".
3. Repete o mesmo com `supabase/migracao-002-despesas-pessoais.sql` depois com `supabase/migracao-003-categorias.sql` `supabase/migracao-004-grupos.sql`, `supabase/migracao-005-resumo-semanal.sql` e `supabase/migracao-006-orcamento.sql`.

## Passo 2 — Contas (só vocês os dois)

1. Vai a **Authentication → Sign In / Providers** e desliga **Allow new users to sign up**. Assim mais ninguém consegue criar conta.
2. Vai a **Authentication → Users → Add user → Create new user**. Cria a tua conta (email + palavra-passe) com **Auto Confirm User** ligado. Repete para a Sónia.

## Passo 3 — Ligar cada conta ao nome

No **SQL Editor**, corre o seguinte, trocando os emails:

```sql
insert into public.members (user_id, name)
select id, 'André' from auth.users where email = 'EMAIL_DO_ANDRE';
insert into public.members (user_id, name)
select id, 'Sónia' from auth.users where email = 'EMAIL_DA_SONIA';
```

## Passo 4 — Configurar a app

Em **Project Settings → API Keys** (ou no botão **Connect**), copia o *Project URL* e a chave *anon / publishable* para o ficheiro `config.js`.

> Podes publicar esta chave sem problema: é pública por natureza. Quem protege os dados são as regras de segurança da base de dados (só os dois membros leem e escrevem) e o registo de novas contas desligado.

## Passo 5 — Publicar (GitHub Pages)

1. No GitHub, o repositório é `AndreeVilar11/Personal_Management`. Tem de ser **público** para o GitHub Pages ser gratuito.
2. Usa **Add file → Upload files** e arrasta todos os ficheiros desta pasta (incluindo `config.js` já preenchido). Depois carrega em **Commit**.
3. Vai a **Settings → Pages → Build and deployment**, escolhe *Deploy from a branch*, depois `main` e `/ (root)`, e carrega em **Save**.
4. Em 1 a 2 minutos a app fica em https://andreevilar11.github.io/Personal_Management/.

## Passo 6 — Instalar nos telemóveis

- **iPhone (Safari):** abre o link, toca em Partilhar e depois em **Adicionar ao ecrã principal**.
- **Android (Chrome):** abre o link, toca no menu ⋮ e depois em **Instalar app**.

Cada um entra com a sua conta uma vez e a sessão fica guardada.

## Como funciona

- **Navegação (versão 8):** a barra de baixo tem os módulos **Início · Finanças · Compras · Tarefas**. Tocar no nome no topo ("Casa ▾", "Supermercado ▾") abre a escolha de grupo ou de lista. Em Finanças, essa folha tem também **+ Novo grupo**, **Despesas fixas** e **Arquivados**. O **Sair** está no Início.
- **Grupos:** **Casa** é o grupo principal, com vista por mês. Os outros grupos (por exemplo, férias) mostram o período todo e têm o seu **próprio saldo e acertos**. Quando o saldo de um grupo chega a zero, aparece **Arquivar grupo**. Os grupos arquivados ficam em Arquivados, só para consulta, e podem ser reabertos.
- **Separadores:** **Movimentos** (saldo com o botão **Acertar**, filtros **Todas · Partilhadas · Só minhas** e a lista de despesas) e **Resumo** (gasto do mês e comparação com o mês anterior, orçamento por categoria, quem pagou e as tuas pessoais por categoria, que só tu vês). O botão **+** regista uma despesa em Movimentos e define um limite no Resumo.
- **Despesas fixas:** ao registar uma despesa no grupo Casa (dividida, conjunta ou pessoal), liga **Repetir todos os meses** para a criar também como fixa. As fixas pessoais só são vistas por quem as cria. A lista das fixas, para alterar, pausar ou apagar, está em **Finanças → «Casa ▾» → Despesas fixas**.
- **Orçamento:** limite por categoria, mensal na Casa (cada mês começa do zero) e para o período todo nos outros grupos. Cada barra tem uma marca que indica onde deviam estar hoje; as despesas fixas contam por inteiro desde o dia em que são lançadas. As cores indicam o estado: verde dentro do ritmo, amarelo adiantados, vermelho acima do limite. Por baixo aparece o gasto das categorias sem limite. Entram as despesas divididas, as da conta conjunta e as pessoais marcadas "no orçamento".
- **+**: escreves a descrição e o valor e escolhes o tipo de despesa:
  - **Dividir:** pago por ti e dividido a 50/50. É o tipo por defeito.
  - **Conjunta:** paga pela conta conjunta. Conta para o resumo, mas não mexe no saldo.
  - **Pessoal:** só tu vês e não entra no saldo. Aparece na lista com a etiqueta "Pessoal" e é o tipo por defeito quando o filtro **Só minhas** está ativo. Se marcares **Incluir no orçamento conjunto**, a Sónia passa a ver a despesa, para entrar no orçamento, mas só tu a podes editar.
- **Categoria (obrigatória):** escolhes um dos botões; as categorias mais usadas aparecem primeiro e "Outros" serve para tudo o resto. Se a descrição já foi usada antes, a categoria vem escolhida automaticamente. **+ Nova** cria uma categoria que fica disponível para os dois.
- **Por classificar:** as despesas registadas antes das categorias aparecem com essa etiqueta. O aviso laranja em Movimentos abre-as uma a uma para as classificares.
- **Mais opções** (no registo): servem para mudar a data ou quem pagou.
- **Tocar numa despesa**: abre-a para editar ou apagar (qualquer um dos dois pode).
- **Registar acerto**: quando um paga ao outro. O valor vem preenchido com o saldo e dá para alterar se for um pagamento parcial. Para apagar um acerto, toca nele na lista.
- **Fixas**: as despesas recorrentes são lançadas automaticamente no dia do mês indicado, uma única vez por mês. Uma fixa criada depois do dia deste mês só começa no mês seguinte, por isso a deste mês regista-se à mão.
- O outro telemóvel atualiza sozinho quando alguém regista algo.

## Cuidados

- **Cópias de segurança:** o plano gratuito do Supabase não faz backups. Uma vez por mês, vai a **Table Editor → expenses → Export to CSV**. Uma exportação automática fica para uma próxima volta.
- **Pausa por inatividade:** o Supabase pausa projetos gratuitos ao fim de 1 semana sem uso. Com uso diário isso não acontece. Se acontecer, os dados ficam guardados e basta carregar em **Resume project** no painel.
- **Atualizar a app:** depois de substituir ficheiros no GitHub, aumenta o número da versão em `sw.js` (por exemplo de `personal-management-v3` para `personal-management-v4`), para os telemóveis receberem a versão nova.

## Atualizar para a versão 2 (despesas pessoais)

1. No Supabase, abre o **SQL Editor** e corre `supabase/migracao-002-despesas-pessoais.sql`.
2. No GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`. Mantém o teu `config.js`.
3. Fecha a app e abre-a de novo.


## Atualizar para a versão 3 (categorias)

1. No Supabase, abre o **SQL Editor** e corre `supabase/migracao-003-categorias.sql`.
2. No GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`. Mantém o teu `config.js`.
3. Fecha a app e abre-a de novo. Depois toca em **Classificar** no aviso laranja para classificar as despesas antigas.

## Atualizar para a versão 4 (menu lateral e grupos)

1. No Supabase, abre o **SQL Editor** e corre `supabase/migracao-004-grupos.sql`. Todas as despesas e acertos que já existem passam para o grupo **Casa**.
2. No GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`. Mantém o teu `config.js`.
3. Fecha a app e abre-a de novo.

## Resumo semanal por email

Ao domingo, por volta das 18h, chega aos dois um email com o saldo de cada grupo, as maiores despesas da semana e quantas despesas estão por classificar. A configuração está em `apps-script/LEIA-ME.md`.

## Atualizar para a versão 5 (orçamento e navegação simplificada)

1. No Supabase, abre o **SQL Editor** e corre `supabase/migracao-006-orcamento.sql`.
2. No GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`. Mantém o teu `config.js`.
3. No Apps Script, substitui o conteúdo de `Código.gs` pelo novo `apps-script/Resumo.gs`, para o email de domingo passar a incluir o orçamento.
4. Fecha a app e abre-a de novo. No separador **Resumo**, toca em **+** para definir os limites.

## Atualizar para a versão 6 (Movimentos e Resumo)

1. No Supabase, abre o **SQL Editor** e corre `supabase/migracao-007-fixas-pessoais.sql`.
2. No GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`. Mantém o teu `config.js`.
3. Fecha a app e abre-a de novo.

## Compras (versão 7)

- **Abrir:** separador **Compras** na barra de baixo. Toca no nome da lista no topo para mudar de lista; cada uma mostra o número de artigos por comprar.
- **Adicionar:** escreve no campo do topo e carrega em Enter. "6 Leite" ou "Leite x6" guardam logo a quantidade. Enquanto escreves aparecem sugestões. Com o campo vazio aparecem os **Habituais**, os artigos mais usados nessa lista: um toque adiciona.
- **No supermercado:** toca no círculo para meter no carrinho. O artigo fica riscado em "No carrinho", e tocar outra vez desfaz. Toca no nome para mudar a quantidade, escrever uma nota ou apagar.
- **No fim:** **Limpar comprados** arruma a lista. Os artigos não se perdem: alimentam os Habituais. Quando tudo estiver no carrinho, aparece **Registar despesa**, que abre uma despesa já preenchida com o nome e a categoria da lista. Só falta o valor.
- **Listas:** **+ Nova lista** na escolha de listas (toque no nome no topo); o **⋯** no topo altera o nome, a categoria ou apaga a lista.

### Atualizar para a versão 7
1. No Supabase, abre o **SQL Editor** e corre `supabase/migracao-008-compras.sql`.
2. No GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`. Mantém o teu `config.js`.
3. Fecha a app e abre-a de novo.

## Início e navegação (versão 8)

- **Início:** a saudação, os atalhos **+ Nova despesa** e **+ Adicionar artigo**, o cartão **Finanças · Casa** (saldo, orçamento do mês e despesas por classificar) e o cartão **Compras** (listas com artigos por comprar). Cada linha leva ao sítio certo. As despesas pessoais nunca aparecem no Início.
- **Finanças:** **Movimentos · Resumo** é um seletor no topo do ecrã; o mês vale para os dois.

### Atualizar para a versão 8
No GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`. Não há SQL novo. Fecha a app e abre-a de novo.

## Tarefas (versão 9)

- **Abrir:** separador **Tarefas** na barra de baixo. O número no ícone conta as tuas tarefas atrasadas e de hoje.
- **Criar:** botão **+**. Escolhe o **responsável** (tu, a Sónia ou os dois), **quando** (Hoje, Amanhã, Próxima segunda, Sem data ou uma data à escolha) e se a tarefa se **repete** (todos os dias, semanal, quinzenal, mensal ou anual). A nota é opcional.
- **Concluir:** toca no círculo. Se a tarefa se repete, a próxima aparece logo. Feita com atraso, a próxima conta a partir de hoje; feita antes do prazo, conta a partir do prazo. Tocar outra vez desfaz.
- **Organização:** **Atrasadas · Hoje · Próximas · Sem data · Feitas nos últimos 7 dias**, com o filtro **Minhas / Todas**. "Minhas" inclui as tarefas de "os dois".
- **Lembretes:** um email às 8h a cada um, com as suas tarefas atrasadas e de hoje, e as tarefas também no resumo de domingo. A configuração está em `apps-script/LEIA-ME.md`.

### Atualizar para a versão 9
1. No Supabase, abre o **SQL Editor** e corre `supabase/migracao-009-tarefas.sql`.
2. No GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`.
3. No Apps Script, substitui `Código.gs` pelo novo `Resumo.gs`; depois executa `sendDailyTasks` (teste) e `setupDailyTrigger` (uma vez).
4. Fecha a app e abre-a de novo.

## Património e objetivos (versão 10)

- **Abrir:** Finanças → **Património**, o terceiro separador do seletor no topo.
- **Contas e investimentos:** o **+** adiciona uma conta ou um investimento. Para cada um escolhes o tipo (conta à ordem, depósito/poupança, PPR, certificados, ETFs e ações ou outro), de quem é (tua ou da família) e quem vê:
  - **Partilhada:** a Sónia vê a conta e o valor.
  - **Só o total:** a Sónia não vê a conta, só a soma no total da família.
  - **Privada:** só tu vês, e a conta não entra no total da família.
- **Uma vez por mês:** **Atualizar saldos**. Os valores vêm preenchidos com o último registo; mudas só o que mudou. O **reforço** (opcional) é o dinheiro que puseste nesse mês e permite separar o que poupaste do que o investimento rendeu.
- **No ecrã:**
  - o total da família, igual para os dois, com a variação face ao mês anterior separada em reforço e valorização;
  - a evolução dos últimos meses e as barras mensais, com o reforço numa cor, a valorização noutra e as quedas abaixo do zero;
  - o portefólio por tipo e as contas.
- **Objetivos:** **+ Novo objetivo**, com o valor a atingir e, se quiseres, uma data. Em "De onde vem o dinheiro", escolhes para cada conta tua **Nada**, **Tudo**, um **Valor** ou uma **%**. O objetivo mostra quanto falta, quanto precisam por mês para chegar à data e onde chegam ao ritmo dos últimos 3 meses.
- **Início:** mostra o progresso dos objetivos e avisa quando faltam saldos do mês.

### Atualizar para a versão 10
1. No Supabase, abre o **SQL Editor** e corre `supabase/migracao-011-patrimonio.sql`.
2. No GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`.
3. Fecha a app e abre-a de novo.

## Notificações das tarefas (versão 11)

**O que chega ao telemóvel:**
- Às **10h**, as tarefas de hoje e as atrasadas de cada pessoa. Quem não tiver tarefas não recebe nada. Esta notificação substitui o email das 8h; o resumo de domingo continua por email.
- Um aviso quando o outro **cria uma tarefa para ti**, **passa uma tarefa para ti** ou cria uma tarefa para os dois.
- Um aviso quando o outro **conclui uma tarefa** que também é tua: uma dos dois, uma tua, ou uma que tu criaste.

Tocar na notificação abre a app nas Tarefas.

**Telemóveis:**
- **iPhone:** precisa do iOS 16.4 ou mais recente e da app aberta a partir do ecrã principal.
- **Android:** funciona no Chrome. Convém adicionar a app ao ecrã principal (⋮ → Adicionar ao ecrã principal).

### Atualizar para a versão 11

1. **Base de dados:** no Supabase, abre o **SQL Editor** e corre `supabase/migracao-012-notificacoes.sql` e depois `supabase/migracao-012b-notificacoes-permissoes.sql`.
2. **Função de envio:**
   1. No Supabase, abre **Edge Functions** → **Deploy a new function** → **Via Editor**.
   2. Dá-lhe o nome `notificacoes`, exatamente assim. Apaga o código de exemplo, cola o conteúdo de `supabase/functions/notificacoes/index.ts` e carrega em **Deploy**.
   3. Na página da função, abre **Settings**, desliga **Verify JWT** (ou "Enforce JWT verification") e guarda. A função verifica sozinha quem a chama.
3. **Chaves:** em **Edge Functions** → **Secrets**, adiciona dois segredos com os valores do ficheiro `chaves-notificacoes.txt`: `VAPID_PUBLIC_KEY` e `VAPID_PRIVATE_KEY`.
4. **App:** no GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`.
5. **Apps Script:** substitui o código pelo novo `Resumo.gs` e executa **setupDailyTrigger** uma vez, para passar o lembrete para as 10h. Vê `apps-script/LEIA-ME.md`.
6. **Em cada telemóvel:**
   1. Fecha a app e abre-a de novo a partir do ecrã principal.
   2. No **Início**, toca em **Ativar notificações das tarefas** e aceita.
   3. Fica a indicação "Notificações das tarefas ativas neste telemóvel".
7. **Testar:** a Sónia cria uma tarefa para ti e tu recebes o aviso. Para testar o lembrete das 10h, executa **sendDailyTasks** no Apps Script.

Quem **sai da sessão** num telemóvel deixa de receber as notificações nesse telemóvel. Para desligar sem sair, usa **Desligar** no Início.

## Versão 12 — design «Simples»
- **Interface neutra:** inspirada no Things 3 e no Copilot Money. A cor fica só para o que tem significado: verde para o que te devem, laranja para atenção, vermelho para o que passou do limite.
- **Listas sem caixas,** com divisórias finas, e um número grande por ecrã.
- **Topo de cada módulo:** o nome do módulo em grande, à esquerda, e por baixo o grupo ou a lista atual. Toca nele para mudar.
- **Sem frases de ajuda permanentes** ("Toca em…"); ficam só os textos dos ecrãs vazios.
- **Valores** sempre com separador de milhares, por exemplo 1 300,00 €.

Para atualizar: no GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`.

## Versão 13 — design, fases 1 e 2
- **Cores:** mais contraste no modo claro; o cinzento, o verde e o laranja cumprem 4,5:1.
- **Modo escuro:** fundo cinzento muito escuro em vez de preto puro.
- **Letra:** 6 tamanhos em vez de 30; os valores em dinheiro ficam alinhados de linha para linha.
- **Apagar:** despesas, acertos, tarefas e artigos apagam-se logo, com "Desfazer" durante 5 segundos. As contas, as listas, os objetivos e os limites continuam a pedir confirmação.
- **Avisos:** ao guardar aparece um aviso curto, por exemplo "Despesa guardada", "Tarefa concluída · Desfazer" ou "Acerto registado".
- **Tarefas:** campo rápido no topo, por exemplo "Regar plantas amanhã", "Ligar ao canalizador sexta para a Sónia", "Limpar a casa para os dois sábado" ou "Renovar seguro 20/1". Sem data indicada, a tarefa fica para hoje; para não ter data, escreve "sem data".

Para atualizar, substitui `app.js`, `index.html`, `styles.css` e `sw.js` no GitHub.

## Versão 14 — deslizar para apagar
Nas despesas, nos acertos, nas tarefas e nos artigos das Compras:
- **Deslizar a linha para a esquerda** mostra o botão vermelho "Apagar".
- **Deslizar até ao fim** apaga logo, com "Desfazer" durante 5 segundos.
- **Largar a meio, ou tocar fora,** fecha a linha.

Nos grupos arquivados e no Início, as linhas não deslizam.

Para atualizar, substitui `app.js`, `styles.css` e `sw.js` no GitHub.

## Versão 15 — design, fase 3
- **Nova despesa:** uma só fila de escolhas, **A meias · Deve tudo · Conjunta · Pessoal**. A frase por baixo diz quem fica a dever e acompanha quem pagou em "Mais opções". Nos grupos que não são a Casa: A meias · Deve tudo · Conjunta.
- **Lista de despesas:** as "deve tudo" mostram só "Sónia deve tudo" ou "Deves tudo". Quem pagou fica implícito, porque é sempre o outro.
- **Topo:** o título grande encolhe para uma linha pequena ao fazer scroll e volta a crescer no topo.

Para atualizar, substitui `app.js`, `index.html`, `styles.css` e `sw.js` no GitHub.

## Versão 16 — usabilidade
1. **Nova despesa:** o valor vem primeiro, em grande, com o teclado numérico. Ao escrever a descrição aparecem as despesas anteriores parecidas; um toque preenche a descrição, a categoria e o tipo.
2. **Círculos de concluir e riscar:** aceitam o toque numa área de 44 px; o desenho fica igual.
3. **Tarefas:** se concluir uma tarefa falhar, aparece um aviso em vez de uma janela.
4. **Sem rede:** aparece uma faixa no topo. As despesas novas ficam guardadas no telemóvel ("por enviar") e são enviadas quando a ligação voltar, sem duplicar.
5. **iPhone:** a app acompanha o tamanho de letra escolhido em Definições → Ecrã e brilho → Tamanho do texto.
6. **Resumo:** "Despesas fixas" tem linha própria, com o número de fixas e o total por mês.
7. **Resumo:** "Quem pagou" e "As tuas pessoais" ficam recolhidos, com o resumo numa linha; um toque abre o detalhe.

Para atualizar, substitui `app.js`, `index.html`, `styles.css` e `sw.js` no GitHub.

## Versão 17 — efeito de cada despesa no saldo
- **Na lista de despesas:** o total fica a preto e, por baixo, aparece o efeito no teu saldo, como no Splitwise. A verde, "emprestaste 17,10 €"; a vermelho, "ficas a dever 4,45 €". Cada pessoa vê a sua posição.
- **Sem cor, porque não mexem no saldo:** as da conta conjunta ("não conta no saldo") e as pessoais ("só teu"). Os acertos aparecem como "Sónia pagou-te" ou "Pagaste à Sónia", com "acerta o saldo" por baixo.
- **Despesas a meias:** já não mostram "pago por …", porque o verde ou o vermelho já o dizem.
- **Modo escuro:** desde a v13, o verde e o vermelho usavam os tons do modo claro, mais escuros. Agora voltam aos tons claros, mais legíveis.

Para atualizar, substitui `app.js`, `styles.css` e `sw.js` no GitHub.

## Versão 18 — correções e aspeto
1. **Despesas fixas:** voltam a abrir para editar e apagar. A v16 tinha apagado sem querer os campos "Descrição" e "Valor" desta folha. Apagar uma fixa passa a ter "Desfazer", e as despesas já lançadas ficam.
2. **Apagar o lançamento de uma fixa** (por exemplo, a deste mês) já não o faz voltar a aparecer: esse mês fica "saltado" e a fixa continua nos meses seguintes. O "Desfazer" repõe tudo. Requer a migração 013.
3. **A app abre sempre no Início.** Tocar numa notificação continua a abrir as Tarefas.
4. **Aspeto:** no Início, o botão redondo ao lado de "Olá, André" muda entre Automático (como o telemóvel), Claro e Escuro. A escolha fica guardada em cada telemóvel.

Para atualizar:
- No Supabase, abre o **SQL Editor** e corre `supabase/migracao-013-fixas-saltar-mes.sql`.
- No GitHub, substitui `app.js`, `index.html`, `styles.css` e `sw.js`.

## Versão 19 — deslizar nas despesas fixas
- **Despesas fixas:** a lista do Resumo passa também a deixar deslizar para a esquerda para apagar, com "Desfazer".
- **Botão "Apagar":** quando a linha fica meio aberta, tocar no botão vermelho passa a apagar. Antes só fechava a linha, em todas as listas.
- **Avisos:** os avisos ("Apagaste… · Desfazer") aparecem por cima das folhas abertas, em vez de ficarem escondidos por trás.

Para atualizar, substitui `app.js`, `index.html`, `styles.css` e `sw.js` no GitHub.

## Versão 20 — linguagem "mosaico" (só aspeto)
- **Início em mosaico:**
  - um cartão por módulo: o saldo em grande, o orçamento em % e as compras lado a lado, os objetivos e as tarefas de hoje;
  - tudo o que lá estava continua lá: cada lista de compras, os objetivos com o texto completo, as despesas por classificar e os saldos por atualizar;
  - os atalhos levam aos mesmos sítios de antes.
- **Toda a app:** fundo cinzento-claro (preto no escuro) com o conteúdo em cartões, como nos Definições do iPhone. No modo escuro, as zonas separam-se pela cor dos cartões.
- **Cor de cada módulo:** Finanças a verde, Compras a laranja, Objetivos a roxo e Tarefas a azul, nos ícones do Início, no título do topo e no separador ativo da barra de baixo.
- **Sem mudanças na forma de usar.**

Para atualizar, substitui `app.js`, `index.html`, `styles.css` e `sw.js` no GitHub.

## Versão 21 — modo privado
- No Início, o botão do **olho** (ao lado do botão de aspeto) esconde todos os valores em dinheiro da app, que passam a aparecer como "•••• €". Ficam à vista as percentagens, as barras, os nomes e as datas. Toca outra vez para os mostrar.
- A escolha fica guardada em cada telemóvel até a mudares.
- Ao abrir uma despesa para editar, o valor aparece no campo, porque é preciso para o alterar.

Para atualizar, substitui `app.js`, `index.html`, `styles.css` e `sw.js` no GitHub.

## Versão 22 — robustez
- **Cópia de segurança semanal no teu Google Drive.**
  - Todos os domingos de madrugada, o Apps Script guarda na pasta «Cópias — Família Da Costa Vilar» um ficheiro com os dados da app: despesas, fixas, acertos, orçamento, compras, tarefas, contas, saldos e objetivos.
  - Ficam as 8 cópias mais recentes, cerca de 2 meses. As mais antigas vão para o Lixo do Drive.
  - A cópia contém o que tu vês na app. As despesas pessoais da Sónia e as contas que ela tem como privadas não entram na tua cópia.
  - Instalação: ver `apps-script/LEIA-ME.md`, secção «Cópia de segurança semanal».
- **Correção:** ao apagar uma despesa fixa a partir da folha dela, o botão «Desfazer» aparecia mas não respondia ao toque. Agora responde.
- **Testes automáticos** em `testes/`: a app verdadeira, num browser, contra uma base de dados verdadeira. Ver `testes/LEIA-ME.md`.
- **Código dividido** em ficheiros por área, na pasta `js/`. O `app.js` passa a só arrancar a app. O código é o mesmo, só mudou de sítio. A forma de usar não muda.

Para atualizar:
1. **Supabase:** corre `supabase/migracao-014-copia-seguranca.sql` no SQL Editor.
2. **GitHub:** substitui `app.js`, `sw.js` e `README.md` e envia a pasta `js/` inteira. A pasta `testes/` é opcional. Sem a pasta `js/`, a app não abre.
3. **Apps Script:** ver `apps-script/LEIA-ME.md`.

### Versão 22.1 — correção dos filtros das Tarefas
- Ao tocar em «Minhas» ou «Todas» nas Tarefas, os dois botões ficavam marcados. Os botões de filtro das Despesas estavam a reagir também aos toques nos das Tarefas. Agora cada filtro só mexe no seu ecrã.

Para atualizar, substitui `js/financas.js` e `sw.js` no GitHub.

## Versão 23 — coerência e usabilidade
- **Tarefas:** o campo de nova tarefa tem um **+** ao lado, como nas Compras. Com texto escrito, o + guarda a tarefa. Com o campo vazio, abre a folha completa (pessoa, data, repetir, nota). O + flutuante das Tarefas sai.
- **Palavras:** «Dividido» em todo o lado (despesas e fixas) e «Minhas» nos dois filtros.
- **Cores:**
  - as barras do orçamento e dos objetivos têm cor também no modo escuro;
  - os objetivos usam o roxo do módulo;
  - a valorização no gráfico do Património passa a verde;
  - o âmbar fica só para avisos.
- **Menos repetição:**
  - nas Tarefas, as linhas já não dizem «Hoje» na secção Hoje nem «Sem data» na secção Sem data;
  - no Resumo, as categorias do grupo «Sem limite» já não repetem «Sem limite».
- **Folha do objetivo:**
  - o valor aparece como «40 000»;
  - Nada / Tudo / Valor / % passam a segmento, como «Dividido / Deve tudo»;
  - o texto de ajuda foi corrigido.
- **Nova despesa:**
  - o «€» fica logo a seguir ao valor;
  - «Repetir todos os meses» passa a ser um interruptor;
  - «Mais opções» tem uma seta como o resto da app.
- **Letra:** toda a app usa os 6 tamanhos e 3 pesos da escala.
- **Toques:** «+ Novo objetivo», «Atualizar saldos», «Limpar comprados», «Sair» e as listas de compras no Início respondem numa zona de 44 px.
- **Início:** no cartão Orçamento, o valor fica alinhado com o do cartão Compras.

Para atualizar, substitui `index.html`, `styles.css`, `sw.js` e, dentro da pasta `js/`, `despesas.js`, `financas.js`, `orcamento.js`, `patrimonio.js` e `tarefas.js`.

## Versão 24 — performance
Medido com 3 anos de dados (5 500 despesas) e 80 ms de atraso por pedido, como num telemóvel em 4G:

| | Antes | Agora |
|---|---|---|
| Abrir a app até ver o Início | 750 ms | cerca de 100 ms (com os últimos dados guardados) |
| Pedidos ao guardar uma despesa | 25, e mais cerca de 25 com o eco do tempo real | 14, sem eco |
| Pedidos ao mudar de mês | 24 | 3 |
| Tempo na base de dados por recarga | cerca de 90 ms | cerca de 19 ms |

- **Recarregar só o que mudou.** Guardar uma despesa recarrega as Finanças, mudar de mês traz só as despesas desse mês, e os avisos de tempo real recarregam só o módulo que mudou. O aviso que chega por causa de uma alteração feita no próprio telemóvel é ignorado.
- **Arranque em paralelo.** Os pedidos ao abrir a app já não esperam uns pelos outros.
- **Biblioteca do Supabase dentro da app** (`js/supabase-lib.js`, versão 2.120.0). Deixa de vir do esm.sh a cada arranque, por isso a app abre mesmo que esse site esteja em baixo.
- **Abre instantâneo.**
  - A app mostra logo os últimos dados guardados no telemóvel e atualiza-os em segundo plano. Ao sair da conta, esses dados são apagados.
  - Os ficheiros da app vêm do telemóvel. Quando há uma versão nova no GitHub, aparece uma barra azul «Há uma versão nova da app · Atualizar».
- **Base de dados (migração 015).** As regras de acesso passam a verificar «és membro?» uma vez por consulta, e não uma vez por linha. As regras ficam iguais.
- **Correção:** «Sair» ficava parado em browsers sem service worker, como na navegação privada.

Para atualizar:
1. **Supabase:** corre `supabase/migracao-015-performance.sql` no SQL Editor.
2. **GitHub, primeiro a pasta `js`:** entra na pasta `js` e envia, num só envio, os 11 ficheiros da pasta `js` do zip. Um deles é novo: `supabase-lib.js`.
3. **GitHub, depois a raiz:** envia `app.js`, `index.html`, `styles.css`, `sw.js` e `README.md`. O `config.js` e o `manifest.webmanifest` são teus e ficam como estão.
4. Abre a app. Deve aparecer a barra azul «Atualizar». Toca nela e a app passa para a versão 24.

## Versão 25 — para quem, na tarefa rápida
- Ao escrever uma tarefa no campo rápido, aparecem por baixo três botões: «Eu · Sónia · Os dois».
  - Começam em «Eu».
  - Se a frase disser «para a Sónia» ou «para os dois», o botão certo marca-se sozinho.
  - Um toque noutro botão muda a pessoa, sem escrever nada.
  - Depois de guardar, a próxima tarefa volta a começar em «Eu».
- Com o campo vazio, os botões não aparecem e o ecrã fica como antes.
- O exemplo no campo passa a ser «Regar amanhã para a Sónia», e a linha de confirmação diz «toca + para guardar».

Para atualizar: na raiz, envia `index.html`, `styles.css`, `sw.js` e `README.md`. Na pasta `js`, envia `tarefas.js`. Faz os dois envios com uns minutos de intervalo, para o GitHub Pages não falhar. Ao abrir a app, toca em «Atualizar».

## Versão 26 — plano do ano
Modelo de orçamento escolhido a partir da investigação: planear por ano, acompanhar por mês. Está no documento do projeto, com as fontes.

- **Plano do ano** (Resumo → «Plano de 2027»):
  - o rendimento líquido da casa por mês, recebido em 12 ou 14 meses, e os extras por ano;
  - o dinheiro pessoal de cada um por mês;
  - as férias por ano.
  - A app reparte os subsídios pelo ano e mostra quanto sobra por mês para poupar: rendimento menos fixas, dia a dia, irregulares e pessoal.
- **Despesas irregulares:** uma categoria pode ter limite **por ano** em vez de por mês (Carro, Prendas e festas, Saúde…). Aparecem no bloco «Irregulares · 2027» e não estragam o mês em que caem. As férias contam a soma dos grupos de viagem. Há duas categorias novas: **Carro** e **Prendas e festas**.
- **Limites com histórico:** mudar ou remover um limite vale a partir do mês corrente. Os meses anteriores continuam comparados com os limites que tinham.
- **Fecho do mês:** na primeira semana de cada mês, o Resumo mostra o mês anterior fechado: quanto sobrou face ao plano, as categorias com e sem limite, as fixas e as que passaram o limite.
- **Rever limites:** sugestões a partir da média dos últimos meses completos, até 3; o primeiro mês de registos, incompleto, fica de fora.
  - subir, se passaram o limite na maioria dos meses;
  - descer, se ficaram mais de 15% abaixo em todos;
  - criar, para categorias sem limite com gasto regular;
  - manter, nos outros casos.
  - Aceitam ou ajustam um a um.
- **Ritmo em palavras:** «Dentro do ritmo» ou «Acima do ritmo», em vez de «restam 37,42 €».
- **As tuas pessoais:** com plano, mostra o que já gastaste do teu dinheiro pessoal do mês. Só tu vês.
- O Início e o resumo de domingo usam só os limites mensais em vigor.

Para atualizar:
1. **Supabase:** corre `supabase/migracao-016-plano-anual.sql` no SQL Editor.
2. **GitHub, raiz:** envia `index.html`, `styles.css`, `sw.js` e `README.md`.
3. **Espera uns 3 minutos**, até a publicação ficar verde em Actions.
4. **GitHub, pasta `js`:** envia `base.js`, `dados.js`, `financas.js`, `inicio.js` e `orcamento.js`.
5. Abre a app e toca em «Atualizar».

### Versão 26.1 — aviso quando o orçamento não pode ser lido
- Se a app não conseguir ler os limites, o plano ou os gastos por mês, mantém o que tinha e mostra um aviso, em vez de dizer «Ainda sem limites». Quando a causa é uma migração por correr no Supabase, o aviso diz isso.

Para atualizar: na raiz, envia `sw.js` e `README.md`. Espera uns 3 minutos. Na pasta `js`, envia `dados.js`.

### Versão 27 — folha aberta, ecrã de trás parado
- No iPhone, deslizar dentro de uma folha (por exemplo, a de nova despesa) fazia deslizar também a lista por trás. Agora, enquanto há uma folha aberta, a página de trás fica presa; ao fechar, volta exatamente ao sítio onde estava.

Para atualizar: na raiz, envia `styles.css`, `sw.js` e `README.md`. Espera uns 3 minutos. Na pasta `js`, envia `base.js` e `notificacoes.js`.

### Versão 28 — meses dos subsídios
- Com «14 meses», o Plano pergunta em que meses entram os subsídios. Por omissão: férias em junho e Natal em novembro.
- O planeamento continua a repartir o rendimento do ano por 12, para os limites não dependerem do mês. Uma nota diz quanto entra nos meses normais e quanto entra a mais nos meses dos subsídios.
- O **fecho do mês** usa o que entrou de facto: o líquido normal, mais o subsídio no mês em que é pago. O «sobrou» bate com o que veem no banco.
- A migração `supabase/migracao-017-meses-subsidios.sql` já foi aplicada diretamente no Supabase.

Para atualizar: na raiz, envia `index.html`, `styles.css`, `sw.js` e `README.md`. Espera uns 3 minutos. Na pasta `js`, envia `base.js` e `orcamento.js`.

## Versão 29 — entradas extra
- No Plano, o campo «Extras por ano» dá lugar a uma lista de **Entradas extra**, como prémios ou rendas. Cada entrada tem um nome e é:
  - **Certa:** valor anual conhecido, repartido pelos meses em que entra, com uma percentagem em cada um. Ao escolher os meses, a app reparte 100% por igual; depois ajustam à mão, e a app só deixa guardar quando a soma der 100%. Conta no plano e, no fecho do mês, entra no mês em que é paga.
  - **Variável:** não conta no plano. Os meses em que costuma entrar servem para o fecho do mês lembrar «chegou? registar». Quando chega, regista-se o valor recebido na folha da entrada, e esse valor entra no fecho desse mês.
- O fecho do mês mostra «Entraram X (com Y de entradas extra)».
- A cópia de segurança semanal passa a levar também as entradas extra.
- A migração `supabase/migracao-018-entradas-extra.sql` já foi aplicada diretamente no Supabase.

Para atualizar: na raiz, envia `index.html`, `styles.css`, `sw.js` e `README.md`. Espera uns 3 minutos. Na pasta `js`, envia `base.js`, `dados.js` e `orcamento.js`.

## Versão 30 — refeições da semana
- Nas Compras, um seletor **Lista · Refeições** no topo. A barra de baixo continua com quatro módulos.
- **Refeições** mostra a semana de segunda a domingo, com almoço e jantar em cada dia, e setas para mudar de semana. Hoje fica destacado e os dias que já passaram ficam esbatidos.
- Tocar numa refeição abre a folha do prato: o nome (com sugestões dos pratos já feitos) e os ingredientes, só os nomes, sem quantidades. Os ingredientes ficam guardados com o prato: da próxima vez que escreverem o mesmo prato, vêm sozinhos. «Tirar» apaga a refeição desse dia, mas o prato continua guardado.
- **O que falta comprar** junta os ingredientes da semana, de hoje em diante, sem repetidos e com os dias em que entram. Marca-se o que falta em casa e entra tudo de uma vez na lista escolhida (o Supermercado por omissão). O que já está por comprar aparece como «já na lista»; o que estava no carrinho volta para «por comprar».
- No Início, o cartão **Refeições de hoje** mostra o almoço e o jantar de hoje. Só aparece depois de começarem a usar as refeições.
- A cópia de segurança semanal passa a levar também os pratos e as refeições.
- Migração `supabase/migracao-019-refeicoes.sql` (só acrescenta as tabelas `dishes` e `meals`).
- Testes: `testes/e2e_refeicoes.py` (44 verificações), juntos ao `testes/correr.sh`.

Para atualizar: na raiz, envia `index.html`, `styles.css`, `sw.js`, `app.js` e `README.md`. Espera uns 3 minutos. Na pasta `js`, envia `base.js`, `dados.js`, `financas.js`, `navegacao.js`, `compras.js`, `inicio.js` e `refeicoes.js` (este é novo).
