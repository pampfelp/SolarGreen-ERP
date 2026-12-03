# Relatório diário do ERP: plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam caixa de seleção (`- [ ]`) para acompanhamento.

**Objetivo:** todo dia às 7h (Belém), o Apps Script calcula seis indicadores do ERP e manda um e-mail HTML ao Felipe.

**Arquitetura:** as regras ficam em módulos puros em `js/` (sem DOM, rede nem Firestore), testados em Node. O `legado/CODE GS.txt` traz uma cópia literal de cada módulo, e o teste falha se a cópia divergir. O padrão é o mesmo do `js/supervisor-regras.js`. No Apps Script, `relatorioDiarioEnviar()` lê o Firestore, chama as regras, monta o HTML e envia pelo `MailApp`. Não há coleção nova, regra nova no Firestore nem tela nova.

**Stack:** JavaScript puro em UMD (`module.exports` + `root.X`), `node:assert/strict`, Google Apps Script (`fbConfig_`, `fsListar_`, `fsConsulta_`, `MailApp`, `ScriptApp`).

**Spec:** os seis itens pedidos pelo Felipe em 03/12/2026, com as decisões abaixo. As decisões vieram da conversa e do código da main `9c7afea`.

| # | Item pedido | Decisão |
|---|---|---|
| 1 | Clientes em Serviço Agendado sem agendamento ou com OS concluída; dos concluídos, quem pagou e quem deve | Lead do pipeline Comercial com `Etapa === 'Serviço Agendado'`. Só contam as OS do cliente (`agendamentos.IdCliente`) com `Data Inicio` igual ou posterior à última entrada do lead nessa etapa (`Transicoes`), sem `Cancelado`. Cada lead cai em um grupo: **em agenda** (tem OS `Agendado` ou `Em Andamento`), **concluída** (a OS mais recente é `Concluído`) ou **sem OS**. A situação de pagamento das concluídas vem de `SGCobrancaRegra.classificar`: `quitada` = pagou; `em_aberto` = "sem pagamento registrado"; `a_conferir` e `diferenca` = "a conferir"; `sem_valor` e `sem_cobranca` aparecem separados |
| 2 | Clientes com quem cada vendedor falou ontem (lembretes, movimentações e atividades) | Conversa pela regra que o ERP já usa (`calcularConversasPropostas`): no máximo 1 por lead por dia; conta transição fora de `Novo Lead`, `Tentativa de Contato` e `Perdido`, e atividade `Conversa no WhatsApp` ou `Ligação`. `Interação com disparo` não conta (decisão de 26/11). A conversa vai para o `IdVendedor` do lead, porque o item da atividade não guarda quem registrou. Lembretes são os avisos do supervisor (`notificacoes`, `tipo` começando por `supervisor_`) enviados ontem, numa linha à parte: lembretes recebidos e quantos desses leads tiveram conversa |
| 3 | Clientes que entraram pela Black e não fecharam venda | Entrou pela Black = lead com disparo de `modelo` igual a `black_plantao_solar_2026_11` ou `black_plantao_solar_img_2026_11`, os dois nomes exatos, porque `fsConsulta_` só compara igualdade. O disparo precisa ter `respondeuEm` ou `tocouEm` preenchido. Disparo sem `idOportunidade` fica fora; é o caso do teste mandado ao Felipe. Não fechou = lead fora de etapa com `Papel === 'ganho'` e cliente sem venda com `DataVenda` a partir do dia do disparo |
| 4 | Perspectiva de gastos: serviços executados na semana anterior + contas a pagar desta semana, contra as entradas dos serviços agendados para esta semana | Semana de segunda a domingo. **Custo das OS executadas na semana passada:** OS `Concluído` com `Data Inicio` na semana anterior → vendas ligadas (`OsVinculadas`, ou por cliente e serviço, pela regra da cobrança) → `custos_venda.IdVenda`, cada venda contada uma vez, separando `Pago` de `Aguardando Pagamento`. **Custo estimado da OS sem custo lançado:** quando a OS concluída na semana passada não tem venda ligada, ou tem venda sem custo, o custo dela é a média do custo por OS do mesmo `IdServico` nos últimos 90 dias. Essa média sai das OS concluídas com custo lançado. Exemplo: a vistoria tem um valor médio pago ao técnico (Felipe, 03/12). Serviço sem histórico fica "sem estimativa", contado à parte. **Contas a pagar desta semana:** `custos_venda` em `Aguardando Pagamento` com `Data` nesta semana, mais `custo_recorrente` com `Status 'ativo'` cujo `Dia Vencimento` cai nesta semana. A `Data` do custo da venda é o dia em que foi pago (`Pago`) ou em que vai ser pago (`Aguardando Pagamento`) (Felipe, 03/12). Os custos de escritório lançados no cliente `da6dbd89` entram nas contas, porque são saída de verdade. **Saída prevista** = contas da semana + custo aguardando das OS da semana passada + custo estimado dessas OS, com cada `IdCusto` contado uma vez. **Entrada prevista** = soma do que falta receber das OS desta semana fora de `Cancelado`: a aberta conta o `Valor`; a concluída conta o saldo pela regra da cobrança. OS sem valor aparecem contadas à parte |
| 5 | Vendas de ontem | `vendas` com `DataVenda` = ontem, sem o cliente `da6dbd89` (aporte de sócios): quantidade, valor e divisão por vendedor |
| 6 | Propostas apresentadas ontem | Mesma regra das telas Vendas e Dashboard: transição de ontem para `Negociação`, `Serviço Agendado` ou `Ganho`, no máximo 1 por lead, sem restringir à coorte de criação. Quantidade e divisão por vendedor |

