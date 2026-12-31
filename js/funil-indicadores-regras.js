/**
 * funil-indicadores-regras.js: contagem da aba Indicadores do Funil (30/12/2026).
 *
 * Para um dia, devolve uma lista de itens { k, feito, idLead, idCliente,
 * idVendedor, nome, etapa, hora }. Os números, a tabela por vendedor e a lista
 * da tela são filtros sobre os mesmos itens, então nunca divergem entre si.
 *
 *   k      feito                                    falta (só vale para hoje)
 *   tent   Tentativa de Contato no dia              para falar hoje e sem contato hoje
 *   conv   conversa no dia (funil-contagem.js)      tentou hoje e não conversou hoje
 *   data   próxima data marcada no dia              falou e ficou sem próxima data
 *   prop   proposta no dia (funil-contagem.js)      parado em Gerar Proposta
 *   ag     OS criada no dia                         vendido há até 30 dias e sem OS
 *   venda  venda com DataVenda no dia               em Negociação, sem venda
 *
 * O banco só guarda a situação de agora, por isso dia passado não tem "falta".
 * "Para falar hoje" e "sem próxima data" usam as regras da lista das 9h
 * (supervisor-regras.js). Nada aqui toca em DOM, rede ou Firestore.
 */
(function (root) {
  'use strict';

  var noNode = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  var S = noNode ? require('./supervisor-regras.js') : root.SupervisorRegras;
  var Contagem = noNode ? require('./funil-contagem.js') : root.SGFunilContagem;

  var CHAVES = ['tent', 'conv', 'data', 'prop', 'ag', 'venda'];
  var DIAS_VENDA_SEM_OS = 30;
  var ETAPA_GERAR_PROPOSTA = 'gerar proposta';
  var PAPEIS_GESTAO = ['admin', 'administrador', 'ceo', 'gestor', 'gerente'];

  function somaDias(dia, n) { return S.chaveDia(S.dataTextoMs(dia) + n * 24 * 60 * 60 * 1000); }
  function ms(v) { var t = typeof v === 'number' ? v : Date.parse(v); return isNaN(t) ? null : t; }
  function noDia(v, dia) { var t = ms(v); return t !== null && S.chaveDia(t) === dia; }
  // Hora (ms) do primeiro registro do dia que passa no filtro, ou null.
  function primeiroNoDia(lista, dia, passa) {
    var melhor = null;
    (lista || []).forEach(function (x) {
      if (!x || !noDia(x.Em, dia) || !passa(x)) return;
      var t = ms(x.Em);
      if (melhor === null || t < melhor) melhor = t;
    });
    return melhor;
  }
  function ehTentativa(a) { return a.Tipo === S.TIPO_TENTATIVA; }
  function ehConversa(a) { return S.TIPOS_CONVERSA.indexOf(a.Tipo) !== -1; }
  function hora(t) { return t === null ? '' : S.camposDoMs(t).hora; }

  // Dia (e hora, quando há) de criação da OS: ISO nas novas, dd/mm/aaaa em algumas antigas.
  function criacaoDaOs(a) {
    var t = String(a.DataCriacao || '');
    if (/T\d{2}:/.test(t)) { var m = ms(t); return m === null ? { dia: '', ms: null } : { dia: S.chaveDia(m), ms: m }; }
    var d = S.dataTextoMs(t);
    return { dia: d === null ? '' : S.chaveDia(d), ms: null };
  }
  function osValida(a) { return S.normalizar(a['Status Agendamento']) !== 'cancelado'; }

  /**
   * d = { leads, pipelines, vendedores, vendas, agendamentos, dono, dia, agoraMs }
   *   leads  no formato de supervisor-regras.js, mais idCliente e datasMarcadas
   *   vendas { idVenda, idCliente, idVendedor, nome, dia, os } já sem sócios, CEO e R$ 0
   *   agendamentos  documentos crus, ou null enquanto não chegaram
   *   dono(os)      IdVendedor do cliente da OS ('' sem vendedor, null para esconder)
   */
  function calcular(d) {
    var hoje = S.chaveDia(d.agoraMs), dia = d.dia || hoje, ehHoje = dia === hoje;
    var itens = [], idPipe = S.pipelineDoSupervisor(d.pipelines);
    // Só o Comercial: card de outro pipeline é etapa administrativa, não venda.
    var leads = (d.leads || []).filter(function (l) { return S.idPipelineDoLead(l.pipeline, d.pipelines) === idPipe; });
    var etapas = ((d.pipelines || []).filter(function (p) { return String(p.IdPipeline) === idPipe; })[0] || {}).Etapas || [];
    function comPapel(papeis) { return etapas.filter(function (e) { return papeis.indexOf(e.Papel) !== -1; }).map(function (e) { return e.Nome; }); }
    var deProposta = comPapel(['proposta', 'ganho']), dePerda = comPapel(['perdido']);

    var porId = {}, porCliente = {};
    leads.forEach(function (l) {
      porId[l.id] = l;
      var atual = porCliente[l.idCliente];
      if (l.idCliente && (!atual || (l.criadoMs || 0) > (atual.criadoMs || 0))) porCliente[l.idCliente] = l;
    });
    function doLead(k, feito, l, t) {
      itens.push({ k: k, feito: feito, idLead: String(l.id), idCliente: l.idCliente, idVendedor: String(l.idVendedor || ''), nome: l.nome || '', etapa: l.etapa, hora: hora(t) });
    }
    function doCliente(k, feito, idCliente, idVendedor, nome, t) {
      var l = porCliente[idCliente];
      itens.push({ k: k, feito: feito, idLead: l ? String(l.id) : '', idCliente: idCliente, idVendedor: String(idVendedor || ''), nome: nome || '', etapa: l ? l.etapa : '', hora: hora(t) });
    }

    // ── Feito no dia ──
    leads.forEach(function (l) {
      var t = primeiroNoDia(l.atividades, dia, ehTentativa);
      if (t !== null) doLead('tent', true, l, t);
      t = primeiroNoDia(l.datasMarcadas, dia, function () { return true; });
      if (t !== null) doLead('data', true, l, t);
    });
    var c = Contagem.calcularConversasPropostas(leads, dia, dia, deProposta, dePerda);
    var semConversa = ['Novo Lead', S.TIPO_TENTATIVA, 'Perdido'].concat(dePerda);
    function doVendedor(t) { return t.Origem !== S.ORIGEM_SISTEMA; }
    c.conversaLista.forEach(function (x) {
      var l = porId[x.leadId];
      var a = primeiroNoDia(l.atividades, dia, ehConversa);
      var t = primeiroNoDia(l.transicoes, dia, function (y) { return doVendedor(y) && semConversa.indexOf(String(y.Etapa || '').trim()) === -1; });
      doLead('conv', true, l, a === null ? t : t === null ? a : Math.min(a, t));
    });
    c.propostaLista.forEach(function (x) {
      var l = porId[x.leadId];
      doLead('prop', true, l, primeiroNoDia(l.transicoes, dia, function (y) { return doVendedor(y) && deProposta.indexOf(String(y.Etapa || '').trim()) !== -1; }));
    });
    (d.vendas || []).forEach(function (v) { if (v.dia === dia) doCliente('venda', true, v.idCliente, v.idVendedor, v.nome, null); });
    var agendamentos = (d.agendamentos || []).filter(osValida);
    agendamentos.forEach(function (a) {
      var criada = criacaoDaOs(a);
      if (criada.dia !== dia) return;
      var dono = d.dono ? d.dono(a) : '';
      if (dono !== null) doCliente('ag', true, a.IdCliente, dono, a.NomeCliente, criada.ms);
    });
    itens.sort(function (a, b) { return a.hora < b.hora ? -1 : a.hora > b.hora ? 1 : 0; });
    if (!ehHoje) return itens;

    // ── Falta, com a situação de agora ──
    var ativos = [], gestao = [];
    (d.vendedores || []).forEach(function (v) {
      if (String(v.Status || '').trim() !== 'Ativo') return;
      if (String(v.Tipo || '').trim() === 'Vendedor') ativos.push(String(v.IdVendedor));
      else if (PAPEIS_GESTAO.indexOf(S.normalizar(v.Tipo)) !== -1) gestao.push(String(v.IdVendedor));
    });
    function cobrado(l) { return ativos.concat(gestao).indexOf(String(l.idVendedor || '')) !== -1; }
    function contatoHoje(l) { return primeiroNoDia(l.atividades, hoje, function (a) { return ehTentativa(a) || ehConversa(a); }) !== null; }

    // Combinados de hoje primeiro, na ordem da hora; depois a mesma fila da lista das 9h.
    leads.filter(function (l) { return typeof l.proximoContatoEm === 'number' && noDia(l.proximoContatoEm, hoje) && cobrado(l) && !contatoHoje(l) && S.etapaAvisaData(l.etapa, l.pipeline, d.pipelines); })
      .sort(function (a, b) { return a.proximoContatoEm - b.proximoContatoEm; })
      .forEach(function (l) { doLead('tent', false, l, null); });
    var fila = S.montarFila(leads, d.pipelines, ativos, d.agoraMs, 0, gestao), semData = {};
    Object.keys(fila).forEach(function (v) {
      fila[v].forEach(function (id) {
        var l = porId[id];
        if (S.pendenciaDoLead(l, d.pipelines, d.agoraMs) === 'semData') semData[id] = true;
        else if (!contatoHoje(l)) doLead('tent', false, l, null);
      });
    });
    // Falou hoje e não tem data para a frente: já conta, sem esperar a pergunta das 17h30.
    leads.forEach(function (l) {
      if (cobrado(l) && contatoHoje(l) && !(l.proximoContatoEm > d.agoraMs) && S.etapaAvisaData(l.etapa, l.pipeline, d.pipelines)) semData[l.id] = true;
    });
    leads.forEach(function (l) { if (semData[l.id]) doLead('data', false, l, null); });

    var conversou = {};
    c.conversaLista.forEach(function (x) { conversou[x.leadId] = true; });
    var vendasDoCliente = {};
    (d.vendas || []).forEach(function (v) { if (v.dia > (vendasDoCliente[v.idCliente] || '')) vendasDoCliente[v.idCliente] = v.dia; });
    leads.forEach(function (l) {
      if (!conversou[l.id] && primeiroNoDia(l.atividades, hoje, ehTentativa) !== null) doLead('conv', false, l, null);
      if (S.normalizar(l.etapa) === ETAPA_GERAR_PROPOSTA) { doLead('prop', false, l, null); return; }
      var cfg = S.etapaConfig(idPipe, l.etapa, d.pipelines);
      if (!cfg || cfg.Papel !== 'proposta' || !S.etapaNoSupervisor(l.etapa, idPipe, d.pipelines)) return;
      var desde = S.dataProcessoMs(l), vendeu = vendasDoCliente[l.idCliente] || '';
      if (!vendeu || (typeof desde === 'number' && vendeu < S.chaveDia(desde))) doLead('venda', false, l, null);
    });

    // Venda recente sem OS ligada nem OS do cliente a partir de 30 dias antes dela
    // (há venda lançada depois do serviço). Um item por cliente.
    if (d.agendamentos) {
      var corte = somaDias(hoje, -DIAS_VENDA_SEM_OS), vistos = {};
      (d.vendas || []).forEach(function (v) {
        if (v.dia < corte || v.dia > hoje || vistos[v.idCliente] || (v.os && v.os.length)) return;
        var desde = somaDias(v.dia, -DIAS_VENDA_SEM_OS);
        var tem = agendamentos.some(function (a) {
          if (!v.idCliente || a.IdCliente !== v.idCliente) return false;
          var inicio = S.dataTextoMs(a['Data Inicio']);
          return (inicio !== null && S.chaveDia(inicio) >= desde) || criacaoDaOs(a).dia >= desde;
        });
        if (tem) return;
        vistos[v.idCliente] = true;
        doCliente('ag', false, v.idCliente, v.idVendedor, v.nome, null);
      });
    }
    return itens;
  }

  var api = { CHAVES: CHAVES, DIAS_VENDA_SEM_OS: DIAS_VENDA_SEM_OS, calcular: calcular, somaDias: somaDias };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SGFunilIndicadoresRegras = api;
})(typeof window !== 'undefined' ? window : this);
