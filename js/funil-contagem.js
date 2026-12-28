/**
 * funil-contagem.js: contagem de conversas e propostas do funil, regra pura.
 *
 * Fica fora do sg-auth.js para o Apps Script (relatório diário) usar a mesma
 * regra das telas de Vendas e Funil: o legado/CODE GS.txt leva uma cópia
 * literal deste arquivo. Nada aqui toca em DOM, rede ou Firestore.
 *
 * Dia sempre de Belém (UTC-3, sem horário de verão), calculado pelo número,
 * nunca pelo fuso da máquina que roda.
 */
(function (root) {
  'use strict';

  var ETAPAS_PROPOSTA_PADRAO = ['Negociação', 'Serviço Agendado', 'Ganho'];
  var FUSO_BELEM_MS = -3 * 60 * 60 * 1000;

  // AAAA-MM-DD do instante em Belém.
  function diaBelem(ms) { return new Date(ms + FUSO_BELEM_MS).toISOString().slice(0, 10); }

  /**
   * Conversas/Propostas a partir da movimentação do funil — compartilhado
   * entre Vendas e Funil (as duas telas mostram o mesmo widget "Taxas de
   * conversão médias", cada uma com seu próprio filtro de período/
   * vendedor, mas com a MESMA lógica de contagem por baixo).
   *
   * Corrigido em 2026-08-24 (achado pelo Felipe testando o funil de
   * verdade): antes contava toda TRANSIÇÃO isolada como uma "conversa"
   * nova — um lead que passa por Tentativa→Negociação→Retomar
   * Contato→Ganho no MESMO DIA (uma sequência rápida durante uma única
   * ligação/visita de verdade) inflava a contagem em várias "conversas"
   * separadas, quando na prática foi 1 interação só. Regra corrigida:
   * no máximo 1 conversa e 1 proposta por LEAD, por DIA — não por
   * transição. `leads` já deve vir filtrado pra cohorte certa (mesmos
   * leads que contam como "Novos Contatos" do período, ver funil-
   * crm.md) — essa função só decide, dentro dessas transições, quantos
   * dias-com-conversa/dias-com-proposta existem no total.
   *
   * Ajustado em 2026-08-24 (segunda rodada, o próprio Felipe percebeu):
   * "Novo Lead" também NÃO é uma conversa — é só a entrada do lead no
   * funil (criado por salvarLead), sem nenhuma interação de verdade
   * ainda acontecer. Mesma razão de excluir "Tentativa de Contato":
   * contar a etapa de entrada como se fosse conversa infla a taxa de
   * conversão. ETAPAS_SEM_CONVERSA_ lista as duas.
   *
   * Ajustado em 2026-08-24 (terceira rodada, KPI clicável): além dos
   * totais, agora também devolve `conversaLista`/`propostaLista` — um
   * item por combinação lead+dia que contou (com leadId/dia/etapa) — pra
   * quem chamou poder mostrar EXATAMENTE quais leads/clientes formam
   * aquele número (ver SGListaModal). Não quebra quem só usava
   * `.conversas`/`.propostas` (campos novos, não removeu nenhum antigo).
   *
   * Ajustado em 2026-10-13 (pedido do Felipe): dar "Perdido" no cliente
   * também NÃO é conversa — é só o lead sendo encerrado no funil, sem
   * interação nova. Entra em ETAPAS_SEM_CONVERSA_ junto com as outras duas.
   * `etapasPerdido` (opcional) traz os nomes das etapas com Papel 'perdido'
   * do pipeline em uso (Funil passa; Vendas/Dashboard não têm o pipeline à
   * mão e ficam com o nome padrão 'Perdido'). Lead que teve conversa de
   * verdade no mesmo dia (outra transição ou atividade) continua contando
   * 1 conversa — o que sai é só a conversa criada pelo "Perdido" sozinho.
   */
  function calcularConversasPropostas(leads,from,to,etapasProposta,etapasPerdido){
    var ETAPAS_SEM_CONVERSA_=['Novo Lead','Tentativa de Contato','Perdido'].concat(etapasPerdido||[]);
    // Atividade de Conversa no WhatsApp/Ligação (2026-08-27, ver
    // funil.js:registrarAtividadeFunil) também é uma conversa de verdade
    // acontecendo, mesmo sem o lead mudar de etapa — achado real
    // (2026-08-29, Felipe registrou várias e não via o número desse
    // widget subir): esta função só olhava Transicoes, nunca Atividades,
    // então logar a atividade não contava aqui (só afetava a ordem do
    // Kanban/Lista). Mesma distinção já usada lá: Tentativa de Contato
    // fica de fora, só as outras duas contam.
    var TIPOS_ATIVIDADE_CONVERSA_=['Conversa no WhatsApp','Ligação'];
    var conversaDias={},propostaDias={};
    (leads||[]).forEach(function(f){
      (f.transicoes||[]).forEach(function(t){
        if(t.Origem==='sistema')return; // movido por script (28/12/2026): não é ação do vendedor
        var dt=new Date(t.Em);
        if(isNaN(dt))return;
        var dk=diaBelem(dt.getTime());
        if(from&&dk<from)return;
        if(to&&dk>to)return;
        var etapa=(t.Etapa||'').trim();
        var chave=f.id+'|'+dk;
        if(ETAPAS_SEM_CONVERSA_.indexOf(etapa)===-1)conversaDias[chave]={leadId:f.id,dia:dk,etapa:etapa};
        if(etapasProposta.indexOf(etapa)!==-1)propostaDias[chave]={leadId:f.id,dia:dk,etapa:etapa};
      });
      (f.atividades||[]).forEach(function(a){
        if(TIPOS_ATIVIDADE_CONVERSA_.indexOf(a.Tipo)===-1)return;
        var dt=new Date(a.Em);
        if(isNaN(dt))return;
        var dk=diaBelem(dt.getTime());
        if(from&&dk<from)return;
        if(to&&dk>to)return;
        var chave=f.id+'|'+dk;
        if(!conversaDias[chave])conversaDias[chave]={leadId:f.id,dia:dk,etapa:a.Tipo};
      });
    });
    var conversaLista=Object.keys(conversaDias).map(function(k){return conversaDias[k];});
    var propostaLista=Object.keys(propostaDias).map(function(k){return propostaDias[k];});
    return {conversas:conversaLista.length, propostas:propostaLista.length, conversaLista:conversaLista, propostaLista:propostaLista};
  }

  var api = {
    ETAPAS_PROPOSTA_PADRAO: ETAPAS_PROPOSTA_PADRAO,
    diaBelem: diaBelem,
    calcularConversasPropostas: calcularConversasPropostas
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SGFunilContagem = api;
})(typeof window !== 'undefined' ? window : this);