Entrega: e-mail HTML todo dia às 7h, "ontem" = dia anterior em Belém, inclusive no domingo.

## Restrições globais

- Fuso: Belém, UTC-3 fixo, calculado pelo número, nunca pelo fuso da máquina (como em `js/supervisor-regras.js`).
- Datas: `Transicoes[].Em` e `Atividades[].Em` são ISO UTC e viram dia por `diaBelem`. `DataVenda`, `Data Inicio` e `custos_venda.Data` podem vir em `dd/mm/aaaa` ou `aaaa-mm-dd` e viram `'AAAA-MM-DD'` só por manipulação do texto, nunca por `Date`, porque o fuso do projeto GAS não está versionado (não há `appsscript.json` no repositório). `disparos.*Em` e `notificacoes.enviarEmMs` vêm em ms.
- O teste das regras roda também com `TZ=UTC`, usando `$env:TZ='UTC'; node tests/relatorio-diario-regras.test.js`, e precisa dar o mesmo resultado.
- Verificadores do segundo cérebro ao abrir e antes do "pronto": `node "../Relatórios Claude/segundo-cerebro/boilerplate/verificar-projeto.mjs" .` e `verificar-pwa.mjs`.
- `fsListar_` já pagina até o fim (300 por página). Não precisa de limite.
- Sem build: script novo entra no `index.html` com `?v=`.
- Cópia no GAS entre marcadores `// >>> cópia literal de js/<arquivo> >>>` e `// <<< fim da cópia de js/<arquivo> <<<`, conferida por teste.
- Sem ok literal do Felipe não se cria gatilho, Script Property nem se publica nova versão do GAS (estado do ERP, "Armadilhas").
- Destinatários na Script Property `RELATORIO_DIARIO_PARA` (e-mails separados por vírgula), nunca no código. Sem a propriedade, a função registra erro e não envia.
- Escrita do relatório sem vício de IA (crença 18). O e-mail é texto e tabela, sem emoji (crença 5).
- Publicação: worktree `wt-relatorio-diario` (branch `feat/relatorio-diario`, criada de `github-solargreen/main`), push em `github-solargreen HEAD:main` só com ok dele.

## Foco da revisão

