// ════ FUNIL ════
(function(){

  var funilRecords  = [];
  var vendedoresMap = {};
  var vendedoresTodosMap = {}; // sem filtro por dono — pro dropdown de atribuição
  var clientesMap   = {};
  var ORIGEM_VAZIA='__vazio__',origensCarregadas=false;
  var servicosMapFunil = {};
  var vendasRecords = []; // só pra alimentar "Taxas de conversão médias" (Vendas)
  var _initialized  = false;
  var _epoca=window.SGEpoca.criar();
  var sortState     = { col: 'dataProcesso', dir: 'desc' };
  var visaoAtual    = localStorage.getItem('sg_funil_visao')||'lista';
  var leadAtual     = null; // lead aberto no painel lateral (null = criando um novo)

  // ── Colaboração ao vivo (2026-08-25, escopo só Funil pra testar o padrão) ──
  var unsubPresencaAoVivo=null;  // escuta 'funil_presenca' pro indicador "sendo editado"
  var presencaMap={};            // leadId -> {uid,nome,em(ms)}
  var presencaAtualLeadId=null;  // lead que EU estou editando agora (null = nenhum)
  var presencaHeartbeatTimer=null;
  var PRESENCA_HEARTBEAT_MS=15000;
  var PRESENCA_EXPIRA_MS=40000;  // presença mais velha que isso é tratada como abandonada (aba fechada sem avisar)

  /**
   * Pipelines (2026-08-31) — o Funil deixou de ter um único conjunto fixo de
   * etapas e passou a ter N pipelines (Comercial/Administrativo/Expansão/…),
   * cada um com suas etapas, configurados pelo próprio Felipe na tela.
   *
   * "Papel" de cada etapa ('' | 'proposta' | 'ganho' | 'perdido') substitui
   * as comparações que antes eram hardcoded (etapa==='Ganho'/'Perdido'):
   * é ele que define cor da coluna, se pede "Motivo da perda" e o que conta
   * como proposta/venda no widget de conversão. Assim um pipeline novo
   * ganha tudo isso sem precisar de código novo.
   */
  var funilPipelines = [];   // [{IdPipeline,Nome,Ordem,Protegido,AutomacaoVenda,Etapas:[{Nome,Ordem,Papel}]}]
  var pipelineAtivo  = localStorage.getItem('sg_funil_pipeline')||'';

  function pipelinesOrdenados(){
    return funilPipelines.slice().sort(function(a,b){ return (a.Ordem||0)-(b.Ordem||0); });
  }
  function pipelinePorId(id){
    return funilPipelines.filter(function(p){ return String(p.IdPipeline)===String(id); })[0]||null;
  }
  /** Pipeline ativo, com fallback pro primeiro da lista (nunca devolve nulo se existir ao menos 1). */
  function pipelineCorrente(){
    return pipelinePorId(pipelineAtivo)||pipelinesOrdenados()[0]||null;
  }
  /** Etapas do pipeline ativo, na ordem configurada (só os nomes). */
  function etapasDoPipeline(idPipeline){
    var p=idPipeline?pipelinePorId(idPipeline):pipelineCorrente();
    if(!p||!p.Etapas)return [];
    return p.Etapas.slice().sort(function(a,b){return (a.Ordem||0)-(b.Ordem||0);}).map(function(e){return e.Nome;});
  }
  /** Papel de uma etapa dentro de um pipeline: '', 'proposta', 'ganho' ou 'perdido'. */
  function papelDaEtapa(nomeEtapa,idPipeline){
    var p=idPipeline?pipelinePorId(idPipeline):pipelineCorrente();
    if(!p||!p.Etapas)return '';
    var e=p.Etapas.filter(function(x){return x.Nome===nomeEtapa;})[0];
    return (e&&e.Papel)||'';
  }
  function ehEtapaGanho(nomeEtapa,idPipeline){ return papelDaEtapa(nomeEtapa,idPipeline)==='ganho'; }
  function ehEtapaPerdido(nomeEtapa,idPipeline){ return papelDaEtapa(nomeEtapa,idPipeline)==='perdido'; }

  var DEFAULT_API_URL = 'https://script.google.com/macros/s/AKfycbzFCy8PyBZBODgA34xrlLTVUUNhKBIlguJT3ectH7Yus-VW1n41GcCclc5q_Yj0Di2O7g/exec';
  var DEFAULT_API_KEY = '1234';
  var API_URL_KEY = 'ponto_api_url';
  var API_KEY_KEY = 'ponto_api_key';
  var APP_VERSION = '2026-07-16-1';

  function getApiUrl(){ return (localStorage.getItem(API_URL_KEY)||'').trim()||DEFAULT_API_URL; }
  function getApiKey(){ return (localStorage.getItem(API_KEY_KEY)||'').trim()||DEFAULT_API_KEY; }

  // Delega pra SGAuth.apiCall (mesmos localStorage keys que getApiUrl/getApiKey
  // acima) — ganha injeção automática de solicitanteId (Fase A), que era
  // exatamente o que faltava nas chamadas deste módulo.
  function apiCall(action,extra){ return window.SGAuth.apiCall(action,extra); }

  // Corrige de propósito um bug real: a versão antiga fazia Math.abs(n) sem
  // devolver o sinal, então valor negativo aparecia como positivo na tela.
  function fmtMoney(n){ return window.SGUtil.fmtMoney(n); }

  function parseBRDate(str){ return window.SGUtil.parseBRDate(str); }

  function dateKey(d){ return window.SGUtil.dateKey(d); }
  function fmtDateBR(d){ return window.SGUtil.fmtDateBR(d); }
  function escapeHtml(s){ return window.SGUtil.escapeHtml(s); }
  function nomeFor(id){ if(!id)return'—'; var v=vendedoresMap[id]||vendedoresTodosMap[id];return(v&&(v.Nome||v.nome))||String(id).slice(0,8); }
  function nomeClienteFor(id){ if(!id)return'—';var c=clientesMap[id];return(c&&(c['Nome Razao Social']||c.Nome))||String(id).slice(0,8); }
  /**
   * Título do card. Nos cards gerados automaticamente por uma venda (pipeline
   * administrativo) várias demandas do MESMO cliente coexistem — sem o rótulo
   * da atividade elas ficariam visualmente idênticas. Nos demais pipelines,
   * devolve só o nome do cliente, exatamente como antes.
   */
  function tituloDoCard(r){
    var nome=nomeClienteFor(r.idCliente);
    return r.atividadeAdm?(nome+' — '+r.atividadeAdm):nome;
  }
  function telefoneClienteFor(id){ if(!id)return''; var c=clientesMap[id]; return c?(c.Telefone||''):''; }
  function origemClienteFor(id){ var c=clientesMap[id];return(c&&c.Origem||'').trim(); }

  /**
   * Preenche clientesMap com os nomes/telefones que já vêm gravados na
   * própria linha do lead (NomeCliente/TelefoneCliente — 2026-09-03). Assim a
   * lista e o Kanban mostram o nome certo SEM baixar a coleção `clientes`
   * inteira, que era o que estourava a cota diária de leitura do Firestore.
   * Não sobrescreve um registro que já esteja completo (carga sob demanda ou
   * atualizarClienteCache) — só marca `_parcial` no que veio só do denorm,
   * pra renderInfoClienteFunil saber que precisa buscar o cliente completo.
   */
  function seedClientesDoDenorm(records){
    (records||[]).forEach(function(r){
      if(!r.idCliente)return;
      var atual=clientesMap[r.idCliente];
      if(atual&&!atual._parcial)return; // já temos o cliente completo
      if(!r.nomeCliente&&!(atual&&atual['Nome Razao Social']))return;
      clientesMap[r.idCliente]={
        IdCliente:r.idCliente,
        'Nome Razao Social':r.nomeCliente||(atual&&atual['Nome Razao Social'])||'',
        Telefone:r.telefoneCliente||(atual&&atual.Telefone)||'',
        _parcial:true
      };
    });
  }

  /**
   * Carrega a coleção `clientes` inteira UMA vez por sessão, só quando alguém
   * de fato precisa do seletor de cliente (abrir "Novo lead", trocar o cliente
   * de um lead, ou o cadastro rápido). Usa o registro compartilhado
   * (SGUtil.assinarColecao), então Vendas/Agendamentos/Clientes reaproveitam
   * essa mesma carga. Quem só olha a lista/Kanban ou mexe em etapa/atividade
   * nunca dispara isso.
   */
  var _clientesAssinados=false;
  var _renderOpcoesClienteFunil=null; // setado por wireComboCliente pra o callback de carga poder repintar o dropdown
  function garantirClientesCarregados(){
    if(_clientesAssinados)return;
    _clientesAssinados=true;
    window.SGUtil.assinarColecao('clientes',function(lista){
      lista.forEach(function(c){ if(c.IdCliente)clientesMap[c.IdCliente]=c; });
      origensCarregadas=true;
      var filtroOrigemAtivo=document.getElementById('f-selOrigem').value!=='__all__';
      popularOrigemSelect();
      if(_initialized&&filtroOrigemAtivo)render();
      // Se algum combo/painel de cliente estiver aberto agora, redesenha com a lista cheia.
      if(_renderOpcoesClienteFunil&&document.getElementById('fd-clienteDropdown')&&!document.getElementById('fd-clienteDropdown').classList.contains('hidden')){
        _renderOpcoesClienteFunil((document.getElementById('fd-clienteBusca')||{}).value||'');
      }
      if(document.getElementById('fd-cliente')&&typeof renderInfoClienteFunil==='function')renderInfoClienteFunil();
      var crEl=document.getElementById('clienteRapidoDetalhe');
      if(crEl&&crEl.classList.contains('active')&&typeof verificarDuplicidadeClienteRapido==='function')verificarDuplicidadeClienteRapido();
    });
  }

  function copiarTelefone(tel,e){
    if(e)e.stopPropagation();
    if(!tel)return;
    var feito=function(){ (window.SGToast?window.SGToast.mostrar:function(t){})('Telefone copiado: '+tel); };
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(tel).then(feito).catch(function(){
        var ta=document.createElement('textarea');ta.value=tel;document.body.appendChild(ta);ta.select();
        try{document.execCommand('copy');feito();}catch(err){} document.body.removeChild(ta);
      });
    }else{
      var ta=document.createElement('textarea');ta.value=tel;document.body.appendChild(ta);ta.select();
      try{document.execCommand('copy');feito();}catch(err){} document.body.removeChild(ta);
    }
  }
  function nomeServicoFunil(id){ if(!id)return'—'; var s=servicosMapFunil[id]; return(s&&s['Nome Servico'])||String(id).slice(0,8); }

  /**
   * Data mais recente em que o lead entrou na etapa ATUAL — fallback: data
   * de criação do lead. Corrigido em 2026-08-25 (bug real, achado pelo
   * Felipe movendo um lead "hoje" e vendo a data ficar presa em "ontem"):
   * essa função lia de `logRecords` (FunilLog), que desde a migração pro
   * Firestore SEMPRE chega vazio (`getFunilData` devolve `funilLog:[]`
   * fixo — a aba FunilLog só foi usada UMA VEZ, pra reconstruir o
   * histórico na migração inicial, nunca ficou "ligada" de verdade nesse
   * piloto). Ou seja: TODO lead, sempre, caía no fallback (`lead.dt`,
   * data de CRIAÇÃO) — mover de etapa nunca atualizava "Data"/"dias na
   * etapa"/o filtro de período, não importa quantas vezes fosse movido.
   * Corrigido pra usar `lead.transicoes` (que É real e SEMPRE atualizado
   * a cada mudança de etapa de verdade, por salvarLead e
   * moverLeadParaEtapa) em vez do log morto.
   */
  function computeDataProcesso(lead){
    var matching=(lead.transicoes||[]).filter(function(t){
      return (t.Etapa||'').trim()===lead.etapa;
    });
    var best=matching.length?new Date(matching[0].Em):lead.dt;
    for(var i=1;i<matching.length;i++){
      var d=new Date(matching[i].Em);
      if(d>best)best=d;
    }
    // Atividade de Conversa no WhatsApp/Ligação também conta como "o lead se
    // moveu" (pedido do Felipe, 2026-08-29): sem isso, registrar uma
    // conversa só entrava na contagem do widget de Conversão — não
    // aparecia no gráfico "Movimentações no funil por dia" nem no filtro
    // por dia da lista abaixo dele, porque os dois usam esta mesma data.
    // Tentativa de Contato fica de fora (mesma distinção de sempre — não é
    // uma conversa de verdade acontecendo).
    var ultimaConversa=computeUltimaConversaEm(lead.atividades);
    if(ultimaConversa&&ultimaConversa>best)best=ultimaConversa;
    return best;
  }

  // dias corridos entre dataProcesso e hoje (meia-noite para meia-noite)
  function getDiasNaEtapa(dataProcesso){
    var hoje=new Date(),hM=new Date(hoje.getFullYear(),hoje.getMonth(),hoje.getDate());
    var dpM=new Date(dataProcesso.getFullYear(),dataProcesso.getMonth(),dataProcesso.getDate());
    return Math.floor((hM-dpM)/(1000*60*60*24));
  }

  /**
   * Cor SLA (bolinha verde/amarela/vermelha ao lado dos dias na etapa).
   *
   * Corrigido em 2026-09-03 (bug real, pendencias.md desde 2026-08-25): lia
   * de `funilSLAMap`, alimentado por `resp.funilSLA` — e `getFunilData` em
   * firestore-router.js sempre devolvia `funilSLA:[]` fixo, igual o
   * `funilLog:[]` do bug de "Data da última movimentação" (mesma família:
   * fonte nunca ligada na migração pro Firestore). Resultado: `regra` nunca
   * existia, a bolinha ficava sempre verde, não importa há quanto tempo o
   * lead estava parado.
   *
   * Em vez de criar uma coleção nova (recomendação já registrada no segundo
   * cérebro), o prazo mora na própria etapa do pipeline (`DiasAmarelo`/
   * `DiasVermelho` em `funilPipelines/{id}/Etapas[]`), editável na tela de
   * configuração de pipeline que já existe — sem listener novo, sem tela
   * nova. Etapa sem prazo configurado (campo vazio, não 0) continua verde,
   * que é o comportamento de sempre — 0 fica reservado pra "vira amarelo/
   * vermelho imediatamente", uma escolha real que o Felipe pode querer.
   */
  function getSLAColor(dias,etapaNome,idPipeline){
    var pipe=pipelinePorId(idPipeline);
    var etapa=pipe&&pipe.Etapas?pipe.Etapas.filter(function(e){return e.Nome===etapaNome;})[0]:null;
    if(!etapa)return'green';
    var temVermelho=etapa.DiasVermelho!==''&&etapa.DiasVermelho!==undefined&&etapa.DiasVermelho!==null;
    var temAmarelo=etapa.DiasAmarelo!==''&&etapa.DiasAmarelo!==undefined&&etapa.DiasAmarelo!==null;
    if(temVermelho&&dias>=etapa.DiasVermelho)return'red';
    if(temAmarelo&&dias>=etapa.DiasAmarelo)return'yellow';
    return'green';
  }

  // ─────────────────────────────────────────────────────────────

  function sortLeadRows(rows){
    var col=sortState.col,dir=sortState.dir,mult=dir==='asc'?1:-1;
    rows.sort(function(a,b){
      // Prioridade sempre vem primeiro, não importa a coluna clicada — dentro
      // de cada bloco (prioritário/não-prioritário) continua ordenando pela
      // coluna escolhida (pedido do Felipe: vale no Kanban E na Lista).
      if(!!b.prioridade!==!!a.prioridade)return(b.prioridade?1:0)-(a.prioridade?1:0);
      var av,bv;
      switch(col){
        case 'data':        av=a.dt.getTime();                       bv=b.dt.getTime();                       break;
        case 'dataProcesso':av=a.dataProcesso?a.dataProcesso.getTime():0; bv=b.dataProcesso?b.dataProcesso.getTime():0; break;
        case 'dias':        av=a.diasNaEtapa;                        bv=b.diasNaEtapa;                        break;
        case 'cliente':     av=nomeClienteFor(a.idCliente);          bv=nomeClienteFor(b.idCliente);          break;
        case 'vendedor':    av=nomeFor(a.idVendedor);                bv=nomeFor(b.idVendedor);                break;
        case 'etapa':       av=a.etapa;                              bv=b.etapa;                              break;
        case 'obs':         av=a.obs;                                bv=b.obs;                                break;
        case 'valor':       av=a.valor;                              bv=b.valor;                              break;
        case 'motivoPerda': av=a.motivoPerda;                        bv=b.motivoPerda;                        break;
        default:            av=a.dataProcesso?a.dataProcesso.getTime():0; bv=b.dataProcesso?b.dataProcesso.getTime():0;
      }
      if(typeof av==='string')return mult*av.localeCompare(bv,'pt-BR');
      return mult*(av-bv);
    });
  }

  // Mesma exclusão de vendas do CEO/aporte de sócios já usada em Vendas
  // (js/vendas.js) — pra "Vendas" bater igual nas duas telas.
  var ID_CLIENTE_APORTE_SOCIOS='da6dbd89';
  function vendaEhDeCEO(v){var vd=vendedoresMap[v.idVendedor];return !!(vd&&(vd.Tipo||'').trim().toLowerCase()==='ceo');}
  function processVendasFunil(list){
    var out=[];
    list.forEach(function(o){
      if(!o.IdVenda||o.IdCliente===ID_CLIENTE_APORTE_SOCIOS)return;
      // Venda de R$ 0 só segura custo de OS sem venda: não conta na conversão.
      if(!(window.SGUtil.parseBRNumber(o.Valor)>0))return;
      var dt=parseBRDate(o.DataVenda);
      if(!dt)return;
      out.push({idVenda:o.IdVenda,idCliente:o.IdCliente,idVendedor:o.IdVendedor,dt:dt,dateKey:dateKey(dt),nome:(o.NomeCliente||'').trim(),os:Array.isArray(o.OsVinculadas)?o.OsVinculadas:[]});
    });
    return out;
  }

  function processFunil(list){
    return list.map(function(o){
      var dt=parseBRDate(o.DataCriacao||o['Data Criacao']||o.Data||'');
      return{
        id:o.IdFunil||o.IdOportunidade,idCliente:o.IdCliente,idVendedor:o.IdVendedor,idServico:o.IdServico,
        // Nome/telefone do cliente desnormalizados na própria linha (2026-09-03)
        // — o Funil não baixa mais a coleção `clientes` inteira só pra mostrar
        // a lista. Ver seedClientesDoDenorm e segundo-cerebro/padroes/dados-e-seguranca.md.
        nomeCliente:(o.NomeCliente||'').trim(),telefoneCliente:(o.TelefoneCliente||'').trim(),
        etapa:(o.Etapa||'').trim(),obs:(o.Observacoes||o.Observacao||o.Observação||'').trim(),
        motivoPerda:(o.MotivoPerda||o['Motivo Perda']||'').trim(),dt:dt,dateKey:dt?dateKey(dt):null,
        tipoPerda:o.TipoPerda||'',tipoPerdaOrigem:o.TipoPerdaOrigem||'',
        valor:parseFloat(String((o['Valor Estimado']!==undefined&&o['Valor Estimado']!=='')?o['Valor Estimado']:(o.Valor||'0')).replace(',','.'))||0,
        etapasPassadas:o.EtapasPassadas||[],
        transicoes:o.Transicoes||[],
        // Texto escrito só para este cliente (2026-12-28); regra em supervisor-mensagens.js.
        mensagemContato:o.MensagemContato||'',mensagemContatoEm:o.MensagemContatoEm||null,
        atividades:o.Atividades||[],
        prioridade:!!o.Prioridade,
        // Pipeline (2026-08-31). Sem valor = card antigo, anterior à
        // migração: cai no primeiro pipeline (Comercial), que é onde ele
        // sempre esteve na prática — assim nada some se um doc escapar do
        // backfill.
        pipeline:(o.Pipeline||'').trim()||((pipelinesOrdenados()[0]||{}).IdPipeline||''),
        atividadeAdm:(o.AtividadeAdm||'').trim(),
        idVendaOrigem:(o.IdVendaOrigem||'').trim(),
        // Quem cuidava do lead antes (lead do site ou redistribuição) —
        // aparece no card como "Antes: X", igual à tela Funil do site.
        vendedorAnterior:(o.VendedorAnterior||'').trim(),
        // Posição manual do drag-and-drop (millis) — quando presente, o Kanban
        // ordena por isso em vez de dataProcesso, pra arrastar não mudar de lugar.
        ordemKanban:typeof o.OrdemKanban==='number'?o.OrdemKanban:null,
        // Supervisor de vendas (2026-11-05): data e hora do próximo contato (ms)
        // e o aviso do sininho ainda pendente para este lead (gravado pelo Apps Script).
        proximoContatoEm:typeof o.ProximoContatoEm==='number'?o.ProximoContatoEm:null,
        supervisorAvisoId:String(o.SupervisorAvisoId||''),
        datasMarcadas:o.DatasMarcadas||[], // [{Em,Para}], aba Indicadores
        // Campos calculados após enriquecimento com log/SLA
        dataProcesso:null,dataProcessoKey:null,diasNaEtapa:0,slaColor:'green',temLog:false
      };
    }).filter(function(r){return !!r.dt;});
  }

  // "Conversa no WhatsApp"/"Ligação" contam como interação de verdade pra
  // efeito de reordenar o Kanban/Lista — "Tentativa de Contato" não conta
  // (é só um registro de tentativa, mesma distinção já usada em
  // SGUtil.calcularConversasPropostas, ver funil-crm.md).
  var TIPOS_ATIVIDADE_CONVERSA=['Conversa no WhatsApp','Ligação'];
  function computeUltimaConversaEm(atividades){
    var best=null;
    (atividades||[]).forEach(function(a){
      if(TIPOS_ATIVIDADE_CONVERSA.indexOf(a.Tipo)===-1)return;
      var d=new Date(a.Em);
      if(isNaN(d))return;
      if(!best||d>best)best=d;
    });
    return best;
  }

  // enriquece cada lead com dataProcesso, dataProcessoKey, diasNaEtapa e slaColor
  function enriquecerComSLA(records){
    records.forEach(function(r){
      r.dataProcesso = computeDataProcesso(r);
      r.dataProcessoKey = r.dataProcesso ? dateKey(r.dataProcesso) : r.dateKey; // ← chave usada para o filtro de período
      r.temLog = r.dataProcesso !== r.dt; // se diverge de dt, veio do log
      r.diasNaEtapa = getDiasNaEtapa(r.dataProcesso);
      // A Tentativa de Contato zera só a bolinha (2026-11-05): a cor conta a
      // partir dela (qual tentativa: TENTATIVA_ZERA_PRAZO em js/supervisor-regras.js);
      // Data, dias na etapa, KPIs e gráfico seguem dataProcesso.
      var inicioCor=SR()?new Date(SR().inicioDoPrazoMs(r.dataProcesso.getTime(),r.atividades)):r.dataProcesso;
      r.slaColor = getSLAColor(getDiasNaEtapa(inicioCor),r.etapa,r.pipeline);
    });
  }

  // ── Próximo contato (supervisor de vendas, 2026-11-05) ──
  // Regra em js/supervisor-regras.js: data e hora obrigatórias ao mover para
  // etapa do supervisor, ao registrar Conversa no WhatsApp ou Ligação e ao
  // criar o lead fora das etapas excluídas.
  function SR(){ return window.SupervisorRegras||null; }
  function pedeProximoContato(etapa,idPipeline){ return !!(SR()&&SR().etapaNoSupervisor(etapa,idPipeline,funilPipelines)); }
  // Onde a data aparece: nas etapas que a exigem e em Novo Lead, que só avisa (28/12/2026).
  function aceitaProximoContato(etapa,idPipeline){ return !!(SR()&&SR().etapaAvisaData(etapa,idPipeline,funilPipelines)); }
  // A última entrada na etapa atual foi do sistema (script), não do vendedor?
  function entrouPeloSistema(r){
    var ultima=null;
    (r.transicoes||[]).forEach(function(t){
      if((t.Etapa||'').trim()===r.etapa&&(!ultima||new Date(t.Em)>=new Date(ultima.Em)))ultima=t;
    });
    return !!(ultima&&SR()&&ultima.Origem===SR().ORIGEM_SISTEMA);
  }
  function htmlCampoProximoContato(prefixo){
    return '<div class="uform-field" id="'+prefixo+'-proximoWrap" style="display:none;">'+
      '<label>Próximo contato <span class="req" id="'+prefixo+'-proximoReq">*</span></label>'+
      '<div style="display:flex;gap:6px;">'+
        '<input type="date" id="'+prefixo+'-proximoData" style="flex:1;min-width:0;">'+
        '<input type="time" id="'+prefixo+'-proximoHora" style="flex:none;width:112px;">'+
      '</div>'+
    '</div>';
  }
  function preencherCampoProximoContato(prefixo,ms){
    var c=SR()?SR().camposDoMs(SR().temDataValida(ms,Date.now())?ms:null):{data:'',hora:''};
    document.getElementById(prefixo+'-proximoData').value=c.data;
    document.getElementById(prefixo+'-proximoHora').value=c.hora;
  }
  function mostrarCampoProximoContato(prefixo,mostrar){ document.getElementById(prefixo+'-proximoWrap').style.display=mostrar?'block':'none'; }
  function lerCampoProximoContato(prefixo){
    return SR()?SR().msDosCampos(document.getElementById(prefixo+'-proximoData').value,document.getElementById(prefixo+'-proximoHora').value):null;
  }
  // O aviso pendente do sininho deixa de valer quando o lead ganha data ou sai do supervisor.
  function avisoParaResolver(lead,proximoMs,etapaNova){
    if(!lead||!lead.supervisorAvisoId)return undefined;
    // Em Novo Lead só segue valendo o aviso da data marcada.
    var vale=pedeProximoContato(etapaNova,lead.pipeline)||(aceitaProximoContato(etapaNova,lead.pipeline)&&lead.supervisorAvisoId.indexOf(SR().TIPOS_AVISO.contato+':')===0);
    return (typeof proximoMs==='number'||!vale)?lead.supervisorAvisoId:undefined;
  }

  function updateSortHeaders(){
    document.querySelectorAll('#view-funil th.sortable').forEach(function(th){
      var col=th.getAttribute('data-sort');
      th.classList.toggle('sort-active',col===sortState.col);
      var arrow=th.querySelector('.arrow-sort');if(!arrow)return;
      arrow.classList.toggle('asc',col===sortState.col&&sortState.dir==='asc');
    });
  }

  function getEtapaAtiva(){ var pill=document.querySelector('.stage-pill.active');return pill?pill.getAttribute('data-stage'):'__all__'; }

  /**
   * Troca de pipeline (2026-09-01, pedido do Felipe): botão verde com menu
   * suspenso perto do Lista/Kanban — antes era uma faixa de abas fixa lá em
   * cima da tela. O botão em si (`f-pipelineSwitchBtn`) é ligado UMA vez em
   * init() pra abrir/fechar o menu; aqui só remonta o RÓTULO do botão e os
   * ITENS do menu (chamado toda vez que os dados/pipeline mudam, mesmo
   * padrão de renderStagePills).
   */
  function renderAbasPipeline(){
    var label=document.getElementById('f-pipelineSwitchLabel');
    var menu=document.getElementById('f-pipelineSwitchMenu');
    if(!label||!menu)return;
    var atual=pipelineCorrente();
    label.textContent=atual?atual.Nome:'Pipeline';
    menu.innerHTML=pipelinesOrdenados().map(function(p){
      var ativo=atual&&String(p.IdPipeline)===String(atual.IdPipeline);
      return '<div class="pipeline-switch-item'+(ativo?' active':'')+'" data-pipeline="'+escapeHtml(p.IdPipeline)+'">'+escapeHtml(p.Nome)+'</div>';
    }).join('');
    menu.querySelectorAll('.pipeline-switch-item').forEach(function(item){
      item.addEventListener('click',function(){
        pipelineAtivo=item.getAttribute('data-pipeline');
        window.SGLocal.guardar('sg_funil_pipeline',pipelineAtivo);
        menu.classList.add('hidden');
        renderAbasPipeline();
        renderStagePills();   // etapas mudam junto com o pipeline
        setDefaultRange();    // período recalculado pros cards DESTE pipeline
        render();
      });
    });
  }

  /**
   * Pills de filtro por etapa — montadas a partir das etapas do pipeline
   * ativo (antes eram HTML fixo com as 8 etapas do Comercial). Sempre volta
   * pra "Todas" ao redesenhar, porque uma etapa do pipeline anterior não
   * existe necessariamente no novo.
   */
  function renderStagePills(){
    var wrap=document.getElementById('f-stagePills');
    if(!wrap)return;
    var pipe=pipelineCorrente();
    var etapas=(pipe&&pipe.Etapas||[]).slice().sort(function(a,b){return (a.Ordem||0)-(b.Ordem||0);});
    var html='<button class="stage-pill active" data-stage="__all__">Todas</button>';
    var jaAbriuFinais=false;
    etapas.forEach(function(e,i){
      var ehFinal=(e.Papel==='ganho'||e.Papel==='perdido');
      if(i===0)html+='<span class="stage-divider">·</span>';
      if(ehFinal&&!jaAbriuFinais){ html+='<span class="stage-divider">·</span>'; jaAbriuFinais=true; }
      var cls='stage-pill'+(e.Papel==='ganho'?' stage-won':(e.Papel==='perdido'?' stage-lost':''));
      html+='<button class="'+cls+'" data-stage="'+escapeHtml(e.Nome)+'">'+escapeHtml(e.Nome)+'</button>';
    });
    wrap.innerHTML=html;
    wrap.querySelectorAll('.stage-pill').forEach(function(pill){
      pill.addEventListener('click',function(){
        wrap.querySelectorAll('.stage-pill').forEach(function(p){p.classList.remove('active');});
        pill.classList.add('active');
        render();
      });
    });
  }

  // ← CORREÇÃO: o filtro de período agora usa dataProcessoKey (data da última
  // movimentação de etapa, vinda do FunilLog) em vez de dateKey (data de
  // criação do lead). Isso replica o comportamento "Ultima Atualização" do AppSheet.
  function normalizaBuscaFunil(s){ return String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''); }
  function textoBuscavelLead(r){
    // Telefone entra 2x (2026-08-26, pedido do Felipe): com a formatação
    // original (bate se a busca também tiver parênteses/traço) e só com os
    // dígitos (bate quando a busca é digitada sem formatação nenhuma, o
    // caso mais comum — "98510" ou "91985106043").
    var telefone=telefoneClienteFor(r.idCliente);
    return normalizaBuscaFunil([
      nomeClienteFor(r.idCliente), nomeFor(r.idVendedor), nomeServicoFunil(r.idServico),
      r.etapa, r.obs, r.motivoPerda, r.dt?fmtDateBR(r.dt):'', telefone, telefone.replace(/\D/g,'')
    ].join(' | '));
  }

  /**
   * Move/criar/editar um lead atualiza dataProcessoKey pra hoje (rastreia
   * "última movimentação" pro SLA) — sem isso, se o filtro de período ativo
   * não incluir hoje, o lead recém-mexido some da tela (some de TODAS as
   * colunas, não só da antiga) até a página recarregar e o filtro padrão
   * ser recalculado. Chamar antes do render() sempre que dataProcessoKey
   * mudar por uma ação do usuário — nunca deixa a própria ação escondida.
   *
   * Só vale no período padrão. Com período escolhido à mão (datas, 7/30 dias,
   * mês, clique no gráfico), o filtro fica como ele deixou e o card movido
   * sai da tela — decisão do Felipe em 2026-11-09.
   */
  var periodoEscolhido=false;
  function garantirDataVisivelNoFiltro(dataProcessoKey){
    var toEl=document.getElementById('f-dateTo'),fromEl=document.getElementById('f-dateFrom');
    if(periodoEscolhido||!toEl||!fromEl||!dataProcessoKey)return;
    if(toEl.value&&dataProcessoKey>toEl.value)toEl.value=dataProcessoKey;
    if(fromEl.value&&dataProcessoKey<fromEl.value)fromEl.value=dataProcessoKey;
  }

  function getFiltered(){
    var from=document.getElementById('f-dateFrom').value,to=document.getElementById('f-dateTo').value;
    var vend=document.getElementById('f-selVendedor').value,origem=document.getElementById('f-selOrigem').value,etapa=getEtapaAtiva();
    var busca=normalizaBuscaFunil((document.getElementById('f-buscaGeral')||{}).value||'').trim();
    var pipe=pipelineCorrente();
    var idPipe=pipe?pipe.IdPipeline:'';
    // semData: mesmos filtros, sem o período. O gráfico usa este, porque um
    // lead que conversou no período e se mexeu de novo depois dele sairia
    // do corte por última movimentação (2026-12-14).
    var semData=funilRecords.filter(function(r){
      if(r.pipeline!==idPipe)return false; // cada aba mostra só os cards do seu pipeline
      if(vend!=='__all__'&&r.idVendedor!==vend)return false;
      if(!origemCombina(r.idCliente,origem))return false;
      if(busca&&textoBuscavelLead(r).indexOf(busca)===-1)return false;
      return true;
    });
    var allPeriod=semData.filter(function(r){
      if(from&&r.dataProcessoKey<from)return false; if(to&&r.dataProcessoKey>to)return false;
      return true;
    });
    var byStage=etapa==='__all__'?allPeriod:allPeriod.filter(function(r){return r.etapa===etapa;});
    return{allPeriod:allPeriod,byStage:byStage,semData:semData};
  }

  function origemCombina(idCliente,origem){
    if(origem==='__all__')return true;
    var atual=origemClienteFor(idCliente);
    return origem===ORIGEM_VAZIA?!atual:atual===origem;
  }

  /**
   * "Taxas de conversão médias" dentro do próprio Funil (2026-08-24, pedido
   * do Felipe) — mesmo widget que já existia só em Vendas, agora também
   * aqui, pro vendedor ver Novos Contatos/Conversas/Propostas/Vendas do
   * PERÍODO/VENDEDOR/ORIGEM filtrados nesta tela, sem precisar trocar de tela.
   *
   * "Novos Contatos" filtra por r.dateKey (data de CRIAÇÃO do lead) — não
   * por dataProcessoKey (que é o que o filtro dessa tela usa pro Kanban/
   * tabela, baseado na ÚLTIMA movimentação) — mesma regra de sempre pra
   * essa métrica (ver funil-crm.md). Por isso essa função lê o filtro
   * direto dos inputs, em vez de reaproveitar getFiltered().
   */
  function renderKpisConversaoFunil(){
    var widget=document.getElementById('f-conversaoWidget');
    if(!widget)return; // tela ainda sem esse bloco no HTML (defensivo)
    var pipe=pipelineCorrente();
    var idPipe=pipe?pipe.IdPipeline:'';
    // Etapas que contam como "proposta"/"venda" saem do Papel configurado no
    // pipeline (antes era a lista fixa ['Negociação','Serviço Agendado',
    // 'Ganho'] — que continua sendo exatamente o resultado no Comercial,
    // pelos papéis do seed). Pipeline sem nenhuma etapa "ganho" (um funil
    // puramente organizacional) não tem conversão pra mostrar: esconde o
    // widget inteiro em vez de exibir zeros sem sentido.
    var etapasGanho=(pipe&&pipe.Etapas||[]).filter(function(e){return e.Papel==='ganho';});
    if(!etapasGanho.length){ widget.style.display='none'; return; }
    widget.style.display='';
    var ETAPAS_PROPOSTA_VENDAS=(pipe&&pipe.Etapas||[])
      .filter(function(e){ return e.Papel==='proposta'||e.Papel==='ganho'; })
      .map(function(e){ return e.Nome; });
    // Etapas "perdido" do pipeline: mover o lead pra lá não conta como conversa.
    var ETAPAS_PERDIDO=(pipe&&pipe.Etapas||[])
      .filter(function(e){ return e.Papel==='perdido'; })
      .map(function(e){ return e.Nome; });
    var from=(document.getElementById('f-dateFrom')||{}).value||'';
    var to=(document.getElementById('f-dateTo')||{}).value||'';
    var vend=(document.getElementById('f-selVendedor')||{}).value||'__all__';
    var origem=document.getElementById('f-selOrigem').value;

    var novosContatos=funilRecords.filter(function(r){
      if(r.pipeline!==idPipe)return false;
      if(from&&r.dateKey<from)return false;
      if(to&&r.dateKey>to)return false;
      if(vend!=='__all__'&&r.idVendedor!==vend)return false;
      if(!origemCombina(r.idCliente,origem))return false;
      return true;
    });
    var kpis=window.SGUtil.calcularConversasPropostas(novosContatos,from,to,ETAPAS_PROPOSTA_VENDAS,ETAPAS_PERDIDO);
    // "Total" (2026-08-25, pedido do Felipe): mesma conta, só que sem
    // restringir aos leads CRIADOS no período — qualquer lead (de qualquer
    // data de criação) que teve uma conversa/proposta de verdade dentro do
    // período filtrado entra aqui. A % continua vindo só do número
    // restrito (kpis) — o total é só informativo, pra mostrar "quanto o
    // time trabalhou no período", sem virar taxa (virar taxa é o que
    // inflava o percentual pra mais de 100% em períodos curtos, ver
    // funil-crm.md).
    var todosDoVendedor=funilRecords.filter(function(r){
      if(r.pipeline!==idPipe)return false;
      if(vend!=='__all__'&&r.idVendedor!==vend)return false;
      if(!origemCombina(r.idCliente,origem))return false;
      return true;
    });
    var kpisTotal=window.SGUtil.calcularConversasPropostas(todosDoVendedor,from,to,ETAPAS_PROPOSTA_VENDAS,ETAPAS_PERDIDO);
    var vendasNoPeriodo=vendasRecords.filter(function(v){
      if(from&&v.dateKey<from)return false;
      if(to&&v.dateKey>to)return false;
      if(vend!=='__all__'){ if(v.idVendedor!==vend)return false; }
      else if(vendaEhDeCEO(v))return false; // agregado nunca conta venda do CEO, igual em Vendas
      if(!origemCombina(v.idCliente,origem))return false;
      return true;
    });

    var tc=novosContatos.length,tcv=kpis.conversas,tp=kpis.propostas,tvr=vendasNoPeriodo.length;
    document.getElementById('f-convContatos').textContent=tc;
    document.getElementById('f-convVendas').textContent=tvr;
    // 2026-08-25 (pedido do Felipe): o número GRANDE do card agora é o
    // TOTAL (sem restrição de cohorte) — o restrito ao período vira o
    // número pequeno, com a % sempre por baixo dos dois (só a % continua
    // vindo do restrito, nunca do total).
    document.getElementById('f-convConversas').textContent=tcv+' no período';
    document.getElementById('f-convPropostas').textContent=tp+' no período';
    document.getElementById('f-convConversasTotal').textContent=kpisTotal.conversas;
    document.getElementById('f-convPropostasTotal').textContent=kpisTotal.propostas;
    document.getElementById('f-convContatoConversa').textContent=tc>0?((tcv/tc)*100).toFixed(1).replace('.',',')+' %':'—';
    document.getElementById('f-convConversaProposta').textContent=tcv>0?((tp/tcv)*100).toFixed(1).replace('.',',')+' %':'—';
    document.getElementById('f-convPropostaVenda').textContent=tp>0?((tvr/tp)*100).toFixed(1).replace('.',',')+' %':'—';

    ligarDrillDownKpisFunil(novosContatos,kpis,todosDoVendedor,kpisTotal,vendasNoPeriodo);
  }

  /**
   * Clique nos números do widget "Taxas de conversão" abre a lista exata de
   * clientes/leads por trás daquele KPI (2026-08-24, pedido do Felipe — os
   * números eram "opacos", sem jeito de conferir quem entrou na conta).
   * "Conversas"/"Propostas" vêm de `kpis.conversaLista`/`propostaLista`
   * (cada item é {leadId,dia,etapa} — ver SGUtil.calcularConversasPropostas),
   * então precisa de um lookup leadId->lead pra achar cliente/vendedor.
   * `kpisTotal`/`todosDoVendedor` alimentam o número "X no total" (2026-08-25)
   * — mesmo drill-down, só que sobre TODOS os leads, não só os criados no
   * período.
   */
  function ligarDrillDownKpisFunil(novosContatos,kpis,todosDoVendedor,kpisTotal,vendasNoPeriodo){
    var leadsById={};
    novosContatos.forEach(function(r){ leadsById[r.id]=r; });
    var todosLeadsById={};
    todosDoVendedor.forEach(function(r){ todosLeadsById[r.id]=r; });

    document.getElementById('f-convContatos').onclick=function(){
      var linhas=novosContatos.map(function(r){
        return [nomeClienteFor(r.idCliente),nomeFor(r.idVendedor),r.dt?fmtDateBR(r.dt):'—',r.etapa];
      });
      window.SGListaModal.abrir({titulo:'Novos contatos',subtitulo:linhas.length+' lead(s) criado(s) no período/vendedor filtrados',colunas:['Cliente','Vendedor','Criado em','Etapa atual'],linhas:linhas});
    };
    document.getElementById('f-convConversas').onclick=function(){
      var linhas=kpis.conversaLista.map(function(item){
        var r=leadsById[item.leadId];
        return [r?nomeClienteFor(r.idCliente):'—',r?nomeFor(r.idVendedor):'—',fmtDateBR(new Date(item.dia+'T00:00:00')),item.etapa];
      });
      window.SGListaModal.abrir({titulo:'Conversas',subtitulo:linhas.length+' conversa(s) — só leads criados no período (no máx. 1 por lead, por dia)',colunas:['Cliente','Vendedor','Dia da conversa','Etapa'],linhas:linhas});
    };
    document.getElementById('f-convPropostas').onclick=function(){
      var linhas=kpis.propostaLista.map(function(item){
        var r=leadsById[item.leadId];
        return [r?nomeClienteFor(r.idCliente):'—',r?nomeFor(r.idVendedor):'—',fmtDateBR(new Date(item.dia+'T00:00:00')),item.etapa];
      });
      window.SGListaModal.abrir({titulo:'Propostas',subtitulo:linhas.length+' proposta(s) — só leads criados no período (no máx. 1 por lead, por dia)',colunas:['Cliente','Vendedor','Dia da proposta','Etapa'],linhas:linhas});
    };
    document.getElementById('f-convConversasTotal').onclick=function(){
      var linhas=kpisTotal.conversaLista.map(function(item){
        var r=todosLeadsById[item.leadId];
        return [r?nomeClienteFor(r.idCliente):'—',r?nomeFor(r.idVendedor):'—',fmtDateBR(new Date(item.dia+'T00:00:00')),item.etapa];
      });
      window.SGListaModal.abrir({titulo:'Conversas — total do período',subtitulo:linhas.length+' conversa(s), qualquer lead (não só os criados no período)',colunas:['Cliente','Vendedor','Dia da conversa','Etapa'],linhas:linhas});
    };
    document.getElementById('f-convPropostasTotal').onclick=function(){
      var linhas=kpisTotal.propostaLista.map(function(item){
        var r=todosLeadsById[item.leadId];
        return [r?nomeClienteFor(r.idCliente):'—',r?nomeFor(r.idVendedor):'—',fmtDateBR(new Date(item.dia+'T00:00:00')),item.etapa];
      });
      window.SGListaModal.abrir({titulo:'Propostas — total do período',subtitulo:linhas.length+' proposta(s), qualquer lead (não só os criados no período)',colunas:['Cliente','Vendedor','Dia da proposta','Etapa'],linhas:linhas});
    };
    document.getElementById('f-convVendas').onclick=function(){
      var linhas=vendasNoPeriodo.map(function(v){
        return [nomeClienteFor(v.idCliente),nomeFor(v.idVendedor),v.dt?fmtDateBR(v.dt):'—'];
      });
      window.SGListaModal.abrir({titulo:'Vendas',subtitulo:linhas.length+' venda(s) no período/vendedor filtrados',colunas:['Cliente','Vendedor','Data da venda'],linhas:linhas});
    };
  }

  function refreshKpisAndTable(){
    renderKpisConversaoFunil();
    var f=getFiltered(),etapa=getEtapaAtiva(),etapaLabel=etapa==='__all__'?'todas as etapas':etapa;
    var total=f.allPeriod.length,count=f.byStage.length;
    var valor=f.byStage.reduce(function(s,r){return s+r.valor;},0);
    var pct=total>0?(count/total*100):0,ticket=count>0?valor/count:0;

    document.getElementById('f-kpiLeads').textContent=count;
    document.getElementById('f-kpiLeadsSub').textContent=etapaLabel+' · '+(document.getElementById('f-dateFrom').value||'')+' a '+(document.getElementById('f-dateTo').value||'');
    document.getElementById('f-kpiValor').textContent=fmtMoney(valor);document.getElementById('f-kpiValorSub').textContent=count+' lead(s)';
    document.getElementById('f-kpiPct').textContent=pct.toFixed(1).replace('.',',')+' %';document.getElementById('f-kpiPctSub').textContent=count+' de '+total+' lead(s)';
    document.getElementById('f-kpiTicket').textContent=fmtMoney(ticket);

    var kc=document.getElementById('f-kpiEtapaCard');kc.classList.remove('won','lost','accent');
    if(ehEtapaGanho(etapa))kc.classList.add('won');else if(ehEtapaPerdido(etapa))kc.classList.add('lost');else kc.classList.add('accent');

    var sorted=f.byStage.slice();sortLeadRows(sorted);
    var rows='';
    sorted.forEach(function(r){
      var badgeClass=ehEtapaGanho(r.etapa)?'ganho':(ehEtapaPerdido(r.etapa)?'perdido':'ativo');
      var dpStr=r.dataProcesso?fmtDateBR(r.dataProcesso):'—';
      var dpTag=r.temLog?'<span class="dp-log-tag">log</span>':'';
      var slaHtml='<span class="sla-cell sla-'+r.slaColor+'"><span class="sla-dot"></span>'+r.diasNaEtapa+'d</span>';
      var telefone=telefoneClienteFor(r.idCliente);
      var telHtml=telefone?
        '<span class="tel-copy" title="Clique para copiar" data-tel="'+escapeHtml(telefone)+'">'+escapeHtml(telefone)+' &#128203;</span>':
        '<span style="color:var(--ink-faint);">—</span>';
      rows+=
        '<tr class="ag-row-click" data-id="'+escapeHtml(r.id)+'">'+
        '<td class="dp-date">'+dpStr+dpTag+'</td>'+
        '<td>'+slaHtml+'</td>'+
        '<td>'+escapeHtml(tituloDoCard(r))+'</td>'+
        '<td class="tel-cell">'+telHtml+'</td>'+
        '<td>'+escapeHtml(nomeFor(r.idVendedor))+'</td>'+
        '<td><span class="stage-badge '+badgeClass+'">'+escapeHtml(r.etapa)+'</span></td>'+
        '<td class="obs-cell" title="'+escapeHtml(r.obs)+'">'+escapeHtml(r.obs||'—')+'</td>'+
        '<td class="num">'+fmtMoney(r.valor)+'</td>'+
        '<td style="font-size:12px;color:var(--ink-soft);">'+(r.motivoPerda&&window.SGPerda?'<strong>'+escapeHtml(window.SGPerda.rotuloDe(window.SGPerda.tipoDoLead(r.tipoPerda,r.motivoPerda)))+'</strong><br>':'')+escapeHtml(r.motivoPerda||'—')+'</td>'+
        '<td style="text-align:right;">'+(r.prioridade?'<span class="kcard-medalha" title="Prioridade" style="position:static;">&#9733;</span>':'')+'</td>'+
        '</tr>';
    });
    document.getElementById('f-tbody').innerHTML=rows||
      '<tr><td colspan="10" style="text-align:center;color:var(--ink-faint);padding:30px;">Nenhum lead nesta etapa/período.</td></tr>';
    document.getElementById('f-tbody').querySelectorAll('.ag-row-click').forEach(function(tr){
      tr.addEventListener('click',function(){ try{ abrirVisualizacaoLead(tr.getAttribute('data-id')); }catch(err){ console.error('abrirVisualizacaoLead falhou:',err); (window.SGToast?window.SGToast.mostrar:function(t){alert(t);})('Não foi possível abrir esse registro (erro: '+err.message+'). Atualize a página e tente de novo.',true); } });
    });
    document.getElementById('f-tbody').querySelectorAll('.tel-copy').forEach(function(el){
      el.addEventListener('click',function(e){ copiarTelefone(el.getAttribute('data-tel'),e); });
    });

    renderKanban(f.allPeriod);
    aplicarIndicadoresPresenca(); // redesenhar troca o HTML inteiro — reaplica os indicadores de presença por cima

    document.getElementById('f-tableTitle').textContent=etapa==='__all__'?'no período':'— '+etapa;
    document.getElementById('f-tableHint').textContent=count+' lead(s) encontrado(s) · ordenado por data da última movimentação';
    var d=new Date();
    document.getElementById('f-lastUpdate').textContent='Atualizado em '+d.toLocaleDateString('pt-BR')+' às '+d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
    return f;
  }

  /**
   * O Kanban sempre mostra TODAS as etapas como colunas (senão perderia a
   * graça de ver o funil inteiro) — mas respeita o período/vendedor
   * filtrados. Se tiver uma etapa específica marcada nos filtros, só destaca
   * aquela coluna (as outras ficam esmaecidas) em vez de escondê-las.
   */
  function renderKanban(rowsDoPeriodo){
    var wrap=document.getElementById('f-kanbanWrap');
    // Preserva scroll horizontal do wrapper e vertical de cada coluna antes
    // de reconstruir o HTML — sem isso o kanban volta ao topo/esquerda a cada re-render.
    var scrollWrapLeft=wrap.scrollLeft;
    var scrollColunas={};
    wrap.querySelectorAll('.kanban-col-body[data-etapa]').forEach(function(col){
      scrollColunas[col.getAttribute('data-etapa')]=col.scrollTop;
    });
    var etapaAtiva=getEtapaAtiva();
    var etapasAtuais=etapasDoPipeline();
    var porEtapa={};
    etapasAtuais.forEach(function(e){porEtapa[e]=[];});
    rowsDoPeriodo.forEach(function(r){
      if(!porEtapa[r.etapa])porEtapa[r.etapa]=[];
      porEtapa[r.etapa].push(r);
    });
    wrap.innerHTML=etapasAtuais.map(function(etapa){
      var lista=(porEtapa[etapa]||[]).slice();
      lista.sort(function(a,b){
        // Prioridade sempre no topo da coluna; dentro de cada bloco, usa
        // ordemKanban (timestamp-millis gravado pelo drag) quando disponível,
        // senão dataProcesso. Ambos em millis, mesma direção: maior = mais acima.
        if(!!b.prioridade!==!!a.prioridade)return(b.prioridade?1:0)-(a.prioridade?1:0);
        var av=a.ordemKanban!==null?a.ordemKanban:(a.dataProcesso?a.dataProcesso.getTime():0);
        var bv=b.ordemKanban!==null?b.ordemKanban:(b.dataProcesso?b.dataProcesso.getTime():0);
        return bv-av;
      });
      var valorTotal=lista.reduce(function(s,r){return s+r.valor;},0);
      var esmaecido=(etapaAtiva!=='__all__'&&etapaAtiva!==etapa)?'opacity:.4;':'';
      var cardsHtml=lista.length?lista.map(function(r){
        var slaHtml='<span class="sla-cell sla-'+r.slaColor+'"><span class="sla-dot"></span>'+r.diasNaEtapa+'d</span>';
        var medalhaHtml=r.prioridade?'<span class="kcard-medalha" title="Prioridade">&#9733;</span>':'';
        return '<div class="kanban-card" data-id="'+escapeHtml(r.id)+'">'+medalhaHtml+
          '<div class="kcard-nome">'+escapeHtml(tituloDoCard(r))+'</div>'+
          '<div class="kcard-vend">'+escapeHtml(nomeFor(r.idVendedor))+'</div>'+
          (r.vendedorAnterior?'<div style="margin-bottom:6px;"><span class="pill ok">Antes: '+escapeHtml(r.vendedorAnterior)+'</span></div>':'')+
          '<div class="kcard-foot"><span class="kcard-valor">'+fmtMoney(r.valor)+'</span>'+slaHtml+'</div>'+
        '</div>';
      }).join(''):'<div class="kanban-col-empty">Nenhum lead aqui.</div>';
      var corDot=ehEtapaGanho(etapa)?'#78D800':(ehEtapaPerdido(etapa)?'var(--debit)':'var(--accent-deep)');
      return '<div class="kanban-col" data-etapa="'+escapeHtml(etapa)+'" style="'+esmaecido+'">'+
        '<div class="kanban-col-head"><div class="kc-top"><span class="kc-dot" style="background:'+corDot+'"></span><div class="kc-nome">'+escapeHtml(etapa)+'</div></div><div class="kc-sub">'+lista.length+' lead(s) · '+fmtMoney(valorTotal)+'</div></div>'+
        '<div class="kanban-col-body" data-etapa="'+escapeHtml(etapa)+'">'+cardsHtml+'</div>'+
      '</div>';
    }).join('');
    // Restaura posições de scroll depois de reconstruir o DOM
    wrap.scrollLeft=scrollWrapLeft;
    wrap.querySelectorAll('.kanban-col-body[data-etapa]').forEach(function(col){
      var s=scrollColunas[col.getAttribute('data-etapa')];
      if(s)col.scrollTop=s;
    });
    wrap.querySelectorAll('.kanban-card').forEach(function(card){
      card.addEventListener('click',function(){ if(Date.now()-ultimoDragKanbanTerminouEm<300)return; abrirVisualizacaoLead(card.getAttribute('data-id')); });
    });
    ativarDragDropKanban();
  }

  /**
   * Drag-and-drop do Kanban por Pointer Events — funciona com mouse, toque
   * e caneta igual (o "draggable" nativo do HTML5 nunca dispara em toque no
   * iOS/Android, então arrastar um card não fazia nada no celular). Move o
   * card seguindo o dedo/cursor com um "ghost" flutuante, destaca a coluna
   * embaixo do ponteiro, e rola o kanban horizontalmente sozinho quando o
   * card chega perto da borda — sem isso não dava pra soltar numa coluna
   * fora da tela sem arrastar em duas etapas.
   */
  var arrastarKanbanEstado=null;
  var esperaLongPressKanban=null;
  var LONG_PRESS_KANBAN_MS=380;
  var LONG_PRESS_KANBAN_TOLERANCIA=10;
  var dragDropKanbanGlobalPronto=false;
  var ultimoDragKanbanTerminouEm=0;
  var AUTOSCROLL_KANBAN_ZONA=56;
  var AUTOSCROLL_KANBAN_VEL_MAX=16;
  var autoScrollKanbanRAF=null,autoScrollKanbanWrap=null,autoScrollKanbanDir=0,autoScrollKanbanVel=0;

  function destacarColunaKanbanSobPonto(x,y){
    var elUnder=document.elementFromPoint(x,y);
    var col=elUnder?elUnder.closest('.kanban-col'):null;
    document.querySelectorAll('.kanban-col.kanban-col-dragover').forEach(function(c){ if(c!==col)c.classList.remove('kanban-col-dragover'); });
    if(col)col.classList.add('kanban-col-dragover');
    return col;
  }
  function pararAutoScrollKanban(){
    autoScrollKanbanDir=0;
    if(autoScrollKanbanRAF){ cancelAnimationFrame(autoScrollKanbanRAF); autoScrollKanbanRAF=null; }
  }
  function passoAutoScrollKanban(){
    if(!autoScrollKanbanDir||!arrastarKanbanEstado||!arrastarKanbanEstado.dragging){ autoScrollKanbanRAF=null; return; }
    autoScrollKanbanWrap.scrollLeft+=autoScrollKanbanDir*autoScrollKanbanVel;
    destacarColunaKanbanSobPonto(arrastarKanbanEstado.lastClientX,arrastarKanbanEstado.lastClientY);
    autoScrollKanbanRAF=requestAnimationFrame(passoAutoScrollKanban);
  }
  function atualizarAutoScrollKanban(clientX){
    var wrapEl=document.getElementById('f-kanbanWrap');
    if(!wrapEl){ pararAutoScrollKanban(); return; }
    var rect=wrapEl.getBoundingClientRect();
    var distEsquerda=clientX-rect.left,distDireita=rect.right-clientX;
    var dir=0,vel=0;
    if(distEsquerda<AUTOSCROLL_KANBAN_ZONA&&wrapEl.scrollLeft>0){
      dir=-1; vel=AUTOSCROLL_KANBAN_VEL_MAX*(1-Math.max(distEsquerda,0)/AUTOSCROLL_KANBAN_ZONA);
    }else if(distDireita<AUTOSCROLL_KANBAN_ZONA&&wrapEl.scrollLeft<wrapEl.scrollWidth-wrapEl.clientWidth-1){
      dir=1; vel=AUTOSCROLL_KANBAN_VEL_MAX*(1-Math.max(distDireita,0)/AUTOSCROLL_KANBAN_ZONA);
    }
    autoScrollKanbanWrap=wrapEl; autoScrollKanbanDir=dir; autoScrollKanbanVel=Math.max(vel,3);
    if(dir===0){ pararAutoScrollKanban(); return; }
    if(!autoScrollKanbanRAF)autoScrollKanbanRAF=requestAnimationFrame(passoAutoScrollKanban);
  }
  function cancelarEsperaLongPressKanban(){
    if(esperaLongPressKanban){
      clearTimeout(esperaLongPressKanban.timer);
      esperaLongPressKanban=null;
    }
  }
  function iniciarArrasteKanban(card,id,pointerId,clientX,clientY,offsetX,offsetY,width){
    arrastarKanbanEstado={
      card:card,id:id,pointerId:pointerId,
      startX:clientX,startY:clientY,
      offsetX:offsetX,offsetY:offsetY,
      width:width,dragging:true,ghost:null,
      lastClientX:clientX,lastClientY:clientY
    };
    var estado=arrastarKanbanEstado;
    estado.card.classList.add('kcard-dragging');
    try{ estado.card.setPointerCapture(pointerId); }catch(err){}
    estado.ghost=estado.card.cloneNode(true);
    estado.ghost.classList.add('kcard-ghost');
    estado.ghost.style.width=estado.width+'px';
    document.body.appendChild(estado.ghost);
    estado.ghost.style.left=(clientX-offsetX)+'px';
    estado.ghost.style.top=(clientY-offsetY)+'px';
    destacarColunaKanbanSobPonto(clientX,clientY);
  }
  function onDragKanbanPointerMove(e){
    /* Enquanto o toque ainda está no período de "pressionar e segurar" (antes do
       arraste começar de fato), qualquer movimento é intenção de rolar a coluna,
       não de arrastar — cancela a espera e deixa o navegador rolar normalmente. */
    if(esperaLongPressKanban&&esperaLongPressKanban.pointerId===e.pointerId){
      var dxE=e.clientX-esperaLongPressKanban.startX,dyE=e.clientY-esperaLongPressKanban.startY;
      if(Math.abs(dxE)>LONG_PRESS_KANBAN_TOLERANCIA||Math.abs(dyE)>LONG_PRESS_KANBAN_TOLERANCIA)cancelarEsperaLongPressKanban();
      return;
    }
    var estado=arrastarKanbanEstado;
    if(!estado||estado.pointerId!==e.pointerId)return;
    if(!estado.dragging){
      /* Só acontece com mouse: sem ambiguidade com rolagem, arrasta ao mover
         sem precisar segurar (o toque já vira arraste antes de chegar aqui). */
      var dx=e.clientX-estado.startX,dy=e.clientY-estado.startY;
      if(Math.abs(dx)<8&&Math.abs(dy)<8)return;
      estado.dragging=true;
      estado.card.classList.add('kcard-dragging');
      try{ estado.card.setPointerCapture(estado.pointerId); }catch(err){}
      estado.ghost=estado.card.cloneNode(true);
      estado.ghost.classList.add('kcard-ghost');
      estado.ghost.style.width=estado.width+'px';
      document.body.appendChild(estado.ghost);
    }
    e.preventDefault();
    estado.lastClientX=e.clientX; estado.lastClientY=e.clientY;
    estado.ghost.style.left=(e.clientX-estado.offsetX)+'px';
    estado.ghost.style.top=(e.clientY-estado.offsetY)+'px';
    destacarColunaKanbanSobPonto(e.clientX,e.clientY);
    atualizarAutoScrollKanban(e.clientX);
  }
  function onDragKanbanPointerUp(e){
    if(esperaLongPressKanban&&esperaLongPressKanban.pointerId===e.pointerId)cancelarEsperaLongPressKanban();
    var estado=arrastarKanbanEstado;
    if(!estado||estado.pointerId!==e.pointerId)return;
    arrastarKanbanEstado=null;
    pararAutoScrollKanban();
    if(!estado.dragging)return;
    var elUnder=document.elementFromPoint(e.clientX,e.clientY);
    var colFinal=elUnder?elUnder.closest('.kanban-col'):null;
    document.querySelectorAll('.kanban-col.kanban-col-dragover').forEach(function(c){ c.classList.remove('kanban-col-dragover'); });
    estado.card.classList.remove('kcard-dragging');
    ultimoDragKanbanTerminouEm=Date.now();
    if(estado.ghost&&estado.ghost.parentNode)estado.ghost.parentNode.removeChild(estado.ghost);
    if(colFinal){
      var novaEtapa=colFinal.getAttribute('data-etapa');
      if(novaEtapa){
        // Calcula ordemKanban pela posição de soltura entre os cards vizinhos,
        // pra o card aparecer exatamente onde foi largado (não no topo).
        var ordemAlvo=(function(col,dropY,idArrastado){
          var cards=Array.from(col.querySelectorAll('.kanban-card')).filter(function(c){ return c.getAttribute('data-id')!==String(idArrastado); });
          // Encontra o card imediatamente acima e abaixo do ponto de soltura
          var acima=null,abaixo=null;
          for(var i=0;i<cards.length;i++){
            var rect=cards[i].getBoundingClientRect();
            if(dropY>=rect.top+rect.height/2)acima=cards[i];
            else if(!abaixo)abaixo=cards[i];
          }
          function valOf(card){
            if(!card)return null;
            var r=funilRecords.filter(function(x){return String(x.id)===card.getAttribute('data-id');})[0];
            if(!r)return null;
            return r.ordemKanban!==null?r.ordemKanban:(r.dataProcesso?r.dataProcesso.getTime():null);
          }
          var va=valOf(acima),vb=valOf(abaixo);
          if(va===null&&vb===null)return Date.now();
          if(va===null)return vb+1000; // inserir acima de todos (maior valor = mais acima)
          if(vb===null)return va-1000; // inserir abaixo de todos
          return(va+vb)/2;            // interpola entre os dois vizinhos
        })(colFinal,e.clientY,estado.id);
        moverLeadParaEtapa(estado.id,novaEtapa,null,ordemAlvo);
      }
    }
  }
  function ativarDragDropKanban(){
    if(!dragDropKanbanGlobalPronto){
      dragDropKanbanGlobalPronto=true;
      document.addEventListener('pointermove',onDragKanbanPointerMove,{passive:false});
      document.addEventListener('pointerup',onDragKanbanPointerUp);
      document.addEventListener('pointercancel',onDragKanbanPointerUp);
    }
    document.querySelectorAll('#f-kanbanWrap .kanban-card').forEach(function(card){
      card.addEventListener('pointerdown',function(e){
        if(e.pointerType==='mouse'&&e.button!==0)return;
        var rect=card.getBoundingClientRect();
        var id=card.getAttribute('data-id');
        var offsetX=e.clientX-rect.left,offsetY=e.clientY-rect.top;

        if(e.pointerType==='mouse'){
          arrastarKanbanEstado={
            card:card,id:id,pointerId:e.pointerId,
            startX:e.clientX,startY:e.clientY,
            offsetX:offsetX,offsetY:offsetY,
            width:rect.width,dragging:false,ghost:null
          };
          return;
        }

        /* Toque/caneta: só inicia o arraste depois de pressionar e segurar —
           assim um toque rápido continua rolando a coluna verticalmente. */
        cancelarEsperaLongPressKanban();
        var pointerId=e.pointerId,clientX=e.clientX,clientY=e.clientY;
        esperaLongPressKanban={
          pointerId:pointerId,startX:clientX,startY:clientY,
          timer:setTimeout(function(){
            esperaLongPressKanban=null;
            iniciarArrasteKanban(card,id,pointerId,clientX,clientY,offsetX,offsetY,rect.width);
          },LONG_PRESS_KANBAN_MS)
        };
      });
    });
  }

  /**
   * "Agora" = quantos leads estão na etapa nesse momento. "Já passaram" =
   * quantos leads têm essa etapa em etapasPassadas (acumulada via arrayUnion
   * a cada mudança — ver salvarFunil no router), incluindo os que já saíram
   * dela. "Conversão" = já passaram ÷ total de leads criados. "Tempo médio" =
   * média de dias que os leads que já passaram por ali ficaram na etapa,
   * calculado a partir de Transicoes (histórico COM horário — diferente de
   * etapasPassadas, que só marca presença sem quando).
   *
   * Novo Lead é caso especial em Agora/Já passaram/Conversão: TODO lead que
   * existe já foi "novo" uma vez, mesmo que tenha sido cadastrado direto
   * numa etapa mais adiante (ex.: fechou por WhatsApp e já entrou como
   * Serviço Agendado, sem nunca ter Etapa="Novo Lead" gravado). Contar só
   * quem passou literalmente por "Novo Lead" (etapa/etapasPassadas)
   * SUBESTIMA o denominador e infla a conversão de todo o resto do funil —
   * mesmo princípio já usado no KPI "Novos leads no funil" do Dashboard,
   * que conta por data de criação, não por etapa atual.
   *
   * Respeita o período/vendedor/origem ativos no filtro da tela — filtra
   * QUAIS leads entram no relatório (pela data de CRIAÇÃO, r.dateKey,
   * nunca pela última movimentação, que é o que o filtro da tela usa pro
   * Kanban). Com o filtro vazio
   * (período "Tudo" e vendedor "Todos"), o comportamento é idêntico a antes
   * — a lista inteira. Continua sendo uma FOTO acumulada do recorte, não um
   * fluxo por dia dentro do recorte (mesmo princípio de sempre, só que
   * agora sobre um subconjunto de leads em vez de todos).
   */
  function abrirRelatorioFunil(){
    garantirFunilCompleto(); // o relatório olha o histórico todo, não só a janela recente
    var from=(document.getElementById('f-dateFrom')||{}).value||'';
    var to=(document.getElementById('f-dateTo')||{}).value||'';
    var vend=(document.getElementById('f-selVendedor')||{}).value||'__all__';
    var origem=document.getElementById('f-selOrigem').value;
    var idPipe=(pipelineCorrente()||{}).IdPipeline||'';
    var registros=funilRecords.filter(function(r){
      if(r.pipeline!==idPipe)return false;
      if(from&&r.dateKey<from)return false;
      if(to&&r.dateKey>to)return false;
      if(vend!=='__all__'&&r.idVendedor!==vend)return false;
      if(!origemCombina(r.idCliente,origem))return false;
      return true;
    });
    var filtroInfoEl=document.getElementById('f-relatorioFiltroInfo');
    if(filtroInfoEl){
      var partes=[];
      partes.push((from||to)?('Período: '+(from?fmtDateBR(new Date(from+'T00:00:00')):'início')+' a '+(to?fmtDateBR(new Date(to+'T00:00:00')):'hoje')):'Período: tudo');
      partes.push(vend!=='__all__'?('Vendedor: '+nomeFor(vend)):'Vendedor: todos');
      partes.push(origem!=='__all__'?('Origem: '+(origem===ORIGEM_VAZIA?'(sem origem)':origem)):'Origem: todas');
      filtroInfoEl.textContent=partes.join(' · ');
    }
    var totalCriados=registros.length;
    var agoraTs=new Date();
    var tbody=document.getElementById('f-relatorioTbody');
    var etapasRelatorio=etapasDoPipeline();
    tbody.innerHTML=etapasRelatorio.map(function(etapa,idxEtapa){
      // "Novo Lead" era o nome fixo da 1ª etapa; agora é simplesmente a
      // primeira etapa do pipeline ativo, seja qual for o nome dela.
      var ehNovoLead=(idxEtapa===0);
      var agora=ehNovoLead?totalCriados:registros.filter(function(r){return r.etapa===etapa;}).length;
      var jaPassaram=ehNovoLead?totalCriados:registros.filter(function(r){return (r.etapasPassadas||[]).indexOf(etapa)!==-1;}).length;
      var conversao=totalCriados>0?(jaPassaram/totalCriados*100):0;

      var duracoesDias=[];
      registros.forEach(function(r){
        var trans=(r.transicoes||[]).slice().sort(function(a,b){return new Date(a.Em)-new Date(b.Em);});
        for(var i=0;i<trans.length;i++){
          if(trans[i].Etapa!==etapa)continue;
          var inicio=new Date(trans[i].Em);
          var fim=(i+1<trans.length)?new Date(trans[i+1].Em):agoraTs;
          duracoesDias.push((fim-inicio)/86400000);
        }
      });
      var tempoMedioTxt='—';
      if(duracoesDias.length>0){
        var media=duracoesDias.reduce(function(s,d){return s+d;},0)/duracoesDias.length;
        tempoMedioTxt=media<1?'<1d':Math.round(media)+'d';
      }

      return '<tr>'+
        '<td style="padding:8px;border-bottom:1px solid var(--line);">'+escapeHtml(etapa)+'</td>'+
        '<td style="padding:8px;border-bottom:1px solid var(--line);text-align:right;font-family:var(--mono);">'+agora+'</td>'+
        '<td style="padding:8px;border-bottom:1px solid var(--line);text-align:right;font-family:var(--mono);">'+jaPassaram+'</td>'+
        '<td style="padding:8px;border-bottom:1px solid var(--line);text-align:right;font-family:var(--mono);">'+conversao.toFixed(1).replace('.',',')+'%</td>'+
        '<td style="padding:8px;border-bottom:1px solid var(--line);text-align:right;font-family:var(--mono);">'+tempoMedioTxt+'</td>'+
      '</tr>';
    }).join('');
    document.getElementById('funilRelatorioModal').classList.remove('hidden');
  }
  function fecharRelatorioFunil(){
    document.getElementById('funilRelatorioModal').classList.add('hidden');
  }

  /**
   * Move um lead pra outra etapa arrastando no Kanban — mesmo efeito de
   * mudar a etapa pelo painel lateral (registra no FunilLog, recalcula SLA),
   * só que direto, sem precisar abrir o painel. Otimista: atualiza a tela
   * na hora, salva por trás, desfaz sozinho se o servidor recusar.
   */
  function moverLeadParaEtapa(idLead,novaEtapa,aoCancelar,ordemKanban){
    var indice=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
    if(indice===-1)return;
    var leadOriginal=funilRecords[indice];
    if(leadOriginal.etapa===novaEtapa)return; // soltou na mesma coluna, não faz nada

    // Mover direto (arrastar no Kanban, ou o select do painel de
    // visualização) pulava o campo "Motivo da perda" — só o formulário
    // completo (editar/+Novo lead) pedia isso. Pedido do Felipe: pedir o
    // motivo aqui também antes de mover pra "Perdido". `aoCancelar` é opcional
    // — só o select do painel de visualização usa, pra desfazer a escolha
    // visual do <select> se a pessoa cancelar/deixar em branco (o drag do
    // Kanban não precisa: o card nunca chega a sair do lugar antes disso).
    if(ehEtapaPerdido(novaEtapa,leadOriginal.pipeline)){
      window.SGConfirm.pedirTexto({
        titulo:'Motivo da perda',
        mensagem:'Por que "'+tituloDoCard(leadOriginal)+'" foi para "'+novaEtapa+'"?',
        placeholder:'Ex: Contratou outra empresa',
        valorInicial:leadOriginal.motivoPerda||'',
        textoConfirmar:'Mover para '+novaEtapa
      }).then(function(motivo){
        if(!motivo){ if(aoCancelar)aoCancelar(); return; } // cancelou ou deixou em branco — não move
        executarMovimentoEtapa(idLead,novaEtapa,motivo,ordemKanban);
      });
      return;
    }
    // Etapa do supervisor pede a data e a hora do próximo contato antes de mover.
    if(pedeProximoContato(novaEtapa,leadOriginal.pipeline)&&window.SGSupervisor){
      window.SGSupervisor.pedirProximoContato({
        titulo:'Próximo contato',
        mensagem:'Quando falar de novo com "'+tituloDoCard(leadOriginal)+'" em "'+novaEtapa+'"?',
        valorInicial:leadOriginal.proximoContatoEm,
        textoConfirmar:'Mover para '+novaEtapa
      }).then(function(ms){
        if(ms===null){ if(aoCancelar)aoCancelar(); return; }
        executarMovimentoEtapa(idLead,novaEtapa,leadOriginal.motivoPerda,ordemKanban,ms);
      });
      return;
    }
    executarMovimentoEtapa(idLead,novaEtapa,leadOriginal.motivoPerda,ordemKanban);
  }

  function executarMovimentoEtapa(idLead,novaEtapa,motivoPerda,ordemKanban,proximoContatoEm){
    var indice=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
    if(indice===-1)return;
    var leadOriginal=funilRecords[indice];

    var registroAnterior=Object.assign({},leadOriginal);
    var agora=new Date();
    var etapasPassadasAntes=leadOriginal.etapasPassadas||[];
    var etapasPassadasNovo=etapasPassadasAntes.indexOf(novaEtapa)===-1?etapasPassadasAntes.concat([novaEtapa]):etapasPassadasAntes;
    var transicoesNovo=(leadOriginal.transicoes||[]).concat([{Etapa:novaEtapa,Em:agora.toISOString()}]);
    var novoOrdem=typeof ordemKanban==='number'?ordemKanban:null;
    var perda=classificarPerda(leadOriginal,novaEtapa,motivoPerda);
    var registroNovo=Object.assign({},leadOriginal,{
      etapa:novaEtapa, dataProcesso:agora, dataProcessoKey:dateKey(agora),
      diasNaEtapa:0, slaColor:'green', temLog:true, etapasPassadas:etapasPassadasNovo, transicoes:transicoesNovo,
      motivoPerda:motivoPerda||'', ordemKanban:novoOrdem
    },perda?{tipoPerda:perda.tipo,tipoPerdaOrigem:perda.origem}:{},
      typeof proximoContatoEm==='number'?{proximoContatoEm:proximoContatoEm}:{});
    funilRecords[indice]=registroNovo;
    garantirDataVisivelNoFiltro(registroNovo.dataProcessoKey);
    _epoca.marcar();
    render();
    mostrarToastFunil(nomeClienteFor(leadOriginal.idCliente)+' movido para "'+novaEtapa+'".');

    apiCall('salvarFunil',{
      idOportunidade: idLead,
      idCliente: leadOriginal.idCliente, idVendedor: leadOriginal.idVendedor,
      idServico: leadOriginal.idServico,
      etapa: novaEtapa,
      observacoes: leadOriginal.obs,
      valorEstimado: leadOriginal.valor,
      motivoPerda: motivoPerda||'',
      tipoPerda: perda?perda.tipo:undefined, tipoPerdaOrigem: perda?perda.origem:undefined,
      ordemKanban: novoOrdem,
      proximoContatoEm: typeof proximoContatoEm==='number'?proximoContatoEm:undefined,
      supervisorPerguntaEm: typeof proximoContatoEm==='number'?null:undefined,
      resolverAviso: avisoParaResolver(leadOriginal,proximoContatoEm,novaEtapa)
    }).then(function(resp){
      if(!resp||!resp.ok){
        var idx=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
        if(idx!==-1)funilRecords[idx]=registroAnterior;
        _epoca.marcar();
        render();
        mostrarToastFunil((resp&&resp.erro)||'Não foi possível mover — desfeito.',true);
        return;
      }
      if(perda&&!perda.tipo)perguntarTipoPerdaAoJev(idLead,motivoPerda);
    }).catch(function(err){
      var idx=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
      if(idx!==-1)funilRecords[idx]=registroAnterior;
      _epoca.marcar();
      render();
      mostrarToastFunil('Erro de conexão — desfeito: '+err.message,true);
    });
  }

  /**
   * Tipo da perda (js/perda-categorias.js, 2026-11-03): classificado na hora em
   * que o vendedor confirma o motivo. null = não é etapa de perda, ou o motivo
   * e o tipo não mudaram (nada a gravar). tipo '' = nenhuma palavra-chave pegou;
   * o lead é gravado assim e o Jev responde depois, sem segurar a tela (crença 11).
   */
  function classificarPerda(lead,etapa,motivo){
    if(!window.SGPerda||!ehEtapaPerdido(etapa,lead&&lead.pipeline))return null;
    if(lead&&lead.tipoPerda&&String(lead.motivoPerda||'')===String(motivo||''))return null;
    var s=window.SGPerda.sugerir(motivo);
    return {tipo:s.tipo,origem:s.tipo?s.origem:''};
  }
  function perguntarTipoPerdaAoJev(idLead,motivo){
    var pedido=window.SGPerda.montarPedidoJev(motivo);
    var aplicar=function(tipo,origem){
      var idx=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
      if(idx===-1||String(funilRecords[idx].motivoPerda||'')!==String(motivo||''))return; // motivo mudou nesse meio-tempo
      funilRecords[idx]=Object.assign({},funilRecords[idx],{tipoPerda:tipo,tipoPerdaOrigem:origem});
      _epoca.marcar();
      render();
      apiCall('atualizarTipoPerdaFunil',{idOportunidade:idLead,tipoPerda:tipo,tipoPerdaOrigem:origem});
    };
    if(!pedido){ aplicar('outros','palavra'); return; }
    apiCall('sugerirCategoriaJev',{pedido:pedido}).then(function(resp){
      var r=(resp&&resp.ok&&resp.resposta)?window.SGPerda.lerRespostaJev(resp.resposta):{tipo:'outros'};
      aplicar(r.tipo,'jev');
    }).catch(function(){ aplicar('outros','jev'); });
  }

  /**
   * Chave "Prioridade" (medalha verde + fica sempre no topo, Kanban e
   * Lista) — separada de moverLeadParaEtapa/salvarLead de propósito: não
   * deve gerar uma Transicao nem mexer em etapa, só marcar/desmarcar.
   */
  function atualizarPrioridade(idLead,valor){
    var indice=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
    if(indice===-1)return;
    var anterior=funilRecords[indice].prioridade;
    funilRecords[indice].prioridade=!!valor;
    _epoca.marcar();
    render();
    apiCall('atualizarPrioridadeFunil',{idOportunidade:idLead,prioridade:!!valor}).then(function(resp){
      if(!resp||!resp.ok){
        var idx=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
        if(idx!==-1)funilRecords[idx].prioridade=anterior;
        _epoca.marcar();
        render();
        mostrarToastFunil((resp&&resp.erro)||'Não foi possível salvar a prioridade — desfeito.',true);
      }
    }).catch(function(err){
      var idx=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
      if(idx!==-1)funilRecords[idx].prioridade=anterior;
      _epoca.marcar();
      render();
      mostrarToastFunil('Erro de conexão — desfeito: '+err.message,true);
    });
  }

  /**
   * Modal "Inserir Atividade" — 3 tipos fixos (Tentativa de Contato/Conversa
   * no WhatsApp/Ligação), data/hora automática (não editável), observação
   * livre. Salvar acrescenta em `Atividades` (arrayUnion, mesmo padrão de
   * Transicoes) e redesenha a seção de Atividades do painel de visualização
   * se ainda estiver aberto no mesmo lead.
   */
  function abrirModalAtividade(idLead){
    var modal=document.getElementById('fAtividadeModal');
    if(!modal)return;
    document.getElementById('fat-tipo').value='Tentativa de Contato';
    document.getElementById('fat-obs').value='';
    document.getElementById('fat-msg').textContent='';
    var agora=new Date();
    document.getElementById('fat-quando').textContent='Registrado agora: '+agora.toLocaleDateString('pt-BR')+' às '+agora.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
    // Conversa no WhatsApp e Ligação em etapa do supervisor pedem o próximo contato.
    var leadDoModal=funilRecords.filter(function(x){return String(x.id)===String(idLead);})[0]||{};
    function pedeDataNoModal(){
      return TIPOS_ATIVIDADE_CONVERSA.indexOf(document.getElementById('fat-tipo').value)!==-1&&pedeProximoContato(leadDoModal.etapa,leadDoModal.pipeline);
    }
    preencherCampoProximoContato('fat',leadDoModal.proximoContatoEm);
    mostrarCampoProximoContato('fat',pedeDataNoModal());
    document.getElementById('fat-tipo').onchange=function(){ mostrarCampoProximoContato('fat',pedeDataNoModal()); };
    modal.classList.remove('hidden');

    function fechar(){ modal.classList.add('hidden'); }
    document.getElementById('fat-cancelarBtn').onclick=fechar;
    modal.onclick=function(e){ if(e.target===modal)fechar(); };

    document.getElementById('fat-salvarBtn').onclick=function(){
      var tipo=document.getElementById('fat-tipo').value;
      var obs=document.getElementById('fat-obs').value.trim();
      var indice=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
      if(indice===-1){ fechar(); return; }
      var pedeData=pedeDataNoModal();
      var proximoMs=pedeData?lerCampoProximoContato('fat'):null;
      var erroData=pedeData?SR().erroDaData(proximoMs,Date.now()):'';
      if(erroData){ document.getElementById('fat-msg').textContent=erroData; return; }
      var jaFoi=tipo==='Tentativa de Contato'?tentativaRepetida(funilRecords[indice]):'';
      if(jaFoi){ document.getElementById('fat-msg').textContent=jaFoi; return; }
      var proximoAntes=funilRecords[indice].proximoContatoEm;
      // Tentativa que zera a cor (TENTATIVA_ZERA_PRAZO): o lembrete de vermelho pendente deixa de valer.
      var avisoPendente=funilRecords[indice].supervisorAvisoId;
      var zera=SR()?SR().tentativaZeraPrazo({Tipo:tipo}):false;
      var resolverNaTentativa=(zera&&avisoPendente&&avisoPendente.indexOf('supervisor_lembrete:')===0)?avisoPendente:undefined;
      var novaAtividade={Tipo:tipo,Em:new Date().toISOString(),Observacao:obs};
      var atividadesAntes=funilRecords[indice].atividades||[];
      funilRecords[indice].atividades=atividadesAntes.concat([novaAtividade]);
      if(pedeData)funilRecords[indice].proximoContatoEm=proximoMs;
      // Recalcula dataProcesso/dataProcessoKey/diasNaEtapa/slaColor NA HORA
      // (mesmo padrão de moverLeadParaEtapa) — sem isso, uma Conversa no
      // WhatsApp/Ligação só aparecia no gráfico "Movimentações por dia" e no
      // filtro por dia depois que a escuta ao vivo recarregasse tudo do
      // servidor (podia demorar, ou nem acontecer se ela tivesse falhado) —
      // pedido do Felipe pra aparecer na hora, igual mudar de etapa.
      enriquecerComSLA([funilRecords[indice]]);
      garantirDataVisivelNoFiltro(funilRecords[indice].dataProcessoKey);
      _epoca.marcar();
      fechar();
      render();
      mostrarToastFunil('Atividade registrada.');
      if(leadAtual&&String(leadAtual.id)===String(idLead))abrirVisualizacaoLead(idLead);

      if(pedeData){
        apiCall('atualizarProximoContatoFunil',{idOportunidade:idLead,proximoContatoEm:proximoMs,supervisorPerguntaEm:null,resolverAviso:avisoPendente||undefined}).then(function(resp){
          if(resp&&resp.ok)return;
          var idx=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
          if(idx!==-1)funilRecords[idx].proximoContatoEm=proximoAntes;
          mostrarToastFunil((resp&&resp.erro)||'Não foi possível salvar o próximo contato.',true);
        }).catch(function(err){ mostrarToastFunil('Erro de conexão — próximo contato não salvo: '+err.message,true); });
      }
      // Contato registrado à mão sem próxima data: o sistema pergunta, e cobra se
      // ninguém marcar (2026-12-30). Data futura já marcada segue como está.
      var semData=!pedeData&&aceitaProximoContato(funilRecords[indice].etapa,funilRecords[indice].pipeline)&&!SR().temDataValida(proximoAntes,Date.now());
      apiCall('registrarAtividadeFunil',{idOportunidade:idLead,tipo:tipo,observacao:obs,resolverAviso:resolverNaTentativa,supervisorPerguntaEm:semData?SR().horarioDaPergunta(Date.now()):undefined}).then(function(resp){
        if(!resp||!resp.ok){
          var idx=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
          if(idx!==-1){
            funilRecords[idx].atividades=atividadesAntes;
            enriquecerComSLA([funilRecords[idx]]);
          }
          _epoca.marcar();
          render();
          if(leadAtual&&String(leadAtual.id)===String(idLead))abrirVisualizacaoLead(idLead);
          mostrarToastFunil((resp&&resp.erro)||'Não foi possível salvar a atividade — desfeito.',true);
        }
      }).catch(function(err){
        var idx=funilRecords.findIndex(function(x){return String(x.id)===String(idLead);});
        if(idx!==-1){
          funilRecords[idx].atividades=atividadesAntes;
          enriquecerComSLA([funilRecords[idx]]);
        }
        _epoca.marcar();
        render();
        if(leadAtual&&String(leadAtual.id)===String(idLead))abrirVisualizacaoLead(idLead);
        mostrarToastFunil('Erro de conexão — desfeito: '+err.message,true);
      });
    };
  }

  /**
   * "Fazer contato" no card do lead (2026-12-23, pedido do Felipe, como no
   * Funil da Jornada do Milhão): a mensagem da tentativa atual da etapa, sem
   * esperar o aviso do supervisor. Textos só em js/supervisor-mensagens.js.
   * Aparece nas etapas do supervisor e em Novo Lead (2026-12-28), que abre com
   * a mensagem escrita para aquele cliente. Sem ela e sem etapa anterior não há
   * texto aprovado: a caixa abre vazia. Serviço Agendado segue sem o botão.
   */
  function leadParaMensagem(r){ return {Etapa:r.etapa,Transicoes:r.transicoes,Atividades:r.atividades,MensagemContato:r.mensagemContato,MensagemContatoEm:r.mensagemContatoEm,ProximoContatoEm:r.proximoContatoEm}; }
  // Uma tentativa por cliente por dia (2026-12-30): texto do aviso, ou '' se está liberado.
  function tentativaRepetida(r){ return window.SupervisorMensagens?window.SupervisorMensagens.avisoTentativaDeHoje(leadParaMensagem(r),Date.now()):''; }
  function tentativaDoLead(r){ return window.SupervisorMensagens.numeroDaTentativa(leadParaMensagem(r)); }
  function telefoneWaDoLead(r){ return SR().telefoneWa(telefoneClienteFor(r.idCliente)||r.telefoneCliente); }
  function podeFazerContato(r){ return !!window.SupervisorMensagens&&aceitaProximoContato(r.etapa,r.pipeline); }
  // O que o botão oferece agora: a etapa que dá os textos (null quando não há
  // texto aprovado) e a mensagem escrita para o cliente, se ainda não saiu.
  function mensagensDoLead(r){
    var m=leadParaMensagem(r), etapa=window.SupervisorMensagens.etapaDaMensagem(m);
    return {propria:window.SupervisorMensagens.mensagemPropria(m),etapa:pedeProximoContato(etapa,r.pipeline)?etapa:null};
  }
  // Tentativa 0: a mensagem do cliente ou, sem ela, texto livre.
  function textoDoContato(r,tentativa){
    // Nome cru do cadastro: nomeClienteFor devolve "—" ou pedaço do id quando falta.
    var c=clientesMap[r.idCliente]||{};
    var dados={
      nome:c['Nome Razao Social']||c.Nome||r.nomeCliente||'',
      vendedor:(window.SG_SESSION||{}).nome||'', // quem manda assina
      tentativa:tentativa
    }, m=mensagensDoLead(r);
    return tentativa?window.SupervisorMensagens.mensagem(m.etapa,dados):window.SupervisorMensagens.preencher(m.propria,dados);
  }

  function abrirModalContato(idLead){
    function el(x){ return document.getElementById('fct-'+x); }
    function buscar(){ return funilRecords.filter(function(x){return String(x.id)===String(idLead);})[0]; }
    var modal=document.getElementById('fContatoModal'), r=buscar();
    if(!modal||!r||!podeFazerContato(r))return;
    var m=mensagensDoLead(r), feitas=tentativaDoLead(r)-1, atual=m.propria||!m.etapa?0:feitas+1;
    var total=m.etapa?Math.max(window.SupervisorMensagens.totalDeMensagens(m.etapa),feitas+1):0;
    var opcoes=atual?'':'<option value="0">'+(m.propria?'Mensagem deste cliente (agora)':'Texto livre')+'</option>';
    for(var n=1;n<=total;n++)opcoes+='<option value="'+n+'">Tentativa '+n+(n<=feitas?' (feita)':n===atual?' (agora)':'')+'</option>';
    el('sub').textContent=nomeClienteFor(r.idCliente)+', '+r.etapa;
    el('tentativa').innerHTML=opcoes;
    el('tentativa').value=String(atual);
    el('texto').value=textoDoContato(r,atual);
    // Só data que ainda vai chegar; a que passou já não vale.
    preencherCampoProximoContato('fct',r.proximoContatoEm>Date.now()?r.proximoContatoEm:null);
    var dataInicial=lerCampoProximoContato('fct');
    var temTelefone=!!telefoneWaDoLead(r);
    var repetida=tentativaRepetida(r);
    el('enviarBtn').disabled=!temTelefone||!!repetida;
    el('msg').textContent=temTelefone?repetida:'Cliente sem telefone válido no cadastro. Corrija o cadastro para enviar.';
    modal.classList.remove('hidden');

    function fechar(){ modal.classList.add('hidden'); }
    el('fecharBtn').onclick=fechar;
    modal.onclick=function(e){ if(e.target===modal)fechar(); };
    el('tentativa').onchange=function(){ el('texto').value=textoDoContato(r,Number(el('tentativa').value)); };
    el('copiarBtn').onclick=function(){
      var falhou=function(){ el('msg').textContent='Não foi possível copiar. Selecione o texto e copie.'; };
      if(!navigator.clipboard){ falhou(); return; }
      navigator.clipboard.writeText(el('texto').value).then(function(){ mostrarToastFunil('Texto copiado.'); }).catch(falhou);
    };
    el('enviarBtn').onclick=function(){
      var lead=buscar();
      if(!lead){ fechar(); return; }
      if(lead.etapa!==r.etapa){ el('msg').textContent='O lead mudou de etapa. Feche e abra de novo para pegar a mensagem certa.'; return; }
      // Confere o lead de agora: outra pessoa pode ter enviado com esta caixa aberta.
      var jaFoi=tentativaRepetida(lead);
      if(jaFoi){ el('msg').textContent=jaFoi; el('enviarBtn').disabled=true; return; }
      var texto=el('texto').value.trim();
      if(!texto){ el('msg').textContent='Escreva a mensagem antes de enviar.'; return; }
      var preencheuData=!!(el('proximoData').value||el('proximoHora').value);
      var proximoMs=lerCampoProximoContato('fct');
      var erroData=preencheuData?SR().erroDaData(proximoMs,Date.now()):'';
      if(erroData){ el('msg').textContent=erroData; return; }
      // Abre antes de qualquer espera, senão o navegador bloqueia a janela.
      window.open('https://wa.me/'+telefoneWaDoLead(lead)+'?text='+encodeURIComponent(texto),'_blank','noopener');
      fechar();
      registrarContatoDoCard(lead,Number(el('tentativa').value),proximoMs,preencheuData&&proximoMs===dataInicial);
    };
  }

  /**
   * Grava a Tentativa de Contato e a próxima data. Data que já estava marcada
   * e não mudou fica como está, com o aviso dela; sem data, a pergunta do
   * supervisor é agendada, igual ao Enviar do sininho.
   */
  function registrarContatoDoCard(lead,mensagem,proximoMs,dataMantida){
    var idLead=lead.id, tentativa=tentativaDoLead(lead), proximoAntes=lead.proximoContatoEm, m=mensagensDoLead(lead);
    var qual=mensagem?'Mensagem da etapa '+m.etapa:m.propria?'Mensagem deste cliente':'Mensagem escrita na hora';
    var obs=qual+' (tentativa '+tentativa+(mensagem&&mensagem!==tentativa?', texto da '+mensagem+'ª':'')+') aberta no WhatsApp pelo card.';
    var nova={Tipo:SR().TIPO_TENTATIVA,Em:new Date().toISOString(),Observacao:obs};
    // Primeira mensagem em Novo Lead leva o card para Tentativa de Contato (2026-12-30).
    var AE=window.SupervisorMensagens.AO_ENVIAR;
    var mover=lead.etapa===AE.de&&!!SR().etapaConfig(SR().idPipelineDoLead(lead.pipeline,funilPipelines),AE.para,funilPipelines);
    var passadasAntes=lead.etapasPassadas||[], entrada={Etapa:AE.para,Em:nova.Em};
    // Muda o registro que estiver na lista agora (a escuta ao vivo pode ter trocado o objeto).
    function aplicar(mudar){
      var atual=funilRecords.filter(function(x){return String(x.id)===String(idLead);})[0];
      if(!atual)return;
      mudar(atual);
      enriquecerComSLA([atual]);
      if(window.SGSupervisor&&window.SGSupervisor.leadMudou)window.SGSupervisor.leadMudou(idLead,leadParaMensagem(atual));
      _epoca.marcar();
      render();
      // Só redesenha se o card deste lead ainda estiver na tela (a falha pode chegar depois).
      var painel=document.getElementById('viewDetalhe');
      if(leadAtual&&String(leadAtual.id)===String(idLead)&&painel&&painel.classList.contains('active')&&document.getElementById('fv-fazerContatoBtn'))abrirVisualizacaoLead(idLead);
    }
    aplicar(function(x){
      x.atividades=(x.atividades||[]).concat([nova]);
      if(!dataMantida)x.proximoContatoEm=proximoMs;
      if(mover){
        x.etapa=AE.para;
        x.transicoes=(x.transicoes||[]).concat([entrada]);
        x.etapasPassadas=passadasAntes.indexOf(AE.para)===-1?passadasAntes.concat([AE.para]):passadasAntes;
      }
    });
    if(mover)garantirDataVisivelNoFiltro(dateKey(new Date()));
    var pergunta=proximoMs===null?SR().horarioDaPergunta(Date.now()):null;
    mostrarToastFunil('Tentativa registrada'+(mover?' e card movido para '+AE.para:'')+'. '+(pergunta?'Em '+SR().textoDataHora(pergunta)+' eu pergunto a próxima data.':'Próximo contato em '+SR().textoDataHora(proximoMs)+'.'));

    function desfazerTentativa(motivo){
      aplicar(function(x){
        x.atividades=(x.atividades||[]).filter(function(a){return a!==nova;});
        if(!dataMantida)x.proximoContatoEm=proximoAntes;
        if(mover&&x.etapa===AE.para){
          x.etapa=AE.de;
          x.transicoes=(x.transicoes||[]).filter(function(t){return t!==entrada;});
          x.etapasPassadas=passadasAntes;
        }
      });
      mostrarToastFunil(motivo,true);
    }
    // A data vai na mesma gravação: a tentativa repetida, recusada, não mexe nela.
    var dados={idOportunidade:idLead,tipo:nova.Tipo,observacao:obs};
    if(mover)dados.moverAoEnviar=AE;
    if(!dataMantida)Object.assign(dados,{proximoContatoEm:proximoMs,supervisorPerguntaEm:pergunta,resolverAviso:lead.supervisorAvisoId||undefined});
    apiCall('registrarAtividadeFunil',dados).then(function(resp){
      if(!resp||!resp.ok)desfazerTentativa((resp&&resp.erro)||'Não foi possível registrar a tentativa de contato.');
    }).catch(function(err){ desfazerTentativa('Erro de conexão, tentativa não registrada: '+err.message); });
  }

  /**
   * Colaboração ao vivo dentro do Funil (2026-08-25, pedido do Felipe —
   * teste escopado só nessa tela antes de pensar em levar pro resto do
   * sistema): `iniciarPresenca`/`pararPresenca` — enquanto o painel de
   * EDIÇÃO de um lead está aberto, grava um "estou editando isso" em
   * `funil_presenca/{leadId}` com heartbeat a cada 15s. Quem mais estiver
   * olhando o Funil (via `iniciarEscutaPresencaFunil`) vê o card daquele
   * lead com uma borda tracejada verde pulsando. Não trava nada — é só
   * aviso, dois vendedores PODEM editar o mesmo lead ao mesmo tempo, só
   * ficam sabendo um do outro. Sem TTL no servidor: cada leitor ignora
   * sozinho qualquer presença com mais de `PRESENCA_EXPIRA_MS` (aba
   * fechada/sem internet não deixa o indicador "preso" pra sempre).
   *
   * A atualização ao vivo da coleção `funil` em si (card se movendo pra
   * outro usuário sem precisar de F5) não é mais um listener PRÓPRIO desta
   * tela — vem do registro compartilhado `SGUtil.assinarColecao('funil',…)`
   * usado em `fetchData()`, que qualquer outra tela (Dashboard, Vendas)
   * também pode aproveitar sem custar uma leitura a mais (ver
   * segundo-cerebro/padroes/dados-e-seguranca.md).
   */
  function iniciarEscutaPresencaFunil(){
    if(unsubPresencaAoVivo)return;
    if(typeof firebase==='undefined'||!firebase.firestore)return;
    unsubPresencaAoVivo=window.SGUtil.escutarComRetry(function(){ return firebase.firestore().collection('funil_presenca'); },function(snap){
      var novoMapa={};
      snap.forEach(function(doc){
        var d=doc.data();
        novoMapa[doc.id]={uid:d.Uid,nome:d.Nome,em:Date.parse(d.Em)||0};
      });
      presencaMap=novoMapa;
      aplicarIndicadoresPresenca();
    },'presença do funil');
    // Reavalia expiração mesmo sem nenhuma escrita nova chegar (ex.: alguém
    // fechou a aba sem avisar — sem isso o indicador só some quando outra
    // presença qualquer mudar em algum lugar da coleção).
    setInterval(aplicarIndicadoresPresenca,10000);
  }

  function aplicarIndicadoresPresenca(){
    var agora=Date.now();
    var meuIdAtual=window.SGUtil.meuId?window.SGUtil.meuId():null;
    var alvos=document.querySelectorAll('#f-kanbanWrap .kanban-card[data-id], #f-tbody tr[data-id]');
    alvos.forEach(function(el){
      var id=el.getAttribute('data-id');
      var p=presencaMap[id];
      var ativo=!!(p&&(agora-p.em)<PRESENCA_EXPIRA_MS&&String(p.uid)!==String(meuIdAtual));
      el.classList.toggle('sendo-editado',ativo);
      el.title=ativo?(p.nome+' está editando este lead agora…'):'';
    });
  }

  function escreverPresenca(leadId){
    if(!leadId||typeof firebase==='undefined'||!firebase.firestore)return;
    var sessao=window.SG_SESSION||{};
    firebase.firestore().collection('funil_presenca').doc(leadId).set({
      Uid:sessao.idVendedor||'', Nome:sessao.nome||'Alguém', Em:new Date().toISOString()
    }).catch(function(){}); // cosmético — uma falha aqui nunca deve travar a edição de verdade
  }

  function iniciarPresenca(leadId){
    pararPresenca(); // nunca deixa 2 presenças abertas ao mesmo tempo por mim
    if(!leadId)return; // lead novo (ainda sem salvar) não tem card pra marcar
    presencaAtualLeadId=leadId;
    escreverPresenca(leadId);
    presencaHeartbeatTimer=setInterval(function(){ escreverPresenca(leadId); },PRESENCA_HEARTBEAT_MS);
  }

  function pararPresenca(){
    if(presencaHeartbeatTimer){ clearInterval(presencaHeartbeatTimer); presencaHeartbeatTimer=null; }
    if(presencaAtualLeadId&&typeof firebase!=='undefined'&&firebase.firestore){
      firebase.firestore().collection('funil_presenca').doc(presencaAtualLeadId).delete().catch(function(){});
    }
    presencaAtualLeadId=null;
  }

  /**
   * Painel de VISUALIZAÇÃO do lead — é o que abre ao clicar numa linha da
   * tabela ou num card do Kanban. Só leitura; o lápis no topo é que chama
   * abrirPainelLead(id) pra editar de verdade, e a lixeira exclui direto.
   */
  function renderListaAtividadesFunil(atividades){
    var lista=(atividades||[]).slice().sort(function(a,b){return new Date(b.Em)-new Date(a.Em);});
    if(!lista.length)return '<p style="font-size:12.5px;color:var(--ink-faint);margin:8px 0 0;">Nenhuma atividade registrada ainda.</p>';
    return '<div style="margin-top:8px;">'+lista.map(function(a){
      var d=new Date(a.Em);
      var quando=isNaN(d)?'—':(d.toLocaleDateString('pt-BR')+' às '+d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}));
      return '<div style="padding:8px 0;border-bottom:1px solid var(--line);">'+
        '<div style="display:flex;justify-content:space-between;gap:8px;font-size:12.5px;"><strong>'+escapeHtml(a.Tipo)+'</strong><span style="color:var(--ink-faint);white-space:nowrap;">'+quando+'</span></div>'+
        (a.Observacao?'<div style="font-size:12.5px;color:var(--ink-soft);margin-top:3px;">'+escapeHtml(a.Observacao)+'</div>':'')+
      '</div>';
    }).join('')+'</div>';
  }

  function abrirVisualizacaoLead(idOportunidade){
    var r=funilRecords.filter(function(x){return String(x.id)===String(idOportunidade);})[0];
    if(!r)return;
    leadAtual=r;
    var c=clientesMap[r.idCliente]||{};
    // Só temos o nome desnormalizado (ou nem isso) — busca o cliente completo
    // (1 leitura, com cache) e reabre a visualização com telefone/e-mail/CPF/endereço.
    if(r.idCliente&&(!clientesMap[r.idCliente]||clientesMap[r.idCliente]._parcial)){
      window.SGUtil.buscarClientePorId(r.idCliente).then(function(full){
        if(!full)return;
        clientesMap[r.idCliente]=full;
        if(leadAtual&&String(leadAtual.id)===String(idOportunidade))abrirVisualizacaoLead(idOportunidade);
      });
    }
    var etapasOpts=etapasDoPipeline(r.pipeline).map(function(e){return '<option value="'+escapeHtml(e)+'" '+(e===r.etapa?'selected':'')+'>'+escapeHtml(e)+'</option>';}).join('');
    var contato=podeFazerContato(r);
    var html=(contato?'<div class="ad-section" style="display:flex;justify-content:space-between;align-items:center;gap:12px;">'+
        '<div style="min-width:0;"><h4 style="margin:0;">Contato</h4><div style="font-size:12.5px;color:var(--ink-soft);margin-top:3px;">'+(mensagensDoLead(r).propria?'Mensagem escrita para este cliente':'Tentativa '+tentativaDoLead(r)+(mensagensDoLead(r).etapa===r.etapa?' nesta etapa':''))+'</div></div>'+
        '<button type="button" id="fv-fazerContatoBtn" class="connect-btn" style="flex:none;width:auto;">Fazer contato</button>'+
      '</div>':'')+
      '<div class="ad-section">'+
      '<div class="ad-row" style="margin-top:0;align-items:center;">'+
        '<span class="dl">Etapa</span>'+
        '<select id="fv-etapaSelect" style="font-family:var(--sans);font-size:12px;font-weight:600;border:1px solid var(--line);border-radius:20px;padding:4px 10px;background:#fff;color:var(--ink);cursor:pointer;">'+etapasOpts+'</select>'+
      '</div>'+
      (r.proximoContatoEm&&SR()?'<div class="ad-row"><span class="dl">Próximo contato</span><span class="dv">'+escapeHtml(SR().textoDataHora(r.proximoContatoEm))+'</span></div>':'')+
      '<div class="ad-row" style="align-items:center;"><span class="dl">Prioridade</span><label class="switch"><input type="checkbox" id="fv-prioridadeToggle" '+(r.prioridade?'checked':'')+'><span class="slider"></span></label></div>'+
      '<div class="ad-row" style="margin-top:10px;"><span class="dl">Cliente</span><span class="dv"><button type="button" id="fv-clienteLink" class="link-btn">'+escapeHtml(nomeClienteFor(r.idCliente))+'</button></span></div>'+
      (c.Telefone?'<div class="ad-row"><span class="dl">Telefone</span><span class="dv">'+escapeHtml(c.Telefone)+'</span></div>':'')+
      (c.Email?'<div class="ad-row"><span class="dl">E-mail</span><span class="dv">'+escapeHtml(c.Email)+'</span></div>':'')+
      (c['CPF ou CNPJ']?'<div class="ad-row"><span class="dl">CPF/CNPJ</span><span class="dv">'+escapeHtml(c['CPF ou CNPJ'])+'</span></div>':'')+
      (c['Tipo Pessoa']?'<div class="ad-row"><span class="dl">Tipo</span><span class="dv">'+escapeHtml(c['Tipo Pessoa'])+'</span></div>':'')+
      (c.Endereco?'<div class="ad-row"><span class="dl">Endereço</span><span class="dv">'+escapeHtml(c.Endereco)+'</span></div>':'')+
      (c['Status Cliente']?'<div class="ad-row"><span class="dl">Status do cliente</span><span class="dv">'+escapeHtml(c['Status Cliente'])+'</span></div>':'')+
      '<div class="ad-row"><span class="dl">Vendedor</span><span class="dv">'+escapeHtml(nomeFor(r.idVendedor))+'</span></div>'+
      '<div class="ad-row"><span class="dl">Serviço</span><span class="dv">'+escapeHtml(nomeServicoFunil(r.idServico))+'</span></div>'+
      '<div class="ad-row"><span class="dl">Valor estimado</span><span class="dv">'+fmtMoney(r.valor)+'</span></div>'+
      (r.atividadeAdm?'<div class="ad-row"><span class="dl">Atividade</span><span class="dv">'+escapeHtml(r.atividadeAdm)+'</span></div>':'')+
      (r.motivoPerda&&window.SGPerda?'<div class="ad-row"><span class="dl">Tipo da perda</span><span class="dv">'+escapeHtml(window.SGPerda.rotuloDe(window.SGPerda.tipoDoLead(r.tipoPerda,r.motivoPerda)))+(r.tipoPerdaOrigem==='jev'?' (Jev)':'')+'</span></div>':'')+
      (r.motivoPerda?'<div class="ad-row"><span class="dl">Motivo da perda</span><span class="dv">'+escapeHtml(r.motivoPerda)+'</span></div>':'')+
    '</div>';
    // "Copiar para outro pipeline" — só faz sentido se existir outro pipeline.
    var outrosPipelines=pipelinesOrdenados().filter(function(p){ return String(p.IdPipeline)!==String(r.pipeline); });
    if(outrosPipelines.length){
      html+='<div class="ad-section"><h4>Copiar para outro pipeline</h4>'+
        '<div style="font-size:11.5px;color:var(--ink-faint);margin-bottom:8px;">Cria um card novo do mesmo cliente no pipeline escolhido, começando na primeira etapa dele. Este card aqui continua como está.</div>'+
        '<div style="display:flex;gap:6px;">'+
          '<select id="fv-copiarPipeline" style="flex:1;min-width:0;font-family:var(--sans);font-size:13px;border:1px solid var(--line);border-radius:7px;padding:8px 10px;background:#fff;color:var(--ink);">'+
            outrosPipelines.map(function(p){return '<option value="'+escapeHtml(p.IdPipeline)+'">'+escapeHtml(p.Nome)+'</option>';}).join('')+
          '</select>'+
          '<button type="button" id="fv-copiarBtn" class="reset-btn" style="flex:none;">Copiar</button>'+
        '</div>'+
      '</div>';
    }
    if(r.obs){
      html+='<div class="ad-section"><h4>Observações</h4><p style="font-size:13px;color:var(--ink);line-height:1.5;white-space:pre-line;">'+escapeHtml(r.obs)+'</p></div>';
    }
    html+='<div class="ad-section"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;"><h4 style="margin:0;">Atividades</h4><button type="button" id="fv-inserirAtividadeBtn" class="connect-btn" style="padding:7px 14px;font-size:12px;">+ Inserir Atividade</button></div>'+
      renderListaAtividadesFunil(r.atividades)+
    '</div>';
    html+='<div class="ad-section"><h4>Histórico</h4>'+
      '<div class="ad-row"><span class="dl">Criado em</span><span class="dv">'+(r.dt?fmtDateBR(r.dt):'—')+'</span></div>'+
      '<div class="ad-row"><span class="dl">Nessa etapa desde</span><span class="dv">'+(r.dataProcesso?fmtDateBR(r.dataProcesso):'—')+(entrouPeloSistema(r)?' (ação do sistema)':'')+'</span></div>'+
      '<div class="ad-row"><span class="dl">Dias na etapa</span><span class="dv">'+r.diasNaEtapa+' dia(s)</span></div>'+
    '</div>';

    window.SGViewPanel.abrir({
      titulo:tituloDoCard(r),
      html:html,
      onEditar:function(){ abrirPainelLead(idOportunidade); },
      onExcluir:function(){ leadAtual=r; excluirLead(); },
      onAbrir:function(){
        var copiarBtn=document.getElementById('fv-copiarBtn');
        if(copiarBtn){
          copiarBtn.addEventListener('click',function(){
            copiarLeadParaPipeline(r,document.getElementById('fv-copiarPipeline').value);
          });
        }
        document.getElementById('fv-etapaSelect').addEventListener('change',function(e){
          var etapaAnterior=r.etapa;
          moverLeadParaEtapa(r.id,e.target.value,function(){ e.target.value=etapaAnterior; });
        });
        document.getElementById('fv-prioridadeToggle').addEventListener('change',function(e){ atualizarPrioridade(r.id,e.target.checked); });
        document.getElementById('fv-inserirAtividadeBtn').addEventListener('click',function(){ abrirModalAtividade(r.id); });
        if(contato)document.getElementById('fv-fazerContatoBtn').addEventListener('click',function(){ abrirModalContato(r.id); });
        var clienteLink=document.getElementById('fv-clienteLink');
        if(clienteLink){
          clienteLink.addEventListener('click',function(){
            if(!(window.clientesApp&&window.clientesApp.abrirVisualizacao))return;
            // Aqui (diferente de Agendamentos) o painel do lead e o do
            // cliente são o MESMO viewDetalhe compartilhado — abrir o
            // cliente troca o conteúdo em vez de empilhar de verdade. O
            // segundo argumento reabre este mesmo lead quando o painel do
            // cliente for fechado, simulando o "voltar".
            window.clientesApp.abrirVisualizacao(r.idCliente,function(){ abrirVisualizacaoLead(idOportunidade); });
          });
        }
      }
    });
  }

  /**
   * Copia um card pra outro pipeline (2026-08-31): cria um card NOVO do mesmo
   * cliente no pipeline escolhido, na primeira etapa dele, com histórico
   * limpo — o card de origem continua exatamente como estava. Guarda
   * CopiadoDeOportunidade pra dar pra rastrear de onde veio.
   */
  function copiarLeadParaPipeline(r,idPipelineDestino){
    if(!r||!idPipelineDestino)return;
    var destino=pipelinePorId(idPipelineDestino);
    if(!destino){ mostrarToastFunil('Pipeline de destino não encontrado.',true); return; }
    var etapasDestino=etapasDoPipeline(idPipelineDestino);
    if(!etapasDestino.length){ mostrarToastFunil('O pipeline "'+destino.Nome+'" ainda não tem etapas configuradas.',true); return; }
    var primeiraEtapa=etapasDestino[0];
    var agora=new Date();
    var novoId=window.SGId.gerar();
    var registroNovo={
      id:novoId, idCliente:r.idCliente, idVendedor:r.idVendedor, idServico:r.idServico,
      etapa:primeiraEtapa, obs:r.obs||'', valor:r.valor||0, motivoPerda:'',
      pipeline:idPipelineDestino, atividadeAdm:'', idVendaOrigem:'',
      dt:agora, dateKey:dateKey(agora),
      dataProcesso:agora, dataProcessoKey:dateKey(agora),
      diasNaEtapa:0, slaColor:'green', temLog:true, prioridade:false,
      etapasPassadas:[primeiraEtapa], transicoes:[{Etapa:primeiraEtapa,Em:agora.toISOString()}], atividades:[]
    };
    funilRecords.push(registroNovo);
    _epoca.marcar();
    // Leva a pessoa direto pro card novo, no pipeline de destino — senão o
    // card "some" (fica numa aba que não está aberta) e parece que não criou.
    pipelineAtivo=idPipelineDestino;
    window.SGLocal.guardar('sg_funil_pipeline',pipelineAtivo);
    if(window.SGViewPanel)window.SGViewPanel.fechar();
    renderAbasPipeline();renderStagePills();
    garantirDataVisivelNoFiltro(registroNovo.dataProcessoKey);
    render();
    mostrarToastFunil('Copiado para "'+destino.Nome+'".');

    apiCall('salvarFunil',{
      idOportunidade:novoId,
      idCliente:r.idCliente, idVendedor:r.idVendedor, idServico:r.idServico||'',
      etapa:primeiraEtapa, observacoes:r.obs||'', valorEstimado:r.valor||0, motivoPerda:'',
      pipeline:idPipelineDestino, copiadoDeOportunidade:r.id
    }).then(function(resp){
      if(!resp||!resp.ok){
        funilRecords=funilRecords.filter(function(x){return String(x.id)!==String(novoId);});
        _epoca.marcar();render();
        mostrarToastFunil((resp&&resp.erro)||'Não foi possível copiar — desfeito.',true);
        return;
      }
      if(resp.idOportunidade&&String(resp.idOportunidade)!==String(novoId)){
        var idx=funilRecords.findIndex(function(x){return String(x.id)===String(novoId);});
        if(idx!==-1)funilRecords[idx].id=resp.idOportunidade;
        render();
      }
    }).catch(function(err){
      funilRecords=funilRecords.filter(function(x){return String(x.id)!==String(novoId);});
      _epoca.marcar();render();
      mostrarToastFunil('Erro de conexão — cópia desfeita: '+err.message,true);
    });
  }

  /**
   * Abre o painel lateral pra editar um lead existente (idOportunidade) ou
   * criar um novo (idOportunidade null/undefined).
   */
  function abrirPainelLead(idOportunidade){
    var r=idOportunidade?funilRecords.filter(function(x){return String(x.id)===String(idOportunidade);})[0]:null;
    leadAtual=r;
    iniciarPresenca(idOportunidade||null);

    document.getElementById('fd-title').textContent=r?tituloDoCard(r):'Novo lead';
    document.getElementById('fd-excluirBtn').style.display=r?'flex':'none';

    var etapasOpts=etapasDoPipeline(r?r.pipeline:null).map(function(e){return '<option value="'+escapeHtml(e)+'">'+escapeHtml(e)+'</option>';}).join('');

    var html='<div class="ad-section">'+
      '<div class="uform-field">'+
        '<label>Cliente <span class="req">*</span></label>'+
        '<div class="combo-with-toggle">'+
          '<div class="combo-wrap">'+
            '<input type="text" id="fd-clienteBusca" placeholder="Digite o nome do cliente…" autocomplete="off">'+
            '<input type="hidden" id="fd-cliente">'+
            '<div class="combo-dropdown hidden" id="fd-clienteDropdown"></div>'+
          '</div>'+
          '<button type="button" class="combo-toggle-btn" id="fd-clienteInfoToggle" title="Ver contato e endereço do cliente" aria-expanded="false">&#9662;</button>'+
        '</div>'+
        '<div class="cliente-info-panel hidden" id="fd-clienteInfoPanel"></div>'+
        '<button type="button" class="reset-btn" id="fd-cadastrarClienteBtn" style="width:100%;margin-top:8px;">+ Cadastrar cliente</button>'+
      '</div>'+
      '<div class="uform-field">'+
        '<label>Vendedor responsável <span class="req">*</span></label>'+
        '<div class="combo-wrap">'+
          '<input type="text" id="fd-vendedorBusca" placeholder="Digite o nome do vendedor…" autocomplete="off">'+
          '<input type="hidden" id="fd-vendedor">'+
          '<div class="combo-dropdown hidden" id="fd-vendedorDropdown"></div>'+
        '</div>'+
      '</div>'+
      '<div class="uform-field">'+
        '<label>Serviço <span class="req">*</span></label>'+
        '<div class="combo-wrap">'+
          '<input type="text" id="fd-servicoBusca" placeholder="Digite o nome do serviço…" autocomplete="off">'+
          '<input type="hidden" id="fd-servico">'+
          '<div class="combo-dropdown hidden" id="fd-servicoDropdown"></div>'+
        '</div>'+
        '<button type="button" class="reset-btn" id="fd-addServicoBtn" style="width:100%;margin-top:8px;">+ Adicionar serviço</button>'+
      '</div>'+
      '<div class="uform-field">'+
        '<label>Etapa <span class="req">*</span></label>'+
        '<select id="fd-etapa">'+etapasOpts+'</select>'+
      '</div>'+
      htmlCampoProximoContato('fd')+
      '<div class="uform-field" id="fd-motivoPerdaWrap" style="display:none;"><label>Motivo da perda</label><input type="text" id="fd-motivoPerda" placeholder="Ex: Contratou outra empresa"></div>'+
      '<div class="uform-field"><label>Valor estimado <span class="req">*</span></label><input type="number" id="fd-valor" step="0.01" min="0"></div>'+
      '<div class="uform-field"><label>Observações</label><textarea id="fd-obs" rows="4" style="width:100%;font-family:var(--sans);font-size:13px;border:1px solid var(--line);border-radius:7px;padding:9px 12px;background:#fff;color:var(--ink);resize:vertical;"></textarea></div>'+
    '</div>';

    if(r){
      html+='<div class="ad-section"><h4>Histórico</h4>'+
        '<div class="ad-row"><span class="dl">Criado em</span><span class="dv">'+(r.dt?fmtDateBR(r.dt):'—')+'</span></div>'+
        '<div class="ad-row"><span class="dl">Nessa etapa desde</span><span class="dv">'+(r.dataProcesso?fmtDateBR(r.dataProcesso):'—')+(entrouPeloSistema(r)?' (ação do sistema)':'')+'</span></div>'+
        '<div class="ad-row"><span class="dl">Dias na etapa</span><span class="dv">'+r.diasNaEtapa+' dia(s)</span></div>'+
      '</div>';
    }

    document.getElementById('fd-body').innerHTML=html;
    document.getElementById('fd-cliente').value=r?(r.idCliente||''):'';
    document.getElementById('fd-clienteBusca').value=r?nomeClienteFor(r.idCliente):'';
    wireComboCliente();
    wireToggleInfoClienteFunil();
    renderInfoClienteFunil();
    document.getElementById('fd-cadastrarClienteBtn').addEventListener('click',function(){ abrirClienteRapido(); });

    window.SGCombo.criar({
      inputId:'fd-vendedorBusca', hiddenId:'fd-vendedor', dropdownId:'fd-vendedorDropdown',
      getOpcoes:function(){
        return Object.keys(vendedoresTodosMap).map(function(id){return vendedoresTodosMap[id];})
          .filter(function(v){return (v.Status||'').trim().toLowerCase()!=='inativo';})
          .sort(function(a,b){return (a.Nome||'').localeCompare(b.Nome||'','pt-BR');})
          .map(function(v){return {id:v.IdVendedor,label:v.Nome};});
      },
      valorInicial:r?{id:r.idVendedor,label:nomeFor(r.idVendedor)}:(window.SG_SESSION?{id:window.SG_SESSION.idVendedor,label:nomeFor(window.SG_SESSION.idVendedor)}:null)
    });

    function opcoesServico(){
      return Object.keys(servicosMapFunil).map(function(id){return servicosMapFunil[id];})
        .sort(function(a,b){return (a['Nome Servico']||'').localeCompare(b['Nome Servico']||'','pt-BR');})
        .map(function(s){return {id:s.IdServico,label:s['Nome Servico']||s.IdServico};});
    }
    window.SGCombo.criar({
      inputId:'fd-servicoBusca', hiddenId:'fd-servico', dropdownId:'fd-servicoDropdown',
      getOpcoes:opcoesServico,
      valorInicial:r&&r.idServico?{id:r.idServico,label:nomeServicoFunil(r.idServico)}:null,
      addBtnId:'fd-addServicoBtn',
      onAdicionar:function(){
        window.SGConfirm.pedirTexto({titulo:'Novo serviço',mensagem:'Nome do novo serviço:',textoConfirmar:'Criar'}).then(function(nome){
          if(!nome)return;
          apiCall('criarServicoRapido',{nomeServico:nome.trim()}).then(function(resp){
            if(!resp||!resp.ok){ mostrarToastFunil((resp&&resp.erro)||'Não foi possível criar o serviço.',true); return; }
            servicosMapFunil[resp.idServico]={IdServico:resp.idServico,'Nome Servico':resp.nomeServico};
            document.getElementById('fd-servico').value=resp.idServico;
            document.getElementById('fd-servicoBusca').value=resp.nomeServico;
            mostrarToastFunil('Serviço "'+resp.nomeServico+'" criado.');
          });
        });
      }
    });

    // Lead novo já nasce na PRIMEIRA etapa do pipeline ativo (antes era o
    // nome fixo 'Novo Lead', que só existe no Comercial).
    document.getElementById('fd-etapa').value=r?r.etapa:(etapasDoPipeline()[0]||'');
    document.getElementById('fd-valor').value=r?(r.valor||''):'';
    document.getElementById('fd-obs').value=r?(r.obs||''):'';
    document.getElementById('fd-motivoPerda').value=r?(r.motivoPerda||''):'';
    atualizarVisibilidadeMotivoPerda();
    document.getElementById('fd-etapa').addEventListener('change',atualizarVisibilidadeMotivoPerda);
    preencherCampoProximoContato('fd',r?r.proximoContatoEm:null);
    atualizarVisibilidadeProximoContato();
    document.getElementById('fd-etapa').addEventListener('change',atualizarVisibilidadeProximoContato);

    document.getElementById('funilDetalhe').classList.add('active');
    document.getElementById('adBackdrop').classList.add('active');
  }

  /**
   * Combo de busca de cliente: digita o nome, aparece uma lista filtrada
   * embaixo, clica pra escolher. Substitui o <select> gigante de antes.
   */
  function wireComboCliente(){
    var input=document.getElementById('fd-clienteBusca');
    var hidden=document.getElementById('fd-cliente');
    var dropdown=document.getElementById('fd-clienteDropdown');

    function renderOpcoes(filtro){
      var termo=(filtro||'').trim().toLowerCase();
      // A lista completa só existe depois de garantirClientesCarregados().
      // Enquanto carrega, mostra aviso em vez de "nenhum cliente encontrado".
      if(!_clientesAssinados||(!Object.keys(clientesMap).length)){
        garantirClientesCarregados();
        dropdown.innerHTML='<div class="combo-empty">Carregando clientes…</div>';
        dropdown.classList.remove('hidden');
        return;
      }
      var lista=Object.keys(clientesMap).map(function(id){return clientesMap[id];})
        .filter(function(c){
          if(!termo)return true;
          var nome=(c['Nome Razao Social']||c.Nome||'').toLowerCase();
          return nome.indexOf(termo)!==-1;
        })
        .sort(function(a,b){return (a['Nome Razao Social']||a.Nome||'').localeCompare(b['Nome Razao Social']||b.Nome||'','pt-BR');})
        .slice(0,60);
      if(!lista.length){
        dropdown.innerHTML='<div class="combo-empty">Nenhum cliente encontrado com esse nome.</div>';
      }else{
        dropdown.innerHTML=lista.map(function(c){
          return '<div class="combo-item" data-id="'+escapeHtml(c.IdCliente)+'" data-nome="'+escapeHtml(c['Nome Razao Social']||c.Nome||'')+'">'+escapeHtml(c['Nome Razao Social']||c.Nome||c.IdCliente)+'</div>';
        }).join('');
      }
      dropdown.classList.remove('hidden');
      dropdown.querySelectorAll('.combo-item').forEach(function(item){
        item.addEventListener('mousedown',function(e){ // mousedown (não click) pra disparar antes do blur do input
          e.preventDefault();
          hidden.value=item.getAttribute('data-id');
          input.value=item.getAttribute('data-nome');
          dropdown.classList.add('hidden');
          renderInfoClienteFunil();
        });
      });
    }
    _renderOpcoesClienteFunil=renderOpcoes;
    input.addEventListener('input',function(){ hidden.value=''; renderOpcoes(input.value); renderInfoClienteFunil(); });
    input.addEventListener('focus',function(){ garantirClientesCarregados(); renderOpcoes(input.value); });
    input.addEventListener('blur',function(){ setTimeout(function(){ dropdown.classList.add('hidden'); },150); });
  }

  /**
   * Painel de contato/endereço do cliente selecionado no lead — some por
   * padrão, abre ao clicar na seta ao lado do campo Cliente. O conteúdo é
   * sempre recalculado na hora de abrir (e também é atualizado toda vez que
   * a seleção do cliente muda), então nunca fica com dado velho na tela.
   */
  function renderInfoClienteFunil(){
    var painel=document.getElementById('fd-clienteInfoPanel');
    if(!painel)return;
    var idCliente=document.getElementById('fd-cliente')?document.getElementById('fd-cliente').value:'';
    if(!idCliente){
      painel.innerHTML='<div class="cip-row"><span class="cip-val">Selecione um cliente para ver telefone, e-mail e endereço.</span></div>';
      return;
    }
    var c=clientesMap[idCliente];
    // Só temos o nome desnormalizado (ou nem isso) — busca o cliente completo
    // (uma leitura, com cache) pra mostrar e-mail/CPF/endereço, sem baixar a
    // coleção inteira. Ver SGUtil.buscarClientePorId.
    if(!c||c._parcial){
      painel.innerHTML='<div class="cip-row"><span class="cip-val">Carregando contato do cliente…</span></div>';
      window.SGUtil.buscarClientePorId(idCliente).then(function(full){
        if(!full){ painel.innerHTML='<div class="cip-row"><span class="cip-val">Contato do cliente não encontrado.</span></div>'; return; }
        clientesMap[idCliente]=full;
        var atual=document.getElementById('fd-cliente');
        if(atual&&atual.value===idCliente)renderInfoClienteFunil();
      });
      return;
    }
    var telefone=c.Telefone||'—';
    var origem=c.Origem||'—';
    var email=c.Email||'—';
    var cpfCnpj=c['CPF ou CNPJ']||c.CPFEquatorial||'—';
    var endereco=c.Endereco||'—';
    painel.innerHTML=
      '<div class="cip-row"><span class="cip-label">Telefone</span><span class="cip-val">'+escapeHtml(telefone)+'</span></div>'+
      '<div class="cip-row"><span class="cip-label">Origem</span><span class="cip-val">'+escapeHtml(origem)+'</span></div>'+
      '<div class="cip-row"><span class="cip-label">E-mail</span><span class="cip-val">'+escapeHtml(email)+'</span></div>'+
      '<div class="cip-row"><span class="cip-label">CPF/CNPJ</span><span class="cip-val">'+escapeHtml(cpfCnpj)+'</span></div>'+
      '<div class="cip-row"><span class="cip-label">Endereço</span><span class="cip-val">'+escapeHtml(endereco)+'</span></div>';
  }

  function wireToggleInfoClienteFunil(){
    var btn=document.getElementById('fd-clienteInfoToggle');
    var painel=document.getElementById('fd-clienteInfoPanel');
    if(!btn||!painel||btn.dataset.wired)return;
    btn.dataset.wired='1';
    btn.addEventListener('click',function(){
      var abrindo=painel.classList.contains('hidden');
      if(abrindo)renderInfoClienteFunil();
      painel.classList.toggle('hidden',!abrindo);
      btn.classList.toggle('open',abrindo);
      btn.setAttribute('aria-expanded',abrindo?'true':'false');
    });
  }

  /**
   * Unidades beneficiárias no cadastro rápido — mesmo padrão de
   * js/clientes.js (lista de tamanho livre, guardada como array no doc do
   * cliente), duplicado aqui porque as funções de clientes.js ficam
   * fechadas no IIFE daquele módulo.
   */
  function renderBeneficiariasRapido(lista){
    var wrap=document.getElementById('cr-beneficiariasList');
    wrap.innerHTML=(lista||[]).map(function(b,i){
      return '<div class="beneficiaria-row" data-idx="'+i+'">'+
        '<input type="text" class="benef-numero" placeholder="Número da UC" value="'+escapeHtml(b.Numero||'')+'">'+
        '<input type="text" class="benef-obs" placeholder="Observação (opcional)" value="'+escapeHtml(b.Observacao||'')+'">'+
        '<button type="button" class="benef-remover" title="Remover">✕</button>'+
      '</div>';
    }).join('');
    wrap.querySelectorAll('.benef-remover').forEach(function(btn){
      btn.addEventListener('click',function(){ btn.closest('.beneficiaria-row').remove(); });
    });
  }
  function lerBeneficiariasRapido(){
    return Array.from(document.querySelectorAll('#cr-beneficiariasList .beneficiaria-row')).map(function(row){
      return {
        Numero:row.querySelector('.benef-numero').value.trim(),
        Observacao:row.querySelector('.benef-obs').value.trim()
      };
    }).filter(function(b){ return b.Numero||b.Observacao; });
  }
  function adicionarBeneficiariaRapido(){
    var wrap=document.getElementById('cr-beneficiariasList');
    var div=document.createElement('div');
    div.className='beneficiaria-row';
    div.innerHTML='<input type="text" class="benef-numero" placeholder="Número da UC">'+
      '<input type="text" class="benef-obs" placeholder="Observação (opcional)">'+
      '<button type="button" class="benef-remover" title="Remover">✕</button>';
    wrap.appendChild(div);
    div.querySelector('.benef-remover').addEventListener('click',function(){ div.remove(); });
    div.querySelector('.benef-numero').focus();
  }

  /**
   * Cadastro rápido de cliente — abre POR CIMA do painel do lead (que
   * continua ativo por baixo). Ao salvar ou voltar, some e o lead continua
   * de onde parou.
   */
  function abrirClienteRapido(){
    garantirClientesCarregados(); // o aviso de cliente duplicado precisa da lista completa
    document.getElementById('cr-nome').value='';
    document.getElementById('cr-tipoPessoa').value='Física';
    document.getElementById('cr-nomeMae').value='';
    document.getElementById('cr-rg').value='';
    document.getElementById('cr-dataExpedicaoRg').value='';
    document.getElementById('cr-dataNascimento').value='';
    document.getElementById('cr-telefone').value='';
    window.SGCombo.criar({
      inputId:'cr-origem', hiddenId:'cr-origemHidden', dropdownId:'cr-origemDropdown',
      getOpcoes:function(){
        var def=['Tráfego pago','Base Resolve','indicação Bene'];
        var extra = Object.keys(clientesMap).map(function(k){return clientesMap[k].Origem;})
          .filter(function(x){return x && def.indexOf(x)===-1;}).filter(function(v,i,a){return a.indexOf(v)===i;}).sort();
        return def.concat(extra).map(function(o){return {id:o,label:o};});
      },
      valorInicial: null
    });
    document.getElementById('cr-cpfCnpj').value='';
    document.getElementById('cr-email').value='';
    document.getElementById('cr-endereco').value='';
    document.getElementById('cr-cep').value='';
    document.getElementById('cr-ocupacao').value='';
    document.getElementById('cr-renda').value='';
    document.getElementById('cr-msg').textContent='';
    document.getElementById('cr-avisoDuplicado').classList.add('hidden');
    document.getElementById('cr-avisoDuplicadoDetalhe').textContent='';
    document.getElementById('cr-avisoDuplicadoDetalhe').className='';
    document.getElementById('cr-avisoDuplicadoDetalhe').onclick=null;
    document.getElementById('cr-confirmarDiferente').checked=false;
    document.getElementById('cr-titularSim').checked=false;
    document.getElementById('cr-titularNao').checked=false;
    document.getElementById('cr-cpfEquatorial').value='';
    document.getElementById('cr-cpfEquatorial').readOnly=false;
    document.getElementById('cr-dataNascimentoEquatorial').value='';
    document.getElementById('cr-emailEquatorial').value='';
    document.getElementById('cr-senhaEquatorial').value='';
    document.getElementById('cr-numeroUnidadeGeradora').value='';
    renderBeneficiariasRapido([]);
    window.SGCombo.criar({
      inputId:'cr-vendedorBusca', hiddenId:'cr-vendedor', dropdownId:'cr-vendedorDropdown',
      getOpcoes:function(){
        return Object.keys(vendedoresTodosMap).map(function(id){return vendedoresTodosMap[id];})
          .filter(function(v){return (v.Status||'').trim().toLowerCase()!=='inativo';})
          .sort(function(a,b){return (a.Nome||'').localeCompare(b.Nome||'','pt-BR');})
          .map(function(v){return {id:v.IdVendedor,label:v.Nome};});
      },
      valorInicial:window.SG_SESSION?{id:window.SG_SESSION.idVendedor,label:nomeFor(window.SG_SESSION.idVendedor)}:null
    });
    document.getElementById('clienteRapidoDetalhe').classList.add('active');
  }
  function fecharClienteRapido(){
    document.getElementById('clienteRapidoDetalhe').classList.remove('active');
  }
  /**
   * Mesma ideia do módulo Clientes: verifica ao digitar, não só ao salvar —
   * a caixinha só fica visível enquanto o problema realmente existir.
   */
  function verificarDuplicidadeClienteRapido(){
    var caixa=document.getElementById('cr-avisoDuplicado');
    var detalheEl=document.getElementById('cr-avisoDuplicadoDetalhe');
    var telefone=document.getElementById('cr-telefone').value.trim();
    var endereco=document.getElementById('cr-endereco').value.trim();
    var confirmado=document.getElementById('cr-confirmarDiferente').checked;

    function esconder(){
      caixa.classList.add('hidden');
      detalheEl.textContent=''; detalheEl.className=''; detalheEl.onclick=null;
    }

    if(!telefone||endereco||confirmado){ esconder(); return null; }

    var listaClientes=Object.keys(clientesMap).map(function(id){return clientesMap[id];});
    var duplicado=window.SGUtil.encontrarClienteMesmoTelefone(telefone,listaClientes,null);
    if(!duplicado){ esconder(); return null; }

    var nomeDuplicado=duplicado['Nome Razao Social']||duplicado.Nome||'(sem nome)';
    caixa.classList.remove('hidden');
    detalheEl.className='sg-msg-fix';
    detalheEl.innerHTML='Encontrado: "'+escapeHtml(nomeDuplicado)+'" — telefone '+escapeHtml(duplicado.Telefone||'—')+' (mesmos 8 últimos dígitos). <strong>Clique aqui pra abrir esse cliente.</strong>';
    detalheEl.onclick=function(){
      if(window.clientesApp&&window.clientesApp.abrirEdicao)window.clientesApp.abrirEdicao(duplicado.IdCliente);
    };
    return duplicado;
  }

  function salvarClienteRapido(){
    var nome=document.getElementById('cr-nome').value.trim();
    var tipoPessoa=document.getElementById('cr-tipoPessoa').value;
    var telefone=document.getElementById('cr-telefone').value.trim();
    var origem=document.getElementById('cr-origem').value.trim();
    var msgEl=document.getElementById('cr-msg');
    if(!nome){ msgEl.className='uform-msg error'; msgEl.textContent='Nome é obrigatório.'; return; }
    if(!tipoPessoa){ msgEl.className='uform-msg error'; msgEl.textContent='Tipo de pessoa é obrigatório.'; return; }
    if(!telefone){ msgEl.className='uform-msg error'; msgEl.textContent='Telefone é obrigatório.'; return; }
    if(!origem){ msgEl.className='uform-msg error'; msgEl.textContent='Origem é obrigatória.'; return; }

    var cpfCnpj=document.getElementById('cr-cpfCnpj').value.trim();
    var email=document.getElementById('cr-email').value.trim();
    var endereco=document.getElementById('cr-endereco').value.trim();
    var vendedorResponsavel=document.getElementById('cr-vendedor').value||(window.SG_SESSION?window.SG_SESSION.idVendedor:'');
    var cpfEquatorial=document.getElementById('cr-cpfEquatorial').value.trim();
    var dataNascimentoEquatorialVal=document.getElementById('cr-dataNascimentoEquatorial').value;
    var emailEquatorial=document.getElementById('cr-emailEquatorial').value.trim();
    var senhaEquatorial=document.getElementById('cr-senhaEquatorial').value;
    var nomeMae=document.getElementById('cr-nomeMae').value.trim();
    var rg=document.getElementById('cr-rg').value.trim();
    var dataExpedicaoRgVal=document.getElementById('cr-dataExpedicaoRg').value;
    var dataNascimentoVal=document.getElementById('cr-dataNascimento').value;
    var cep=document.getElementById('cr-cep').value.trim();
    var ocupacao=document.getElementById('cr-ocupacao').value.trim();
    var renda=document.getElementById('cr-renda').value.trim();
    var numeroUnidadeGeradora=document.getElementById('cr-numeroUnidadeGeradora').value.trim();
    var unidadesBeneficiarias=lerBeneficiariasRapido();

    // Telefone repetido + endereço em branco = provável duplicata. Só deixa
    // passar se a pessoa confirmar explicitamente que é um cliente diferente.
    var confirmado=document.getElementById('cr-confirmarDiferente').checked;
    if(!endereco&&!confirmado){
      var duplicado=verificarDuplicidadeClienteRapido();
      if(duplicado){
        msgEl.className='uform-msg error'; msgEl.textContent='Já existe um contato cadastrado para esse número';
        return;
      }
    }
    document.getElementById('cr-avisoDuplicado').classList.add('hidden');

    var idCliente=window.SGId.gerar();

    // adiciona na memória local e já seleciona no lead — sem esperar o servidor
    clientesMap[idCliente]={
      IdCliente:idCliente,Nome:nome,'Nome Razao Social':nome,Telefone:telefone,'Tipo Pessoa':tipoPessoa, Origem:origem,
      'CPF ou CNPJ':cpfCnpj,Email:email,Endereco:endereco,CPFEquatorial:cpfEquatorial,
      DataNascimentoEquatorial:dataNascimentoEquatorialVal?dataNascimentoEquatorialVal.split('-').reverse().join('/'):'',
      EmailEquatorial:emailEquatorial,SenhaEquatorial:senhaEquatorial,
      NomeMae:nomeMae,RG:rg,DataExpedicaoRG:dataExpedicaoRgVal,DataNascimento:dataNascimentoVal,
      CEP:cep,Ocupacao:ocupacao,Renda:renda,
      NumeroUnidadeGeradora:numeroUnidadeGeradora,UnidadesBeneficiarias:unidadesBeneficiarias
    };
    if(origensCarregadas)popularOrigemSelect();
    // Cliente criado aqui só existe no clientesMap PRÓPRIO do funil — Agendamentos/
    // Planos/Vendas/Custos da Venda/Dashboard já carregaram a lista deles antes
    // (cada tela busca uma vez só, sem escutar mudança de outra) e não iam
    // enxergar esse cliente novo até a página recarregar (bug real: cliente
    // criado aqui "sumia" na hora de agendar, só aparecia indo cadastrar nele
    // de novo pela tela de Clientes). Avisa todo mundo que já estiver aberto.
    document.dispatchEvent(new CustomEvent('sg:cliente-criado',{detail:clientesMap[idCliente]}));
    _epoca.marcar();
    document.getElementById('fd-cliente').value=idCliente;
    document.getElementById('fd-clienteBusca').value=nome;
    renderInfoClienteFunil();
    fecharClienteRapido();
    mostrarToastFunil('Cliente cadastrado.');

    apiCall('salvarCliente',{
      idCliente:idCliente,
      nome:nome, tipoPessoa:tipoPessoa, telefone:telefone, origem:origem,
      cpfCnpj:cpfCnpj, email:email, endereco:endereco, vendedorResponsavel:vendedorResponsavel,
      confirmarClienteDiferente:confirmado,
      cpfEquatorial:cpfEquatorial, dataNascimentoEquatorial:dataNascimentoEquatorialVal,
      emailEquatorial:emailEquatorial, senhaEquatorial:senhaEquatorial,
      nomeMae:nomeMae, rg:rg, dataExpedicaoRg:dataExpedicaoRgVal, dataNascimento:dataNascimentoVal,
      cep:cep, ocupacao:ocupacao, renda:renda,
      numeroUnidadeGeradora:numeroUnidadeGeradora, unidadesBeneficiarias:unidadesBeneficiarias
    }).then(function(resp){
      if(!resp||!resp.ok){
        delete clientesMap[idCliente];
        // se o lead ainda estiver com esse cliente selecionado, limpa (não dá pra manter apontando pra um cliente que não existe)
        if(document.getElementById('fd-cliente')&&document.getElementById('fd-cliente').value===idCliente){
          document.getElementById('fd-cliente').value='';
          document.getElementById('fd-clienteBusca').value='';
          renderInfoClienteFunil();
        }
        mostrarToastFunil((resp&&resp.erro)||'Não foi possível cadastrar o cliente — desfeito. Selecione ou cadastre de novo.',true);
        return;
      }
      if(resp.idCliente&&String(resp.idCliente)!==String(idCliente)){
        clientesMap[resp.idCliente]=clientesMap[idCliente];
        delete clientesMap[idCliente];
        if(document.getElementById('fd-cliente')&&document.getElementById('fd-cliente').value===idCliente){
          document.getElementById('fd-cliente').value=resp.idCliente;
          renderInfoClienteFunil();
        }
      }
    }).catch(function(err){
      delete clientesMap[idCliente];
      if(document.getElementById('fd-cliente')&&document.getElementById('fd-cliente').value===idCliente){
        document.getElementById('fd-cliente').value='';
        document.getElementById('fd-clienteBusca').value='';
        renderInfoClienteFunil();
      }
      mostrarToastFunil('Erro de conexão — cadastro do cliente desfeito: '+err.message,true);
    });
  }

  function atualizarVisibilidadeMotivoPerda(){
    var etapa=document.getElementById('fd-etapa').value;
    var idPipe=leadAtual?leadAtual.pipeline:null;
    document.getElementById('fd-motivoPerdaWrap').style.display=ehEtapaPerdido(etapa,idPipe)?'block':'none';
  }

  function pipelineDoPainel(){ return (leadAtual&&leadAtual.pipeline)||((pipelineCorrente()||{}).IdPipeline||''); }
  function atualizarVisibilidadeProximoContato(){
    var etapa=document.getElementById('fd-etapa').value, pipe=pipelineDoPainel();
    mostrarCampoProximoContato('fd',aceitaProximoContato(etapa,pipe));
    document.getElementById('fd-proximoReq').style.display=pedeProximoContato(etapa,pipe)?'':'none';
  }

  function fecharPainelLead(){
    document.getElementById('funilDetalhe').classList.remove('active');
    document.getElementById('adBackdrop').classList.remove('active');
    leadAtual=null;
    pararPresenca();
  }

  function salvarLead(){
    var idCliente=document.getElementById('fd-cliente').value;
    var idVendedor=document.getElementById('fd-vendedor').value;
    var idServico=document.getElementById('fd-servico').value;
    var etapa=document.getElementById('fd-etapa').value;
    var valor=document.getElementById('fd-valor').value;
    if(!idCliente){ mostrarToastFunil('Selecione um cliente.',true); return; }
    if(!idVendedor){ mostrarToastFunil('Selecione o vendedor responsável.',true); return; }
    if(!idServico){ mostrarToastFunil('Selecione o serviço.',true); return; }
    if(!etapa){ mostrarToastFunil('Selecione a etapa.',true); return; }
    if(!valor){ mostrarToastFunil('Informe o valor estimado.',true); return; }
    // Próximo contato: obrigatório ao criar ou mover para etapa do supervisor.
    // Editando sem mudar de etapa, só grava se a data mudou.
    var proximoMs=aceitaProximoContato(etapa,pipelineDoPainel())?lerCampoProximoContato('fd'):null;
    var exigeData=pedeProximoContato(etapa,pipelineDoPainel())&&(!leadAtual||leadAtual.etapa!==etapa);
    if(!exigeData&&leadAtual&&proximoMs===leadAtual.proximoContatoEm)proximoMs=null; // sem mudança
    if(exigeData||proximoMs!==null){
      var erroData=SR().erroDaData(proximoMs,Date.now());
      if(erroData){ mostrarToastFunil(erroData,true); return; }
    }

    var obs=document.getElementById('fd-obs').value;
    var motivoPerda=document.getElementById('fd-motivoPerda').value;
    var ehNovo=!leadAtual;
    var id=leadAtual?leadAtual.id:window.SGId.gerar();
    var agora=new Date();

    // Guarda o estado anterior pra poder desfazer se o servidor recusar.
    var registroAnterior=leadAtual?Object.assign({},leadAtual):null;
    var indiceExistente=funilRecords.findIndex(function(x){return String(x.id)===String(id);});

    var etapaMudouLocal=!leadAtual||leadAtual.etapa!==etapa;
    var etapasPassadasAntes=(leadAtual&&leadAtual.etapasPassadas)||[];
    var etapasPassadasNovo=etapasPassadasAntes.indexOf(etapa)===-1?etapasPassadasAntes.concat([etapa]):etapasPassadasAntes;
    var transicoesAntes=(leadAtual&&leadAtual.transicoes)||[];
    var transicoesNovo=etapaMudouLocal?transicoesAntes.concat([{Etapa:etapa,Em:agora.toISOString()}]):transicoesAntes;
    // Lead novo nasce no pipeline da aba aberta; editar preserva o do lead.
    var pipelineDoLead=(leadAtual&&leadAtual.pipeline)||((pipelineCorrente()||{}).IdPipeline||'');
    var perda=classificarPerda(Object.assign({},leadAtual||{},{pipeline:pipelineDoLead}),etapa,motivoPerda);
    var registroNovo={
      id:id, idCliente:idCliente, idVendedor:idVendedor, idServico:idServico,
      etapa:etapa, obs:obs, valor:parseFloat(valor)||0, motivoPerda:motivoPerda,
      tipoPerda:perda?perda.tipo:((leadAtual&&leadAtual.tipoPerda)||''),
      tipoPerdaOrigem:perda?perda.origem:((leadAtual&&leadAtual.tipoPerdaOrigem)||''),
      pipeline:pipelineDoLead,
      atividadeAdm:(leadAtual&&leadAtual.atividadeAdm)||'',
      idVendaOrigem:(leadAtual&&leadAtual.idVendaOrigem)||'',
      dt:leadAtual?leadAtual.dt:agora,
      dataProcesso:agora, dataProcessoKey:dateKey(agora),
      diasNaEtapa:(leadAtual&&leadAtual.etapa===etapa)?leadAtual.diasNaEtapa:0,
      slaColor:(leadAtual&&leadAtual.etapa===etapa)?leadAtual.slaColor:'green',
      temLog:true, etapasPassadas:etapasPassadasNovo, transicoes:transicoesNovo,
      proximoContatoEm:proximoMs!==null?proximoMs:((leadAtual&&leadAtual.proximoContatoEm)||null),
      supervisorAvisoId:(leadAtual&&leadAtual.supervisorAvisoId)||'',
      datasMarcadas:(leadAtual&&leadAtual.datasMarcadas)||[]
    };
    var avisoResolver=avisoParaResolver(leadAtual,proximoMs===null?undefined:proximoMs,etapa);
    if(indiceExistente===-1)funilRecords.push(registroNovo);
    else funilRecords[indiceExistente]=registroNovo;
    garantirDataVisivelNoFiltro(registroNovo.dataProcessoKey);
    _epoca.marcar();

    // Já atualiza a tela, fecha o painel e avisa — sem esperar o servidor.
    fecharPainelLead();
    render();
    mostrarToastFunil(ehNovo?'Lead criado.':'Lead atualizado.');

    function desfazer(motivo){
      if(ehNovo){ funilRecords=funilRecords.filter(function(x){return String(x.id)!==String(id);}); }
      else{ var idx=funilRecords.findIndex(function(x){return String(x.id)===String(id);}); if(idx!==-1&&registroAnterior)funilRecords[idx]=registroAnterior; }
      _epoca.marcar();
      render();
      mostrarToastFunil(motivo,true);
    }

    apiCall('salvarFunil',{
      idOportunidade: id,
      idCliente: idCliente, idVendedor: idVendedor,
      idServico: idServico,
      etapa: etapa,
      observacoes: obs,
      valorEstimado: valor,
      motivoPerda: motivoPerda,
      tipoPerda: perda?perda.tipo:undefined, tipoPerdaOrigem: perda?perda.origem:undefined,
      pipeline: pipelineDoLead,
      proximoContatoEm: proximoMs!==null?proximoMs:undefined,
      supervisorPerguntaEm: proximoMs!==null?null:undefined,
      resolverAviso: avisoResolver
    }).then(function(resp){
      if(!resp||!resp.ok){ desfazer((resp&&resp.erro)||'Não foi possível salvar — a alteração foi desfeita.'); return; }
      if(perda&&!perda.tipo)perguntarTipoPerdaAoJev(resp.idOportunidade||id,motivoPerda);
      // Se o servidor devolveu um ID diferente do que o navegador gerou (ex:
      // implantação antiga do Code.gs que ainda ignora o ID enviado), corrige
      // o ID local na hora — senão editar/excluir esse lead depois falharia
      // com "não encontrado", porque o ID da tela não bateria com o da planilha.
      if(resp.idOportunidade&&String(resp.idOportunidade)!==String(id)){
        var idx=funilRecords.findIndex(function(x){return String(x.id)===String(id);});
        if(idx!==-1)funilRecords[idx].id=resp.idOportunidade;
        if(leadAtual&&String(leadAtual.id)===String(id))leadAtual.id=resp.idOportunidade;
        render(); // redesenha AGORA — senão a linha na tela continua com o data-id antigo
      }
      // NÃO re-buscar do servidor aqui de propósito (bug real, existia até no
      // sistema antigo em Sheets/Apps Script): fetchData() aplica o CACHE
      // local primeiro (window.SGCache), que nesse momento ainda é o de ANTES
      // dessa edição — a tela "voltava" pra etapa antiga por causa do cache
      // stale, e só se corrigia de novo quando o fetch de verdade chegava.
      // Nesse piloto o Firestore não tem nenhum campo calculado no servidor
      // que o cliente não já tenha (diferente do antigo Code.gs) — o registro
      // otimista acima já é o estado final, não precisa confirmar de novo.
    }).catch(function(err){ desfazer('Erro de conexão — a alteração foi desfeita: '+err.message); });
  }

  function excluirLead(){
    if(!leadAtual)return;
    window.SGConfirm.perguntar({titulo:'Excluir lead',mensagem:'Excluir esse lead do funil? Essa ação não pode ser desfeita.',textoConfirmar:'Excluir',perigo:true}).then(function(ok){
      if(!ok)return;
      var id=leadAtual.id;
      var registroAnterior=Object.assign({},leadAtual);

      funilRecords=funilRecords.filter(function(x){return String(x.id)!==String(id);});
      _epoca.marcar();
      fecharPainelLead();
      if(window.SGViewPanel)window.SGViewPanel.fechar();
      render();
      mostrarToastFunil('Lead excluído.');

      apiCall('excluirFunil',{idOportunidade:id,solicitanteId:(window.SG_SESSION&&window.SG_SESSION.idVendedor)||''}).then(function(resp){
        if(!resp||!resp.ok){
          if(window.SGUtil.ehNaoEncontrado(resp&&resp.erro))return; // já não existia — exclusão continua válida
          funilRecords.push(registroAnterior); _epoca.marcar(); render();
          mostrarToastFunil((resp&&resp.erro)||'Não foi possível excluir — o lead foi restaurado.',true);
        }
      }).catch(function(err){
        funilRecords.push(registroAnterior); _epoca.marcar(); render();
        mostrarToastFunil('Erro de conexão — o lead foi restaurado: '+err.message,true);
      });
    });
  }

  function mostrarToastFunil(texto,erro){
    var el=document.getElementById('ag-toast')||(function(){
      var e=document.createElement('div');
      e.id='ag-toast';
      e.style.cssText='position:fixed;left:14px;right:14px;bottom:14px;max-width:420px;margin:0 auto;background:var(--sidebar-bg);color:#fff;padding:13px 16px;border-radius:11px;font-size:13px;z-index:200;box-shadow:0 10px 30px rgba(0,0,0,.3);transition:opacity .2s;';
      document.body.appendChild(e);
      return e;
    })();
    el.style.background=erro?'var(--debit)':'var(--sidebar-bg)';
    el.textContent=texto;
    el.style.opacity='1';
    clearTimeout(el._t);
    el._t=setTimeout(function(){ el.style.opacity='0'; },2800);
  }

  function render(){
    if(window.SGFunilIndicadores)window.SGFunilIndicadores.atualizar();
    if(!origensCarregadas&&document.getElementById('f-selOrigem').value!=='__all__'){
      document.getElementById('f-tableHint').textContent='Carregando origens dos clientes…';
      garantirClientesCarregados();
      return;
    }
    chartAnchorDay=null;
    var f=refreshKpisAndTable();renderChart(f.semData);
  }

  // Barra = conversas do dia, pela mesma regra do card "Conversas" (no máx. 1
  // por lead por dia; Novo Lead, Tentativa e Perdido não contam; WhatsApp e
  // Ligação contam). Pedido do Felipe em 2026-12-14: antes a barra contava
  // cada lead só no dia da ÚLTIMA movimentação, então quem conversou num dia
  // e se mexeu depois sumia daquela barra (print: barra 18, card 31). A lista
  // abaixo continua pela última movimentação (decisão dele, mesma data).
  // Em "Tudo" (nenhum período escolhido) o gráfico mostra só os últimos 30 dias, a
  // mesma conta do botão "30 dias"; cards e lista seguem com tudo (Felipe, 2026-12-15).
  function renderChart(records){
    var container=document.getElementById('f-chartBars');
    var from=document.getElementById('f-dateFrom').value,to=document.getElementById('f-dateTo').value;
    var prefixo='';
    if(!periodoEscolhido){
      var hoje=new Date(),ini=new Date(hoje.getFullYear(),hoje.getMonth(),hoje.getDate()-29);
      from=window.SGUtil.dateKey(ini);to=window.SGUtil.dateKey(hoje);prefixo='últimos 30 dias · ';
    }
    var pipe=pipelineCorrente();
    var etapasPerdido=(pipe&&pipe.Etapas||[]).filter(function(e){return e.Papel==='perdido';}).map(function(e){return e.Nome;});
    var lista=window.SGUtil.calcularConversasPropostas(records,from,to,[],etapasPerdido).conversaLista;
    if(!lista.length){container.innerHTML='<div class="chart-empty">Nenhuma conversa '+(prefixo?'nos últimos 30 dias':'no período')+'</div>';document.getElementById('f-chartSub').textContent='no máx. 1 por lead, por dia';return;}
    var byDay={},minK=null,maxK=null;
    lista.forEach(function(c){
      byDay[c.dia]=(byDay[c.dia]||0)+1;
      if(!minK||c.dia<minK)minK=c.dia;
      if(!maxK||c.dia>maxK)maxK=c.dia;
    });
    // Dias como AAAA-MM-DD em UTC: a chave já vem no dia de Belém, sem fuso da máquina.
    var days=[],cursor=new Date(minK+'T00:00:00Z'),end=new Date(maxK+'T00:00:00Z');
    while(cursor<=end){var k=cursor.toISOString().slice(0,10);days.push({k:k,label:k.slice(8,10)+'/'+k.slice(5,7),count:byDay[k]||0});cursor.setUTCDate(cursor.getUTCDate()+1);}
    var maxVal=Math.max.apply(null,days.map(function(d){return d.count;}))||1;
    var html='';
    days.forEach(function(day){
      var pct=Math.round((day.count/maxVal)*85);
      html+='<div class="chart-col" data-day="'+day.k+'" title="Clique para filtrar · Shift+clique para período"><div class="bar-fill" style="height:'+(pct||1)+'%;">'+(day.count>0?'<span class="bar-count">'+day.count+'</span>':'')+'</div><span class="bar-label">'+day.label+'</span></div>';
    });
    container.innerHTML=html;
    container.querySelectorAll('.chart-col').forEach(function(col){col.addEventListener('click',function(e){var k=col.getAttribute('data-day');if(!k)return;selectChartDay(k,e.shiftKey);});});
    highlightChartSelection();
    document.getElementById('f-chartSub').textContent=(prefixo||days.length+' dia(s) · ')+lista.length+' conversa(s) · no máx. 1 por lead, por dia';
  }

  var chartAnchorDay=null;
  function selectChartDay(dayKey,isShift){
    var fi=document.getElementById('f-dateFrom'),ti=document.getElementById('f-dateTo');
    if(isShift&&chartAnchorDay){var lo=dayKey<chartAnchorDay?dayKey:chartAnchorDay,hi=dayKey<chartAnchorDay?chartAnchorDay:dayKey;fi.value=lo;ti.value=hi;}
    else{chartAnchorDay=dayKey;fi.value=dayKey;ti.value=dayKey;}
    periodoEscolhido=true;
    document.querySelectorAll('#view-funil .qr-btn[data-frange]').forEach(function(b){b.classList.remove('active');});
    refreshKpisAndTable();highlightChartSelection();
  }

  function highlightChartSelection(){
    var from=document.getElementById('f-dateFrom').value,to=document.getElementById('f-dateTo').value;
    document.querySelectorAll('#f-chartBars .chart-col').forEach(function(col){var k=col.getAttribute('data-day');col.classList.toggle('selected',!!(k&&from&&to&&k>=from&&k<=to));});
  }

  function populateVendedorSelect(){
    var sel=document.getElementById('f-selVendedor'),cur=sel.value||'__all__',ids={};
    funilRecords.forEach(function(r){if(r.idVendedor)ids[r.idVendedor]=true;});
    var list=Object.keys(ids).sort(function(a,b){return nomeFor(a).localeCompare(nomeFor(b),'pt-BR');});
    sel.innerHTML='<option value="__all__">Todos os vendedores</option>';
    list.forEach(function(id){var opt=document.createElement('option');opt.value=id;opt.textContent=nomeFor(id);sel.appendChild(opt);});
    if(list.indexOf(cur)!==-1)sel.value=cur;
  }

  function popularOrigemSelect(){
    var sel=document.getElementById('f-selOrigem'),cur=sel.value||'__all__',valores=['Tráfego pago'];
    Object.keys(clientesMap).forEach(function(id){var origem=origemClienteFor(id);if(origem&&valores.indexOf(origem)===-1)valores.push(origem);});
    valores.sort(function(a,b){return a.localeCompare(b,'pt-BR');});
    sel.innerHTML='<option value="__all__">Todas as origens</option>';
    valores.forEach(function(origem){var opt=document.createElement('option');opt.value=origem;opt.textContent=origem;sel.appendChild(opt);});
    if(funilRecords.some(function(r){return !origemClienteFor(r.idCliente);})){
      var sem=document.createElement('option');sem.value=ORIGEM_VAZIA;sem.textContent='(sem origem)';sel.appendChild(sem);
    }
    sel.value=[].some.call(sel.options,function(o){return o.value===cur;})?cur:'__all__';
  }

  // ← usa dataProcessoKey pra definir o range padrão também
  function setDefaultRange(){
    periodoEscolhido=false;
    if(!funilRecords.length)return;
    // Período padrão cobre só os cards do pipeline ABERTO — senão, trocar
    // pra um pipeline novo (cards recentes) herdaria o período do Comercial
    // (que começa lá atrás) e o padrão ficaria sem sentido pra aquela aba.
    var idPipe=(pipelineCorrente()||{}).IdPipeline||'';
    var doPipeline=funilRecords.filter(function(r){return r.pipeline===idPipe;});
    var base=doPipeline.length?doPipeline:funilRecords;
    var dates=base.map(function(r){return r.dataProcessoKey;}).filter(Boolean).sort();
    if(!dates.length)return;
    document.getElementById('f-dateFrom').value=dates[0];document.getElementById('f-dateTo').value=dates[dates.length-1];
  }

  function aplicarDadosFunil(resp){
    var fVendedores=window.SGAuth?window.SGAuth.filterByOwner(resp.vendedores||[],'IdVendedor'):(resp.vendedores||[]);
    var fFunil=window.SGAuth?window.SGAuth.filterByOwner(resp.funil||[],'IdVendedor'):(resp.funil||[]);
    var fVendas=window.SGAuth?window.SGAuth.filterByOwner(resp.vendas||[],'IdVendedor'):(resp.vendas||[]);
    vendedoresMap={};fVendedores.forEach(function(v){if(v.IdVendedor)vendedoresMap[v.IdVendedor]=v;});
    // Sem filtro por dono — usado só pro dropdown "atribuir a" no painel de edição,
    // já que qualquer vendedor pode passar um lead pra outro colega.
    vendedoresTodosMap={};(resp.vendedores||[]).forEach(function(v){if(v.IdVendedor)vendedoresTodosMap[v.IdVendedor]=v;});
    // clientesMap NÃO é mais zerado aqui: `resp.clientes` normalmente vem
    // vazio (o Funil não assina mais essa coleção — ver fetchData). O mapa é
    // preenchido pelos nomes desnormalizados de cada lead (seedClientesDoDenorm,
    // abaixo) e enriquecido sob demanda (garantirClientesCarregados / painel de
    // contato). Se um dia `resp.clientes` vier cheio (carga completa já feita
    // na sessão), o merge abaixo aproveita.
    (resp.clientes||[]).forEach(function(c){if(c.IdCliente)clientesMap[c.IdCliente]=c;});
    servicosMapFunil={};(resp.servicos||[]).forEach(function(s){if(s.IdServico)servicosMapFunil[s.IdServico]=s;});

    // Pipelines ANTES de processFunil — processFunil usa o primeiro
    // pipeline como fallback pra card sem Pipeline gravado. DiasAmarelo/
    // DiasVermelho por etapa alimentam getSLAColor() (ver comentário lá) —
    // '' preserva "sem prazo configurado" (nunca virar 0 por acidente).
    funilPipelines=(resp.funilPipelines||[]).map(function(p){
      return {
        IdPipeline:p.IdPipeline||p.idPipeline||'',
        Nome:p.Nome||'',
        Ordem:parseInt(p.Ordem,10)||0,
        Protegido:!!p.Protegido,
        AutomacaoVenda:!!p.AutomacaoVenda,
        Etapas:(p.Etapas||[]).map(function(e,i){
          return {
            Nome:e.Nome||'',
            Ordem:(e.Ordem!==undefined?parseInt(e.Ordem,10):i)||0,
            Papel:e.Papel||'',
            DiasAmarelo:(e.DiasAmarelo===''||e.DiasAmarelo===undefined||e.DiasAmarelo===null)?'':parseInt(e.DiasAmarelo,10),
            DiasVermelho:(e.DiasVermelho===''||e.DiasVermelho===undefined||e.DiasVermelho===null)?'':parseInt(e.DiasVermelho,10)
          };
        })
      };
    }).filter(function(p){ return p.IdPipeline&&p.Nome; });
    if(!pipelinePorId(pipelineAtivo)){
      var primeiro=pipelinesOrdenados()[0];
      pipelineAtivo=primeiro?primeiro.IdPipeline:'';
    }

    funilRecords=processFunil(fFunil);
    seedClientesDoDenorm(funilRecords);
    if(origensCarregadas)popularOrigemSelect();
    // Rede de segurança: se muitos leads ainda não têm o nome desnormalizado
    // (o backfill _tools/backfill-nome-cliente.js ainda não rodou), carrega a
    // coleção `clientes` uma vez em vez de mostrar o id em vez do nome. Some
    // sozinho depois do backfill.
    var semNomeFunil=funilRecords.filter(function(r){return r.idCliente&&!clientesMap[r.idCliente];}).length;
    if(funilRecords.length&&semNomeFunil>funilRecords.length*0.2)garantirClientesCarregados();
    enriquecerComSLA(funilRecords); // calcula dataProcesso/dataProcessoKey/dias/slaColor
    vendasRecords=processVendasFunil(fVendas);

    // Cada snapshot (inclusive o que volta depois de mover um card) passava
    // aqui e zerava o período escolhido. O padrão só se recalcula sem escolha.
    populateVendedorSelect();renderAbasPipeline();renderStagePills();
    if(!periodoEscolhido)setDefaultRange();
    document.getElementById('f-emptyState').style.display='none';document.getElementById('f-mainContent').style.display='block';
    document.getElementById('f-appVersion').textContent='v'+APP_VERSION;
    render();
  }

  /**
   * Carregamento (2026-09-01, reescrito pra reduzir leituras do Firestore —
   * a cota diária estourou porque cada tela baixava a coleção inteira via
   * `apiCall('getXData')` E TAMBÉM abria um `onSnapshot` na mesma coleção
   * logo em seguida — lia `funil` duas vezes a cada abertura de tela, ver
   * segundo-cerebro/padroes/dados-e-seguranca.md). Agora usa só
   * `SGUtil.assinarColecao` pra cada coleção que essa tela precisa — o
   * cache local (`window.SGCache`) continua servindo pra pintura instantânea
   * no primeiro frame, antes do primeiro snapshot chegar.
   */
  var dadosBrutosFunil={vendedores:[],funil:[],vendas:[],clientes:[],servicos:[],funilPipelines:[]};
  function recombinarDadosFunil(){
    aplicarDadosFunil(dadosBrutosFunil);
    if(window.SGCache)window.SGCache.set('funil',dadosBrutosFunil);
  }

  /**
   * Janela de tempo do Funil (item 2, 2026-09-03). O Funil escuta só os leads
   * criados nos últimos JANELA_FUNIL_MESES meses — leads mais antigos que isso
   * ninguém abre no dia a dia, e escutar a coleção inteira é o que enche a
   * cota de leitura junto com `clientes` (item 1). Hoje isso ainda carrega
   * tudo (a base tem ~4 meses), mas segura o crescimento daqui pra frente.
   *
   * Só entra em vigor DEPOIS que _tools/backfill-criado-em.js roda e liga
   * config/migracao.criadoEmFunil — antes, `.where('CriadoEm','>=',...)`
   * esconderia todo lead sem o campo. E "Tudo"/Relatório do funil trazem a
   * coleção inteira sob demanda (garantirFunilCompleto), pro dado histórico
   * nunca sumir de vez.
   */
  var _usouJanelaFunil=false, _funilCompletoAtivo=false;
  function _desdeJanelaFunil(){ return window.SGUtil.desdeJanelaFunil(); }
  function garantirFunilCompleto(){
    if(_funilCompletoAtivo||!_usouJanelaFunil)return; // já é a coleção inteira
    _funilCompletoAtivo=true;
    window.SGUtil.assinarColecao('funil',function(lista){ dadosBrutosFunil.funil=lista; recombinarDadosFunil(); });
  }

  function fetchData(){
    var cache=window.SGCache&&window.SGCache.get('funil');
    if(cache&&cache.dados)aplicarDadosFunil(cache.dados); // pintura instantânea, antes do 1º snapshot
    window.SGFireReady.then(function(){
      apiCall('getConfigMigracao',{}).then(function(resp){
        _usouJanelaFunil=!!(resp&&resp.ok&&resp.migracao&&resp.migracao.criadoEmFunil);
        var opcoesFunil=_usouJanelaFunil?{
          chave:'janela',
          construirQuery:function(ref){ return ref.where('CriadoEm','>=',window.SGUtil.desdeJanelaFunil()); }
        }:undefined;
        window.SGUtil.assinarColecao('funil',function(lista){
          if(_funilCompletoAtivo)return; // o listener da coleção inteira assumiu
          dadosBrutosFunil.funil=lista; recombinarDadosFunil();
        },opcoesFunil);
      });
      window.SGUtil.assinarColecao('vendedores',function(lista){ dadosBrutosFunil.vendedores=lista; recombinarDadosFunil(); });
      // `clientes` NÃO é assinado no carregamento (2026-09-03): o nome do
      // cliente já vem desnormalizado em cada lead. A coleção só é carregada
      // sob demanda por garantirClientesCarregados() quando o seletor de
      // cliente é aberto. Ver segundo-cerebro/padroes/dados-e-seguranca.md.
      window.SGUtil.assinarColecao('servicos',function(lista){ dadosBrutosFunil.servicos=lista; recombinarDadosFunil(); });
      window.SGUtil.assinarColecao('vendas',function(lista){ dadosBrutosFunil.vendas=lista; recombinarDadosFunil(); });
      window.SGUtil.assinarColecao('funil_pipelines',function(lista){ dadosBrutosFunil.funilPipelines=lista; recombinarDadosFunil(); });
    });
  }

  // ══ Configuração de pipelines (2026-08-31) ══
  // Duas telas dentro do mesmo modal: a LISTA de pipelines e a EDIÇÃO de um.
  var pipelineEditandoId=null; // null enquanto está na lista; '' = criando novo

  function abrirModalPipelines(){
    pipelineEditandoId=null;
    document.getElementById('fPipelineModal').classList.remove('hidden');
    mostrarListaPipelines();
  }
  function fecharModalPipelines(){
    document.getElementById('fPipelineModal').classList.add('hidden');
    pipelineEditandoId=null;
  }
  function mostrarListaPipelines(){
    pipelineEditandoId=null;
    document.getElementById('fp-title').textContent='Pipelines do Funil';
    document.getElementById('fp-listaWrap').classList.remove('hidden');
    document.getElementById('fp-edicaoWrap').classList.add('hidden');
    document.getElementById('fp-salvarBtn').style.display='none';
    document.getElementById('fp-excluirBtn').style.display='none';
    document.getElementById('fp-cancelarBtn').textContent='Fechar';
    var wrap=document.getElementById('fp-lista');
    var lista=pipelinesOrdenados();
    wrap.innerHTML=lista.length?lista.map(function(p){
      var qtdCards=funilRecords.filter(function(r){return r.pipeline===p.IdPipeline;}).length;
      return '<div class="fp-item">'+
        '<div class="fp-item-info">'+
          '<div class="fp-item-nome">'+escapeHtml(p.Nome)+'</div>'+
          '<div class="fp-item-sub">'+(p.Etapas||[]).length+' etapa(s) · '+qtdCards+' card(s)</div>'+
        '</div>'+
        (p.AutomacaoVenda?'<span class="fp-item-tag">Automação</span>':'')+
        (p.Protegido?'<span class="fp-item-tag">Protegido</span>':'')+
        '<button type="button" class="reset-btn fp-editar" data-id="'+escapeHtml(p.IdPipeline)+'">Editar</button>'+
      '</div>';
    }).join(''):'<div style="text-align:center;color:var(--ink-faint);font-size:12.5px;padding:18px;">Nenhum pipeline ainda.</div>';
    wrap.querySelectorAll('.fp-editar').forEach(function(btn){
      btn.addEventListener('click',function(){ mostrarEdicaoPipeline(btn.getAttribute('data-id')); });
    });
  }
  function mostrarEdicaoPipeline(idPipeline){
    pipelineEditandoId=idPipeline||'';
    var p=idPipeline?pipelinePorId(idPipeline):null;
    document.getElementById('fp-title').textContent=p?('Editar: '+p.Nome):'Novo pipeline';
    document.getElementById('fp-listaWrap').classList.add('hidden');
    document.getElementById('fp-edicaoWrap').classList.remove('hidden');
    document.getElementById('fp-salvarBtn').style.display='';
    // Pipeline protegido pode ser editado, só não excluído.
    document.getElementById('fp-excluirBtn').style.display=(p&&!p.Protegido)?'':'none';
    document.getElementById('fp-cancelarBtn').textContent='Voltar';
    document.getElementById('fp-nome').value=p?p.Nome:'';
    document.getElementById('fp-automacaoVenda').checked=p?!!p.AutomacaoVenda:false;
    document.getElementById('fp-msg').textContent='';
    document.getElementById('fp-msg').className='uform-msg';
    renderEtapasPipeline(p?(p.Etapas||[]).slice().sort(function(a,b){return (a.Ordem||0)-(b.Ordem||0);}):[]);
  }
  var PAPEIS_ETAPA=[{v:'',t:'Nenhum'},{v:'proposta',t:'Proposta'},{v:'ganho',t:'Ganho'},{v:'perdido',t:'Perdido'}];
  // Linhas de prazo (SLA) de cada etapa — 2ª linha do grupo, abaixo do
  // nome/papel. Vazio = "sem prazo configurado", que é o comportamento de
  // hoje (bolinha sempre verde) — nunca um default tipo 0/3/7 inventado por
  // mim, porque cada etapa tem um ritmo esperado diferente e só o Felipe
  // sabe qual (ver getSLAColor()).
  function htmlPrazosEtapa(e){
    return '<div class="fp-etapa-prazos">'+
      '<label><span class="fp-etapa-prazo-dot" style="background:var(--warn);"></span>Fica amarelo depois de '+
        '<input type="number" class="fp-etapa-prazo-amarelo" min="0" step="1" placeholder="—" value="'+escapeHtml(e.DiasAmarelo===''||e.DiasAmarelo===undefined||e.DiasAmarelo===null?'':e.DiasAmarelo)+'">'+
        ' dia(s) parado</label>'+
      '<label><span class="fp-etapa-prazo-dot" style="background:var(--debit);"></span>Fica vermelho depois de '+
        '<input type="number" class="fp-etapa-prazo-vermelho" min="0" step="1" placeholder="—" value="'+escapeHtml(e.DiasVermelho===''||e.DiasVermelho===undefined||e.DiasVermelho===null?'':e.DiasVermelho)+'">'+
        ' dia(s) parado</label>'+
    '</div>';
  }
  function renderEtapasPipeline(etapas){
    var wrap=document.getElementById('fp-etapasList');
    wrap.innerHTML=(etapas||[]).map(function(e){
      var opts=PAPEIS_ETAPA.map(function(o){return '<option value="'+o.v+'"'+(o.v===(e.Papel||'')?' selected':'')+'>'+o.t+'</option>';}).join('');
      return '<div class="fp-etapa-grupo">'+
        '<div class="fp-etapa-row">'+
          '<input type="text" class="fp-etapa-nome" placeholder="Nome da etapa" value="'+escapeHtml(e.Nome||'')+'">'+
          '<select class="fp-etapa-papel">'+opts+'</select>'+
          '<button type="button" class="fp-etapa-subir" title="Subir">&#9650;</button>'+
          '<button type="button" class="fp-etapa-descer" title="Descer">&#9660;</button>'+
          '<button type="button" class="fp-etapa-remover" title="Remover">&#10005;</button>'+
        '</div>'+
        htmlPrazosEtapa(e)+
      '</div>';
    }).join('');
    wireEtapaGrupoBtns(wrap);
  }
  function wireEtapaGrupoBtns(wrap){
    wrap.querySelectorAll('.fp-etapa-remover').forEach(function(btn){
      btn.addEventListener('click',function(){ btn.closest('.fp-etapa-grupo').remove(); });
    });
    wrap.querySelectorAll('.fp-etapa-subir').forEach(function(btn){
      btn.addEventListener('click',function(){
        var grupo=btn.closest('.fp-etapa-grupo'),ant=grupo.previousElementSibling;
        if(ant)grupo.parentNode.insertBefore(grupo,ant);
      });
    });
    wrap.querySelectorAll('.fp-etapa-descer').forEach(function(btn){
      btn.addEventListener('click',function(){
        var grupo=btn.closest('.fp-etapa-grupo'),prox=grupo.nextElementSibling;
        if(prox)grupo.parentNode.insertBefore(prox,grupo);
      });
    });
  }
  function lerEtapasPipeline(){
    return Array.from(document.querySelectorAll('#fp-etapasList .fp-etapa-grupo')).map(function(grupo,i){
      var vAmarelo=grupo.querySelector('.fp-etapa-prazo-amarelo').value.trim();
      var vVermelho=grupo.querySelector('.fp-etapa-prazo-vermelho').value.trim();
      return {
        Nome:grupo.querySelector('.fp-etapa-nome').value.trim(),
        Papel:grupo.querySelector('.fp-etapa-papel').value||'',
        Ordem:i,
        DiasAmarelo:vAmarelo===''?'':(parseInt(vAmarelo,10)||0),
        DiasVermelho:vVermelho===''?'':(parseInt(vVermelho,10)||0)
      };
    }).filter(function(e){ return !!e.Nome; });
  }
  function adicionarEtapaPipeline(){
    var wrap=document.getElementById('fp-etapasList');
    var div=document.createElement('div');
    div.className='fp-etapa-grupo';
    var opts=PAPEIS_ETAPA.map(function(o){return '<option value="'+o.v+'">'+o.t+'</option>';}).join('');
    div.innerHTML='<div class="fp-etapa-row">'+
      '<input type="text" class="fp-etapa-nome" placeholder="Nome da etapa">'+
      '<select class="fp-etapa-papel">'+opts+'</select>'+
      '<button type="button" class="fp-etapa-subir" title="Subir">&#9650;</button>'+
      '<button type="button" class="fp-etapa-descer" title="Descer">&#9660;</button>'+
      '<button type="button" class="fp-etapa-remover" title="Remover">&#10005;</button>'+
    '</div>'+
    htmlPrazosEtapa({DiasAmarelo:'',DiasVermelho:''});
    wrap.appendChild(div);
    wireEtapaGrupoBtns(div); // escopado só ao grupo novo — não redespacha listener nas linhas já existentes
    div.querySelector('.fp-etapa-nome').focus();
  }
  function salvarPipelineAtual(){
    var msgEl=document.getElementById('fp-msg');
    var nome=document.getElementById('fp-nome').value.trim();
    var etapas=lerEtapasPipeline();
    if(!nome){ msgEl.className='uform-msg error'; msgEl.textContent='Dê um nome ao pipeline.'; return; }
    if(!etapas.length){ msgEl.className='uform-msg error'; msgEl.textContent='Um pipeline precisa de pelo menos uma etapa.'; return; }
    var ehNovo=!pipelineEditandoId;
    var existente=pipelineEditandoId?pipelinePorId(pipelineEditandoId):null;
    var id=pipelineEditandoId||window.SGId.gerar();
    var automacao=document.getElementById('fp-automacaoVenda').checked;
    var ordem=existente?existente.Ordem:(pipelinesOrdenados().length?Math.max.apply(null,funilPipelines.map(function(p){return p.Ordem||0;}))+1:0);
    var registro={IdPipeline:id,Nome:nome,Ordem:ordem,Protegido:existente?!!existente.Protegido:false,AutomacaoVenda:automacao,Etapas:etapas};

    // Otimista: aplica local e fecha, igual ao resto do app.
    var anteriorCopia=existente?JSON.parse(JSON.stringify(existente)):null;
    var idx=funilPipelines.findIndex(function(p){return String(p.IdPipeline)===String(id);});
    if(idx===-1)funilPipelines.push(registro); else funilPipelines[idx]=registro;
    // "Automação" é exclusiva: ligar aqui desliga nos outros (o servidor faz
    // o mesmo, isso é só pra tela não mostrar dois marcados até recarregar).
    if(automacao)funilPipelines.forEach(function(p){ if(String(p.IdPipeline)!==String(id))p.AutomacaoVenda=false; });
    if(ehNovo){ pipelineAtivo=id; window.SGLocal.guardar('sg_funil_pipeline',id); }
    _epoca.marcar();
    fecharModalPipelines();
    renderAbasPipeline();renderStagePills();render();
    mostrarToastFunil(ehNovo?'Pipeline criado.':'Pipeline atualizado.');

    apiCall('salvarFunilPipeline',{
      idPipeline:id,nome:nome,ordem:ordem,protegido:registro.Protegido,
      automacaoVenda:automacao,etapas:etapas
    }).then(function(resp){
      if(!resp||!resp.ok){
        if(ehNovo)funilPipelines=funilPipelines.filter(function(p){return String(p.IdPipeline)!==String(id);});
        else{ var i2=funilPipelines.findIndex(function(p){return String(p.IdPipeline)===String(id);}); if(i2!==-1&&anteriorCopia)funilPipelines[i2]=anteriorCopia; }
        _epoca.marcar();renderAbasPipeline();renderStagePills();render();
        mostrarToastFunil((resp&&resp.erro)||'Não foi possível salvar o pipeline — desfeito.',true);
      }
    }).catch(function(err){
      if(ehNovo)funilPipelines=funilPipelines.filter(function(p){return String(p.IdPipeline)!==String(id);});
      else{ var i3=funilPipelines.findIndex(function(p){return String(p.IdPipeline)===String(id);}); if(i3!==-1&&anteriorCopia)funilPipelines[i3]=anteriorCopia; }
      _epoca.marcar();renderAbasPipeline();renderStagePills();render();
      mostrarToastFunil('Erro de conexão — pipeline desfeito: '+err.message,true);
    });
  }
  function excluirPipelineAtual(){
    if(!pipelineEditandoId)return;
    var id=pipelineEditandoId;
    var p=pipelinePorId(id);
    if(!p)return;
    var qtd=funilRecords.filter(function(r){return r.pipeline===id;}).length;
    if(qtd>0){
      var msgEl=document.getElementById('fp-msg');
      msgEl.className='uform-msg error';
      msgEl.textContent='Esse pipeline ainda tem '+qtd+' card(s). Mova ou exclua os cards antes de excluir o pipeline.';
      return;
    }
    window.SGConfirm.perguntar({titulo:'Excluir pipeline',mensagem:'Excluir o pipeline "'+p.Nome+'"? Essa ação não pode ser desfeita.',textoConfirmar:'Excluir',perigo:true}).then(function(ok){
      if(!ok)return;
      var copia=JSON.parse(JSON.stringify(p));
      funilPipelines=funilPipelines.filter(function(x){return String(x.IdPipeline)!==String(id);});
      if(pipelineAtivo===id){
        var primeiro=pipelinesOrdenados()[0];
        pipelineAtivo=primeiro?primeiro.IdPipeline:'';
        window.SGLocal.guardar('sg_funil_pipeline',pipelineAtivo);
      }
      _epoca.marcar();
      fecharModalPipelines();
      renderAbasPipeline();renderStagePills();render();
      mostrarToastFunil('Pipeline excluído.');
      apiCall('excluirFunilPipeline',{idPipeline:id}).then(function(resp){
        if(!resp||!resp.ok){
          funilPipelines.push(copia);
          _epoca.marcar();renderAbasPipeline();renderStagePills();render();
          mostrarToastFunil((resp&&resp.erro)||'Não foi possível excluir — o pipeline foi restaurado.',true);
        }
      }).catch(function(err){
        funilPipelines.push(copia);
        _epoca.marcar();renderAbasPipeline();renderStagePills();render();
        mostrarToastFunil('Erro de conexão — o pipeline foi restaurado: '+err.message,true);
      });
    });
  }

  function init(){
    if(_initialized)return;
    if(!window.SG_SESSION)return;
    _initialized=true;
    // Espera o Firebase Auth terminar de restaurar a sessão (assíncrono,
    // IndexedDB) antes de abrir os listeners — mesmo cuidado que o resto do
    // app já toma via comAuthPronto/SGFireReady pra get/set, mas que
    // onSnapshot nunca teve: abrir o listener cedo demais (request.auth
    // ainda null) dá "permission-denied" e, diferente de get/set, o
    // listener NÃO se recupera sozinho depois — fica morto até recarregar.
    window.SGFireReady.then(function(){
      iniciarEscutaPresencaFunil();
    });
    // Best-effort: libera minha presença se eu fechar/recarregar a aba com o
    // painel de edição aberto — não é garantido (o navegador pode matar a
    // aba antes do delete terminar), mas o PRESENCA_EXPIRA_MS acima é a rede
    // de segurança real pra isso nunca ficar "preso" pros outros.
    window.addEventListener('pagehide',pararPresenca);
    document.getElementById('f-appVersion').textContent='v'+APP_VERSION;
    document.getElementById('f-dateFrom').addEventListener('change',function(){
      // Filtrou pra antes da janela carregada → precisa da coleção inteira.
      var v=this.value;
      if(v&&_usouJanelaFunil&&new Date(v+'T00:00:00')<_desdeJanelaFunil().toDate())garantirFunilCompleto();
      periodoEscolhido=true;
      render();
    });
    document.getElementById('f-dateTo').addEventListener('change',function(){periodoEscolhido=true;render();});
    document.getElementById('f-selVendedor').addEventListener('change',render);
    document.getElementById('f-selOrigem').addEventListener('focus',garantirClientesCarregados);
    document.getElementById('f-selOrigem').addEventListener('change',function(){
      if(this.value==='__all__'||origensCarregadas)render();else garantirClientesCarregados();
    });
    document.getElementById('f-buscaGeral').addEventListener('input',render);
    document.getElementById('f-resetFiltros').addEventListener('click',function(){
      document.getElementById('f-selVendedor').value='__all__';document.getElementById('f-selOrigem').value='__all__';document.getElementById('f-buscaGeral').value='';setDefaultRange();
      renderStagePills(); // redesenha já com "Todas" ativa (e religa os handlers)
      document.querySelectorAll('.qr-btn[data-frange]').forEach(function(b){b.classList.remove('active');});render();
    });
    document.querySelectorAll('#view-funil th.sortable').forEach(function(th){
      th.addEventListener('click',function(){
        var col=th.getAttribute('data-sort');
        if(sortState.col===col){sortState.dir=sortState.dir==='asc'?'desc':'asc';}
        else{sortState.col=col;sortState.dir=(['cliente','vendedor','etapa','obs','motivoPerda'].indexOf(col)!==-1)?'asc':'desc';}
        updateSortHeaders();render();
      });
    });
    updateSortHeaders();
    // As pills de etapa são montadas por renderStagePills() (dependem do
    // pipeline ativo) — os handlers de clique são ligados lá mesmo. O botão
    // de trocar pipeline (renderAbasPipeline) só remonta o menu — o toggle
    // abrir/fechar é ligado aqui, uma vez só (senão duplicaria a cada
    // redesenho e o clique passaria a abrir-e-fechar no mesmo toque).
    document.getElementById('f-pipelineSwitchBtn').addEventListener('click',function(e){
      e.stopPropagation();
      document.getElementById('f-pipelineSwitchMenu').classList.toggle('hidden');
    });
    document.addEventListener('click',function(e){
      var wrap=document.getElementById('f-pipelineSwitch');
      if(wrap&&!wrap.contains(e.target))document.getElementById('f-pipelineSwitchMenu').classList.add('hidden');
    });
    document.getElementById('f-pipelineConfigBtn').addEventListener('click',abrirModalPipelines);
    document.getElementById('fp-novoBtn').addEventListener('click',function(){ mostrarEdicaoPipeline(null); });
    document.getElementById('fp-addEtapaBtn').addEventListener('click',adicionarEtapaPipeline);
    document.getElementById('fp-salvarBtn').addEventListener('click',salvarPipelineAtual);
    document.getElementById('fp-excluirBtn').addEventListener('click',excluirPipelineAtual);
    // "Fechar" na lista fecha o modal; "Voltar" na edição só volta pra lista.
    document.getElementById('fp-cancelarBtn').addEventListener('click',function(){
      if(pipelineEditandoId===null)fecharModalPipelines(); else mostrarListaPipelines();
    });
    document.getElementById('fPipelineModal').addEventListener('click',function(e){ if(e.target.id==='fPipelineModal')fecharModalPipelines(); });
    document.querySelectorAll('.qr-btn[data-frange]').forEach(function(btn){
      btn.addEventListener('click',function(){
        document.querySelectorAll('.qr-btn[data-frange]').forEach(function(b){b.classList.remove('active');});btn.classList.add('active');
        var range=btn.getAttribute('data-frange'),now=new Date();
        function dk(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
        if(range==='all'){garantirFunilCompleto();setDefaultRange();}else if(range==='month'){document.getElementById('f-dateFrom').value=dk(new Date(now.getFullYear(),now.getMonth(),1));document.getElementById('f-dateTo').value=dk(new Date(now.getFullYear(),now.getMonth()+1,0));}else{var n=parseInt(range,10),from=new Date(now);from.setDate(from.getDate()-(n-1));document.getElementById('f-dateFrom').value=dk(from);document.getElementById('f-dateTo').value=dk(now);}
        if(range!=='all')periodoEscolhido=true;
        render();
      });
    });
    function aplicarVisao(){
      var listaAtiva=visaoAtual==='lista';
      document.getElementById('f-listaWrap').style.display=listaAtiva?'block':'none';
      document.getElementById('f-kanbanWrap').style.display=listaAtiva?'none':'flex';
      document.getElementById('f-viewLista').classList.toggle('active',listaAtiva);
      document.getElementById('f-viewKanban').classList.toggle('active',!listaAtiva);
    }
    aplicarVisao();
    document.getElementById('f-viewLista').addEventListener('click',function(){ visaoAtual='lista'; window.SGLocal.guardar('sg_funil_visao','lista'); aplicarVisao(); });
    document.getElementById('f-viewKanban').addEventListener('click',function(){ visaoAtual='kanban'; window.SGLocal.guardar('sg_funil_visao','kanban'); aplicarVisao(); });

    document.getElementById('f-novoLeadBtn').addEventListener('click',function(){ abrirPainelLead(null); });
    document.getElementById('f-relatorioBtn').addEventListener('click',abrirRelatorioFunil);
    document.getElementById('f-relatorioFecharBtn').addEventListener('click',fecharRelatorioFunil);
    document.getElementById('funilRelatorioModal').addEventListener('click',function(e){ if(e.target.id==='funilRelatorioModal')fecharRelatorioFunil(); });
    document.getElementById('fd-fecharBtn').addEventListener('click',fecharPainelLead);
    document.getElementById('fd-salvarBtn').addEventListener('click',salvarLead);
    document.getElementById('fd-excluirBtn').addEventListener('click',excluirLead);
    document.getElementById('cr-fecharBtn').addEventListener('click',fecharClienteRapido);
    document.getElementById('cr-salvarBtn').addEventListener('click',salvarClienteRapido);
    // Máscara sempre ligada ANTES dos listeners abaixo — assim, quando "Sim"
    // copia o valor pro campo Equatorial, já copia formatado.
    window.SGUtil.aplicarMascara(document.getElementById('cr-telefone'),window.SGUtil.formatarTelefone);
    window.SGUtil.aplicarMascara(document.getElementById('cr-cpfCnpj'),window.SGUtil.formatarCpfCnpj);
    window.SGUtil.aplicarMascara(document.getElementById('cr-cpfEquatorial'),window.SGUtil.formatarCpfCnpj);
    window.SGUtil.aplicarMascara(document.getElementById('cr-cep'),window.SGUtil.formatarCep);
    document.getElementById('cr-addBeneficiariaBtn').addEventListener('click',adicionarBeneficiariaRapido);
    document.getElementById('cr-titularSim').addEventListener('change',function(){
      document.getElementById('cr-cpfEquatorial').value=document.getElementById('cr-cpfCnpj').value;
      document.getElementById('cr-cpfEquatorial').readOnly=true;
    });
    document.getElementById('cr-titularNao').addEventListener('change',function(){
      document.getElementById('cr-cpfEquatorial').readOnly=false;
    });
    document.getElementById('cr-cpfCnpj').addEventListener('input',function(){
      if(document.getElementById('cr-titularSim').checked)document.getElementById('cr-cpfEquatorial').value=this.value;
    });
    document.getElementById('cr-telefone').addEventListener('input',verificarDuplicidadeClienteRapido);
    document.getElementById('cr-endereco').addEventListener('input',verificarDuplicidadeClienteRapido);
    document.getElementById('cr-confirmarDiferente').addEventListener('change',verificarDuplicidadeClienteRapido);
    document.getElementById('adBackdrop').addEventListener('click',function(){
      // se o cadastro rápido de cliente estiver aberto por cima, fecha só ele
      // (o lead continua aberto por baixo); senão, fecha o painel do lead.
      if(document.getElementById('clienteRapidoDetalhe').classList.contains('active')){ fecharClienteRapido(); return; }
      fecharPainelLead();
    });

    fetchData();
  }

  /**
   * Chamado por outros módulos (hoje só Clientes) quando um cliente é salvo
   * em outro lugar, pra manter o cache local em dia sem precisar recarregar
   * a tela inteira.
   */
  function atualizarClienteCache(clienteObj){
    if(!clienteObj||!clienteObj.IdCliente)return;
    clientesMap[clienteObj.IdCliente]=clienteObj;
    if(origensCarregadas)popularOrigemSelect();
    // se o painel de contato/endereço do lead tiver esse cliente aberto na hora, atualiza na tela também
    var fdCliente=document.getElementById('fd-cliente');
    if(fdCliente&&fdCliente.value===clienteObj.IdCliente&&typeof renderInfoClienteFunil==='function')renderInfoClienteFunil();
    // redesenha a lista/kanban na hora — sem isso, o nome só aparecia certo
    // depois de recarregar a tela inteira, mesmo já tendo o dado certo em memória.
    if(_initialized)render();
  }

  // Abre um lead pela notificação (2026-10-08). O lead do site pode estar
  // sendo promovido naquele segundo, então espera ele chegar na lista por até
  // 20 s antes de desistir.
  function abrirLead(idOportunidade){
    init();
    var fim=Date.now()+20000;
    (function tentar(){
      var achou=funilRecords.some(function(x){return String(x.id)===String(idOportunidade);});
      if(achou){ abrirVisualizacaoLead(idOportunidade); return; }
      if(Date.now()<fim){ setTimeout(tentar,400); return; }
      if(window.SGToast)window.SGToast.mostrar('Esse lead ainda não apareceu no Funil. Confira em alguns segundos.',true);
    })();
  }

  // ── Aba Indicadores (js/funil-indicadores.js, 30/12/2026) ──
  // Os dados já carregados aqui, no formato de js/funil-indicadores-regras.js.
  function dadosDosIndicadores(){
    return {
      leads:funilRecords.map(function(r){
        return {id:String(r.id),idCliente:r.idCliente,idVendedor:r.idVendedor,nome:nomeDoCliente(r.idCliente,r.nomeCliente),etapa:r.etapa,pipeline:r.pipeline,
          transicoes:r.transicoes,atividades:r.atividades,criadoMs:r.dt?r.dt.getTime():null,proximoContatoEm:r.proximoContatoEm,avisoId:r.supervisorAvisoId,datasMarcadas:r.datasMarcadas||[]};
      }),
      pipelines:funilPipelines,
      vendedores:Object.keys(vendedoresMap).map(function(id){return vendedoresMap[id];}),
      vendas:vendasRecords.filter(function(v){return !vendaEhDeCEO(v);}).map(function(v){
        return {idVenda:v.idVenda,idCliente:v.idCliente,idVendedor:v.idVendedor,nome:nomeDoCliente(v.idCliente,v.nome),dia:v.dateKey,os:v.os};
      })
    };
  }
  function nomeDoCliente(id,reserva){ var c=clientesMap[id]||{}; return c['Nome Razao Social']||c.Nome||reserva||nomeClienteFor(id); }
  // Marca só a próxima data, sem mexer na etapa. Otimista, com desfazer.
  function marcarDataDoLead(idLead){
    function buscar(){ return funilRecords.filter(function(x){return String(x.id)===String(idLead);})[0]; }
    var r=buscar();
    if(!r||!window.SGSupervisor)return;
    window.SGSupervisor.pedirProximoContato({titulo:'Próximo contato',mensagem:'Qual a próxima data para falar com '+nomeClienteFor(r.idCliente)+'?',valorInicial:r.proximoContatoEm}).then(function(ms){
      var lead=buscar();
      if(ms===null||!lead)return;
      var antes=lead.proximoContatoEm, marca={Em:Date.now(),Para:ms};
      lead.proximoContatoEm=ms; lead.datasMarcadas=(lead.datasMarcadas||[]).concat([marca]);
      _epoca.marcar();
      render();
      mostrarToastFunil('Próximo contato em '+SR().textoDataHora(ms)+'.');
      function desfazer(motivo){
        var x=buscar();
        if(x){ x.proximoContatoEm=antes; x.datasMarcadas=(x.datasMarcadas||[]).filter(function(d){return d!==marca;}); }
        _epoca.marcar();
        render();
        mostrarToastFunil(motivo,true);
      }
      apiCall('atualizarProximoContatoFunil',{idOportunidade:idLead,proximoContatoEm:ms,supervisorPerguntaEm:null,resolverAviso:avisoParaResolver(lead,ms,lead.etapa)}).then(function(resp){
        if(!resp||!resp.ok)desfazer((resp&&resp.erro)||'Não foi possível salvar o próximo contato.');
      }).catch(function(err){ desfazer('Erro de conexão, próximo contato não salvo: '+err.message); });
    });
  }

  window.funilApp={init:init,atualizarClienteCache:atualizarClienteCache,abrirLead:abrirLead};
  Object.assign(window.funilApp,{dadosDosIndicadores:dadosDosIndicadores,nomeVendedor:nomeFor,marcarData:marcarDataDoLead,
    podeFazerContato:function(id){ var r=funilRecords.filter(function(x){return String(x.id)===String(id);})[0]; return !!r&&podeFazerContato(r); },
    fazerContato:abrirModalContato});

})();