1. **Tudo até 23:59:59 de ontem, no horário de Belém, conta como ontem** (exigência do Felipe, 03/12). Vale para atividade, transição, lembrete e disparo. O que acontece entre 21h e meia-noite está gravado em UTC como o dia seguinte e mesmo assim conta ontem; 00:00:00 de hoje já não conta (antecipação A3). Testes nas Tarefas 1 e 2.
2. **Cliente que volta a Serviço Agendado.** Uma OS concluída há meses não pode classificar o lead de hoje; só valem as OS a partir da última entrada na etapa. Teste na Tarefa 2.
3. **Venda ligada a várias OS (plano).** O custo da venda entra uma vez só, mesmo com duas OS concluídas na semana. Teste na Tarefa 3.
4. **Vencimento no dia 31 em mês de 30 dias, ou semana que vira o mês.** A recorrente com dia 31 vence no último dia do mês, e a semana de 29/12 a 04/01 pega vencimentos dos dois meses. Teste na Tarefa 3.
5. **Registro de teste e usuário fora de vendas.** O cliente `da6dbd89` fica fora de vendas e propostas; vendedor com `Tipo` técnico, em qualquer caixa (`'tecnico'` e `'Técnico'`), não aparece na lista de conversas. Teste na Tarefa 2.

---

### Tarefa 1: tirar a contagem de conversas e propostas para um módulo puro

**Arquivos:**
- Criar: `js/funil-contagem.js`
- Alterar: `js/sg-auth.js:666-707` (o corpo de `calcularConversasPropostas` passa a delegar)
- Alterar: `index.html:2192`. O `<script src="js/funil-contagem.js?v=20261203">` entra antes de `js/sg-auth.js`, e o `sg-auth.js` sobe para `?v=20261203` (crença 7). Se o service worker do ERP tiver lista de pré-cache, o arquivo novo entra nela.
- Teste: `tests/funil-contagem.test.js`

**Interfaces:**
- Produz: `SGFunilContagem.diaBelem(ms: number) -> 'AAAA-MM-DD'` e `SGFunilContagem.calcularConversasPropostas(leads, from, to, etapasProposta, etapasPerdido) -> {conversas, propostas, conversaLista:[{leadId, dia, etapa}], propostaLista:[...]}`. A assinatura e o retorno são os mesmos da função atual; `leads` = `[{id, transicoes, atividades}]`.
- Produz: `SGFunilContagem.ETAPAS_PROPOSTA_PADRAO = ['Negociação','Serviço Agendado','Ganho']`.

- [ ] **Passo 1: escrever o teste que falha**

```js
const assert=require('node:assert/strict');
const C=require('../js/funil-contagem.js');
const lead=(id,tr,at)=>({id,transicoes:tr||[],atividades:at||[]});
// 22h de Belém em 02/12 = 01h UTC de 03/12
let r=C.calcularConversasPropostas([lead('L1',[],[{Tipo:'Ligação',Em:'2026-12-03T01:00:00.000Z'}])],'2026-12-02','2026-12-02',C.ETAPAS_PROPOSTA_PADRAO);
assert.equal(r.conversas,1);
// transição e atividade no mesmo dia contam 1
r=C.calcularConversasPropostas([lead('L2',[{Etapa:'Negociação',Em:'2026-12-02T15:00:00Z'}],[{Tipo:'Conversa no WhatsApp',Em:'2026-12-02T16:00:00Z'}])],'2026-12-02','2026-12-02',C.ETAPAS_PROPOSTA_PADRAO);
assert.deepEqual([r.conversas,r.propostas],[1,1]);
// Tentativa, Novo Lead, Perdido e Interação com disparo não contam
r=C.calcularConversasPropostas([lead('L3',[{Etapa:'Tentativa de Contato',Em:'2026-12-02T15:00:00Z'},{Etapa:'Perdido',Em:'2026-12-02T15:10:00Z'}],[{Tipo:'Interação com disparo',Em:'2026-12-02T15:20:00Z'}])],'2026-12-02','2026-12-02',C.ETAPAS_PROPOSTA_PADRAO);
assert.equal(r.conversas,0);
// 23:59:59 de Belém em 02/12 = 02:59:59 UTC de 03/12 -> ontem; 00:00:00 de Belém -> hoje
assert.equal(C.diaBelem(Date.UTC(2026,11,3,2,59,59)),'2026-12-02');
assert.equal(C.diaBelem(Date.UTC(2026,11,3,3,0,0)),'2026-12-03');
r=C.calcularConversasPropostas([lead('L4',[],[{Tipo:'Conversa no WhatsApp',Em:'2026-12-03T02:59:59.000Z'},{Tipo:'Ligação',Em:'2026-12-03T03:00:00.000Z'}])],'2026-12-02','2026-12-02',C.ETAPAS_PROPOSTA_PADRAO);
assert.equal(r.conversas,1);
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `node tests/funil-contagem.test.js`
Esperado: FALHA com `Cannot find module '../js/funil-contagem.js'`

- [ ] **Passo 3: criar `js/funil-contagem.js`**

Mover o corpo de `calcularConversasPropostas` sem mudar a regra. A única troca é `window.SGUtil.dateKey(dt)` por `diaBelem(dt.getTime())`, com o deslocamento fixo de -3 h, igual ao `supervisor-regras.js`. Em `sg-auth.js`, `calcularConversasPropostas` vira `return window.SGFunilContagem.calcularConversasPropostas.apply(null, arguments);`. O comentário histórico vai junto para o arquivo novo.

- [ ] **Passo 4: rodar este teste e os que tocam as telas de funil**

Rodar: `node tests/funil-contagem.test.js; node tests/funil-origem.test.js; node tests/dashboard-trafego.test.js`
Esperado: os três saem sem erro.

- [ ] **Passo 5: conferir no navegador**

Abrir `TESTAR - index.html.bat`, logar, entrar em Vendas e Funil: o KPI de Conversas e o de Propostas mostram os mesmos números de antes, com o mesmo período, e o console fica limpo.

- [ ] **Passo 6: commit**

```bash
git add js/funil-contagem.js js/sg-auth.js index.html tests/funil-contagem.test.js
git commit -m "refactor(funil): contagem de conversas e propostas num módulo puro, para o relatório diário no Apps Script usar a mesma regra das telas"
```

### Tarefa 2: regras dos itens 1, 2, 3, 5 e 6

**Arquivos:**
- Criar: `js/relatorio-diario-regras.js`
- Teste: `tests/relatorio-diario-regras.test.js`

**Interfaces:**
- Consome: `SGFunilContagem.calcularConversasPropostas`, `SGFunilContagem.diaBelem`, `SGFunilContagem.ETAPAS_PROPOSTA_PADRAO` (Tarefa 1) e `SGCobrancaRegra.classificar({agendamentos, vendas, clientes, hoje}) -> [{idAgendamento, idCliente, idServico, valor, pago, saldo, situacao, vendasLigadas:[{idVenda, valorAplicado, automatico}]}]` e `SGCobrancaRegra.numero`/`parseData` (já existem; `classificar` só devolve OS concluídas). No Node chegam por `require`; no GAS, pelo global.
- Produz `SGRelatorioDiario` com:
  - `periodos(agoraMs) -> {ontem:'AAAA-MM-DD', semana:{de,ate}, semanaAnterior:{de,ate}}` (segunda a domingo, Belém)
  - `servicoAgendado({leads, pipelines, agendamentos, vendas, clientes, hoje}) -> {total, emAgenda, semOs:[item], concluidas:{quitada:[item], semPagamento:[item], aConferir:[item], semValor:[item]}}`, com `item = {idLead, idCliente, nome, idVendedor}`. A própria função filtra o pipeline Comercial: `pipelines` = docs de `funil_pipelines` (`{IdPipeline, Nome, Ordem, Etapas}`); o pipeline do lead é `lead.pipeline` ou, se vier vazio, o primeiro pipeline por `Ordem` (mesma regra de `idPipelineDoLead` em `js/supervisor-regras.js:146`); Comercial = `Nome` normalizado igual a `'comercial'`.
  - `conversas({leads, notificacoes, vendedores, ontem}) -> [{idVendedor, nome, clientes, lembretes, lembretesComConversa}]`, em ordem decrescente de `clientes`. `notificacoes` = `[{_id, tipo, para, enviarEmMs}]`. Lembrete = `tipo` `supervisor_contato` ou `supervisor_lembrete` (`supervisor_pergunta` fica fora), com `enviarEmMs` no dia `ontem` de Belém. O lead sai do `_id` no formato `tipo:idLead:chave`, e o vendedor sai de cada id em `para`.
  - `blackSemVenda({disparos, leads, vendas, etapasGanho}) -> [{idLead, idCliente, nome, idVendedor, etapa, interagiuEm}]`
  - `vendasDoDia({vendas, ontem}) -> {quantidade, valor, porVendedor:{[idVendedor]:{quantidade, valor}}}`
  - `propostasDoDia({leads, ontem}) -> {quantidade, porVendedor:{[idVendedor]:number}}`
- Formato do lead na entrada, como o `processFunil` do Dashboard mais o pipeline: `{id, idCliente, idVendedor, etapa, nome, pipeline, dataCriacao, transicoes, atividades}`. `pipeline` vem do campo `Pipeline` do doc; `dataCriacao` vem de `DataCriacao`, em `dd/mm/aaaa`.

- [ ] **Passo 1: escrever os testes que falham**

Cada `assert` abaixo é um caso com fixture mínima própria:

```js
const R=require('../js/relatorio-diario-regras.js');
// periodos: quinta 03/12/2026 08h Belém
assert.deepEqual(R.periodos(Date.UTC(2026,11,3,11)),{ontem:'2026-12-02',semana:{de:'2026-11-30',ate:'2026-12-06'},semanaAnterior:{de:'2026-11-23',ate:'2026-11-29'}});
// domingo: semana ainda é a que termina hoje
assert.equal(R.periodos(Date.UTC(2026,11,6,11)).semana.ate,'2026-12-06');
// servicoAgendado: OS concluída ANTES da última entrada na etapa não conta -> semOs
// servicoAgendado: uma OS concluída e outra Agendada -> emAgenda (não entra em concluidas)
// servicoAgendado: concluída sem venda -> semPagamento; com venda que cobre -> quitada; Valor 0 -> semValor
// servicoAgendado: lead fora do pipeline Comercial ou em outra etapa não entra no total
// conversas: vendedor com Tipo 'tecnico' e com Tipo 'Técnico' fora da lista
// conversas: lembrete supervisor_contato ontem para lead com Ligação ontem -> lembretes 1, lembretesComConversa 1
// blackSemVenda: disparo black_plantao_solar_2026_11 com respondeuEm e lead em Negociação sem venda -> entra
// blackSemVenda: mesmo lead com venda DataVenda posterior ao disparo -> sai; disparo sem resposta -> não entra; modelo de cobrança -> não entra
// blackSemVenda: disparo black sem idOportunidade (teste ao Felipe) -> não entra
// vendasDoDia: venda de ontem do cliente da6dbd89 -> fora; DataVenda '02/12/2026' e '2026-12-02' -> as duas contam
// propostasDoDia: transição ontem para 'Serviço Agendado' -> 1; transição às 23:59:59 de Belém de ontem -> conta; às 00:00:00 de hoje -> não conta
// conversas: lembrete com enviarEmMs às 23:59:59 de Belém de ontem -> conta em lembretes
// blackSemVenda: respondeuEm às 23:30 de Belém -> interagiuEm com o dia de Belém, não o de UTC
// tudo acima também com TZ=UTC
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `node tests/relatorio-diario-regras.test.js`
Esperado: FALHA com `Cannot find module '../js/relatorio-diario-regras.js'`

- [ ] **Passo 3: implementar `js/relatorio-diario-regras.js`**

UMD igual ao `supervisor-regras.js`. Quando não houver `require`, os dois módulos de que depende vêm do `root`. Pipeline Comercial = `funil_pipelines` com `Nome` em minúsculas igual a `'comercial'`, e o chamador passa os leads já filtrados. Para pegar a última entrada em `Serviço Agendado`, procurar a maior `Em` em `Transicoes` com `Etapa === 'Serviço Agendado'`; sem transição, usar a criação do lead. Para normalizar o `Tipo` do vendedor, tirar o acento e baixar a caixa.

- [ ] **Passo 4: rodar e ver passar**

Rodar: `node tests/relatorio-diario-regras.test.js; node tests/cobranca-regra.test.js`
Esperado: os dois saem sem erro.

- [ ] **Passo 5: commit**

```bash
git add js/relatorio-diario-regras.js tests/relatorio-diario-regras.test.js
git commit -m "feat(relatorio): regras puras do relatório diário (serviço agendado, conversas, Black, vendas e propostas de ontem)"
```

### Tarefa 3: perspectiva de gastos da semana (item 4)

**Arquivos:**
- Alterar: `js/relatorio-diario-regras.js`
- Alterar: `tests/relatorio-diario-regras.test.js`

**Interfaces:**
- Consome: `periodos` (Tarefa 2) e `SGCobrancaRegra.classificar` (para o vínculo entre OS e venda e o saldo da OS concluída).
- Produz: `SGRelatorioDiario.mediaCustoPorServico({agendamentos, vendas, clientes, custosVenda, ate, dias:90}) -> {[idServico]:{media, amostra}}` e `SGRelatorioDiario.gastosSemana({agendamentos, vendas, clientes, custosVenda, custoRecorrente, periodos, medias}) -> {custoOsSemanaAnterior:{os, total, pago, aguardando, estimado, semEstimativa}, contasSemana:{venda, recorrente, total}, saidaPrevista, entradaPrevista, osSemValor, saldo}`, com `saldo = entradaPrevista - saidaPrevista` e valores arredondados em centavos.

- [ ] **Passo 1: escrever os testes que falham**

```js
// venda V1 ligada a OS A e B, as duas concluídas na semana anterior; custos de V1: 300 Pago + 200 Aguardando
// -> custoOsSemanaAnterior {os:2,total:500,pago:300,aguardando:200}
// custo Aguardando de V1 com Data nesta semana entra uma vez só em saidaPrevista (união por IdCusto)
// custo Aguardando com Data na semana que vem -> fora das contas da semana; custo Pago com Data nesta semana -> fora
// custo Aguardando da venda gaveta do cliente da6dbd89 com Data nesta semana -> entra nas contas
// mediaCustoPorServico: 3 vistorias concluídas nos últimos 90 dias com custo 120, 150, 180 -> {media:150, amostra:3}; vistoria de 100 dias atrás não entra
// OS de vistoria concluída na semana passada sem custo lançado -> estimado 150
// OS de serviço sem histórico e sem custo -> semEstimativa 1, não soma
// recorrente ativo Dia Vencimento 31, semana 30/11-06/12 -> vence 30/11 (último dia de novembro), entra
// recorrente com Status diferente de 'ativo' -> não entra
// periodos de 31/12/2026: semana 28/12-03/01 pega recorrentes de dia 28-31 de dezembro e de 1-3 de janeiro
// OS desta semana Agendado Valor 400 + Concluído Valor 300 com pago 100 -> entradaPrevista 600; Cancelado fora
// OS desta semana com Valor vazio -> osSemValor 1, não soma
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `node tests/relatorio-diario-regras.test.js`
Esperado: FALHA com `R.gastosSemana is not a function`

- [ ] **Passo 3: implementar `gastosSemana`**

O vínculo e o saldo de OS concluída vêm de `classificar` (`vendasLigadas[].idVenda` leva a `custos_venda.IdVenda`): não duplicar a lógica de vínculo. Como `classificar` só devolve concluídas, a OS aberta entra com `SGCobrancaRegra.numero(Valor)`. Na média, o custo de uma OS é a soma dos custos das vendas ligadas a ela. Venda ligada a várias OS reparte o custo igualmente entre elas, e só nesse cálculo.

- [ ] **Passo 4: rodar e ver passar**

Rodar: `node tests/relatorio-diario-regras.test.js`
Esperado: sai sem erro.

- [ ] **Passo 5: commit**

```bash
git add js/relatorio-diario-regras.js tests/relatorio-diario-regras.test.js
git commit -m "feat(relatorio): perspectiva de gastos da semana pelo custo das vendas ligadas às OS executadas"
```

### Tarefa 4: HTML do e-mail

**Arquivos:**
- Alterar: `js/relatorio-diario-regras.js`
- Alterar: `tests/relatorio-diario-regras.test.js`

**Interfaces:**
- Consome: as saídas das Tarefas 2 e 3, e `nomes:{vendedores:{[id]:nome}}`.
- Produz: `SGRelatorioDiario.montarEmail(rel) -> {assunto, html}`, onde `rel = {periodos, servicoAgendado, conversas, black, gastos, vendas, propostas, nomes}`. O assunto é `Relatório do dia - DD/MM/AAAA (ontem)`.

- [ ] **Passo 1: escrever os testes que falham**

```js
// assunto com a data de ontem em dd/mm/aaaa
// html contém as 6 seções, na ordem do pedido, com títulos: "Serviço agendado", "Conversas de ontem", "Black sem venda", "Gastos da semana", "Vendas de ontem", "Propostas de ontem"
// seção sem dado mostra "Nenhum" e não some
// valores em R$ no formato 1.234,56
// nome de cliente com <script> sai escapado
// texto "sem pagamento registrado" (nunca "devendo")
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `node tests/relatorio-diario-regras.test.js`
Esperado: FALHA com `R.montarEmail is not a function`

- [ ] **Passo 3: implementar `montarEmail`**

Usar só tabela e CSS inline, porque o Gmail descarta `<style>`. As listas de clientes trazem no máximo 30 nomes por seção, com "e mais N". A paleta é a do design system da Solar Green (`padroes/design-sistemas/solar-green/`). Não inventar cor.

- [ ] **Passo 4: rodar e ver passar; gerar prévia**

Rodar: `node tests/relatorio-diario-regras.test.js`, e depois um script de uma linha que grava `montarEmail(fixture).html` em `tests/relatorio-diario-previa.html`.
Esperado: o teste passa. Abrir a prévia no navegador a 390 px e a 1440 px, tirar print e mostrar ao Felipe antes da Tarefa 5. O texto que ele aprovar fica literal (crença 19).

- [ ] **Passo 5: commit**

```bash
git add js/relatorio-diario-regras.js tests/relatorio-diario-regras.test.js tests/relatorio-diario-previa.html
git commit -m "feat(relatorio): e-mail HTML do relatório diário, com o texto aprovado pelo Felipe"
```

### Tarefa 5: Apps Script, cópias literais e envio

**Arquivos:**
- Alterar: `legado/CODE GS.txt`, com uma seção nova `RELATÓRIO DIÁRIO` depois da seção do supervisor
- Alterar: `js/cobranca-regra.js:296`. O fecho do UMD passa de `typeof window !== 'undefined' ? window : null` para `typeof window !== 'undefined' ? window : this`, igual ao `supervisor-regras.js:371`. Com `null`, a cópia no Apps Script não publica `SGCobrancaRegra` no global. No navegador e no Node nada muda. Subir o `?v=` do `cobranca-regra.js` em todo HTML que o carrega.
- Teste: `tests/relatorio-diario-gas.test.js`

**Interfaces:**
- Consome: `fbConfig_()`, `fsListar_(cfg, colecao)` e `fsConsulta_(cfg, colecao, campo, valor, limite)`, que já existem no GAS, mais os três módulos das Tarefas 1 a 4.
- Produz: `relatorioDiarioEnviar()` (sem parâmetro, para o gatilho), `relatorioDiarioTeste(email)` (manda só para o e-mail passado, sem ler a propriedade) e `relatorioDiarioInstalarGatilho()`.

- [ ] **Passo 1: escrever o teste que falha**

Copiar o modelo de `tests/supervisor-regras.test.js`: para cada um de `js/funil-contagem.js`, `js/cobranca-regra.js` e `js/relatorio-diario-regras.js`, o trecho entre os marcadores no `CODE GS.txt` é igual ao arquivo (com CRLF normalizado). Também conferir que `relatorioDiarioInstalarGatilho` apaga só os gatilhos de `relatorioDiarioEnviar` e cria `everyDays(1).atHour(7).inTimezone('America/Belem')`. Esta é a regra da antecipação "instalador apaga os de mesmo nome".

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `node tests/relatorio-diario-gas.test.js`
Esperado: FALHA com `CODE GS.txt sem a cópia de js/funil-contagem.js`

- [ ] **Passo 3: escrever a seção no `CODE GS.txt`**

Colar as três cópias literais. `relatorioDiarioGerar_(cfg, agoraMs)` lê `funil`, `funil_pipelines`, `agendamentos`, `vendas`, `clientes`, `vendedores`, `custos_venda` e `custo_recorrente` por `fsListar_`. `disparos` e `notificacoes` só entram no recorte necessário. A função converte os docs para o formato do `processFunil` e chama as regras. Ao fim, registra no log quantos documentos leu de cada coleção. `relatorioDiarioEnviar` usa `LockService` como `supervisorVarrer`, lê `RELATORIO_DIARIO_PARA` e manda por `MailApp.sendEmail({to, subject, htmlBody})`. Erro numa seção não derruba o e-mail: a seção sai como "Não calculado: <mensagem>".

- [ ] **Passo 4: rodar todos os testes**

Rodar: `Get-ChildItem tests\*.test.js | ForEach-Object { node $_.FullName; if ($LASTEXITCODE) { "FALHOU $($_.Name)" } }`
Esperado: nenhuma linha `FALHOU`.

- [ ] **Passo 5: commit**

```bash
git add "legado/CODE GS.txt" tests/relatorio-diario-gas.test.js
git commit -m "feat(relatorio): envio diário por e-mail no Apps Script, com cópia literal das regras conferida por teste"
```

### Tarefa 6: publicar, primeira rodada e gatilho (cada passo com ok literal do Felipe)

**Arquivos:** nenhum novo. Esta tarefa publica e confere.

- [ ] **Passo 1: pedir o ok para a publicação.** Mostrar ao Felipe a prévia aprovada e a lista do que muda: nova versão do GAS, propriedade `RELATORIO_DIARIO_PARA`, gatilho diário às 7h e `index.html` com `?v=`.
- [ ] **Passo 2: publicar o site.** `git push github-solargreen HEAD:main` e conferir com `curl` que `js/funil-contagem.js?v=20261203` responde 200 no Pages.
- [ ] **Passo 3: publicar o GAS.** Pelo navegador, com o fetch raw do `CODE GS.txt` da main e `executeEdits` no Monaco (memória "Apps Script pelo navegador"). Conferir o editor contra o arquivo da main.
- [ ] **Passo 4: primeira rodada manual.** Rodar `relatorioDiarioTeste('<e-mail dele>')` no editor. Esperado: o e-mail chega e o log mostra a leitura por coleção. Somar as leituras e comparar com a cota diária do Firestore (antecipação A4, estouro de 29/08). Se passar de 10% da cota, parar e levar a ele.
- [ ] **Passo 5: conferir os números à mão.** Para vendas e propostas de ontem, comparar com as telas Vendas e Funil filtradas em ontem. Os números precisam bater. Para o item 1, abrir 3 leads de cada grupo no ERP e checar a OS. Mostrar ao Felipe a média calculada da vistoria e dos três serviços mais comuns. Ele confirma se bate com o que paga ao técnico. Onde não bater, voltar à tarefa da regra.
- [ ] **Passo 6: com ok dele, criar a propriedade e rodar `relatorioDiarioInstalarGatilho()`.** Depois, em Acionadores, deve haver exatamente um `relatorioDiarioEnviar`, diário, das 7h às 8h.
- [ ] **Passo 7: no dia seguinte, conferir que o e-mail chegou às 7h.** Em seguida, gravar o relatório do dia e o estado do ERP.
