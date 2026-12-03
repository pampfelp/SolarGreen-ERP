/**
 * relatorio-diario-regras.js: regras puras do relatório diário por e-mail.
 *
 * Serviço Agendado, conversas por vendedor, Black sem venda, vendas e
 * propostas de ontem. Nada aqui toca em DOM, rede ou Firestore: entra dado,
 * sai resultado. O Apps Script leva uma cópia literal deste arquivo no
 * legado/CODE GS.txt; por isso as duas dependências (funil-contagem.js e
 * cobranca-regra.js) vêm por require no Node e pelo root fora dele.
 *
 * Dia sempre de Belém (UTC-3, sem horário de verão), calculado pelo número,
 * nunca pelo fuso da máquina. Datas em texto viram dia só por manipulação do
 * texto, nunca por Date.
 */
(function (root) {
  'use strict';

  var noNode = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  var Funil = noNode ? require('./funil-contagem.js') : root.SGFunilContagem;
  var Cobranca = noNode ? require('./cobranca-regra.js') : root.SGCobrancaRegra;

  var FUSO_BELEM_MS = -3 * 60 * 60 * 1000;
  var DIA_MS = 24 * 60 * 60 * 1000;
  var CLIENTE_SOCIOS = 'da6dbd89';
  var ETAPA_AGENDADO = 'Serviço Agendado';
  var TIPOS_LEMBRETE = ['supervisor_contato', 'supervisor_lembrete'];
  var MODELOS_BLACK = ['black_plantao_solar_2026_11', 'black_plantao_solar_img_2026_11'];

  var normalizar = Cobranca.normalizar;

  // 'dd/mm/aaaa', 'aaaa-mm-dd' ou 'aaaa-mm-ddThh...' -> 'AAAA-MM-DD'; outro texto -> ''.
  function diaDeTexto(s) {
    var t = String(s == null ? '' : s).trim();
    var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
    if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
    return m ? t.slice(0, 10) : '';
  }

  // Campo de tempo (ms) que pode faltar no doc: só vale número finito e positivo.
  function tempoOk(n) { return typeof n === 'number' && isFinite(n) && n > 0; }

  function somaDias(dia, n) {
    var p = dia.split('-');
    return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]) + n * DIA_MS).toISOString().slice(0, 10);
  }

  // Semana de segunda a domingo (Belém) que contém hoje; domingo ainda é a semana que termina nele.
  function periodos(agoraMs) {
    var hoje = Funil.diaBelem(agoraMs);
    var p = hoje.split('-');
    var dow = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay(); // 0 = domingo
    var de = somaDias(hoje, -((dow + 6) % 7));
    return {
      ontem: somaDias(hoje, -1),
      semana: { de: de, ate: somaDias(de, 6) },
      semanaAnterior: { de: somaDias(de, -7), ate: somaDias(de, -1) }
    };
  }

  function porOrdem(pipelines) {
    return (pipelines || []).slice().sort(function (a, b) { return (a.Ordem || 0) - (b.Ordem || 0); });
  }

  // ── Item 1: Serviço Agendado ────────────────────────────────────────────
  function servicoAgendado(d) {
    var pipelines = d.pipelines || [];
    var idsComercial = pipelines.filter(function (p) { return normalizar(p.Nome) === 'comercial'; })
      .map(function (p) { return String(p.IdPipeline); });
    var primeiro = String((porOrdem(pipelines)[0] || {}).IdPipeline || '');

    var linhas = {};
    Cobranca.classificar({ agendamentos: d.agendamentos || [], vendas: d.vendas || [], clientes: d.clientes || [], hoje: d.hoje })
      .forEach(function (l) { linhas[l.idAgendamento] = l; });

    var res = { total: 0, emAgenda: 0, semOs: [],
      concluidas: { quitada: [], semPagamento: [], aConferir: [], semValor: [] } };
    var grupoDaSituacao = { quitada: 'quitada', em_aberto: 'semPagamento', a_conferir: 'aConferir',
      diferenca: 'aConferir', sem_valor: 'semValor', sem_cobranca: 'semValor' };

    (d.leads || []).forEach(function (lead) {
      if (lead.etapa !== ETAPA_AGENDADO) return;
      if (idsComercial.indexOf(String(lead.pipeline || primeiro)) === -1) return;
      res.total++;

      // Última entrada na etapa; sem transição, a criação do lead; sem nenhuma, todas as OS valem.
      var maior = '';
      (lead.transicoes || []).forEach(function (t) {
        if (t.Etapa === ETAPA_AGENDADO && t.Em && (!maior || new Date(t.Em).getTime() > new Date(maior).getTime())) maior = t.Em;
      });
      var desde = maior ? Funil.diaBelem(new Date(maior).getTime()) : diaDeTexto(lead.dataCriacao);

      var validas = (d.agendamentos || []).filter(function (a) {
        return a.IdCliente === lead.idCliente && normalizar(a['Status Agendamento']) !== 'cancelado'
          && (!desde || diaDeTexto(a['Data Inicio']) >= desde);
      });
      var item = { idLead: lead.id, idCliente: lead.idCliente, nome: lead.nome, idVendedor: lead.idVendedor };

      var emAgenda = validas.some(function (a) {
        var s = normalizar(a['Status Agendamento']);
        return s === 'agendado' || s === 'em andamento';
      });
      if (emAgenda) { res.emAgenda++; return; }
      var ultima = null;
      validas.forEach(function (a) {
        if (!ultima || diaDeTexto(a['Data Inicio']) >= diaDeTexto(ultima['Data Inicio'])) ultima = a;
      });
      var linha = ultima && normalizar(ultima['Status Agendamento']) === 'concluido' ? linhas[ultima.IdAgendamento] : null;
      if (linha) res.concluidas[grupoDaSituacao[linha.situacao] || 'aConferir'].push(item);
      else res.semOs.push(item);
    });
    return res;
  }

  // ── Item 2: conversas e lembretes por vendedor ──────────────────────────
  function conversas(d) {
    var ontem = d.ontem;
    var tecnicos = {}, nomes = {};
    (d.vendedores || []).forEach(function (v) {
      nomes[v.IdVendedor] = v.Nome || '';
      if (normalizar(v.Tipo) === 'tecnico') tecnicos[v.IdVendedor] = true;
    });

    var leadsDoDia = {};
    var porLead = {};
    (d.leads || []).forEach(function (l) { porLead[l.id] = l; });
    Funil.calcularConversasPropostas(d.leads || [], ontem, ontem, Funil.ETAPAS_PROPOSTA_PADRAO)
      .conversaLista.forEach(function (c) { leadsDoDia[c.leadId] = true; });

    var porVend = {};
    function linha(id) {
      return porVend[id] || (porVend[id] = { idVendedor: id, nome: nomes[id] || '', clientes: 0, lembretes: 0, lembretesComConversa: 0 });
    }
    Object.keys(leadsDoDia).forEach(function (id) {
      var idV = porLead[id].idVendedor;
      if (!tecnicos[idV]) linha(idV).clientes++;
    });
    (d.notificacoes || []).forEach(function (n) {
      if (TIPOS_LEMBRETE.indexOf(n.tipo) === -1 || !tempoOk(n.enviarEmMs) || Funil.diaBelem(n.enviarEmMs) !== ontem) return;
      var idLead = String(n._id || '').split(':')[1];
      (n.para || []).forEach(function (idV) {
        if (tecnicos[idV]) return;
        var l = linha(idV);
        l.lembretes++;
        if (leadsDoDia[idLead]) l.lembretesComConversa++;
      });
    });
    return Object.keys(porVend).map(function (k) { return porVend[k]; })
      .filter(function (l) { return l.clientes > 0 || l.lembretes > 0; })
      .sort(function (a, b) { return b.clientes - a.clientes; });
  }

  // ── Item 3: Black que respondeu e ainda não fechou ──────────────────────
  function blackSemVenda(d) {
    var porLead = {};
    (d.leads || []).forEach(function (l) { porLead[l.id] = l; });
    var ganho = d.etapasGanho || [];
    var achados = {}, ordem = [];

    (d.disparos || []).forEach(function (x) {
      if (MODELOS_BLACK.indexOf(x.modelo) === -1 || !x.idOportunidade) return;
      var tempos = [x.respondeuEm, x.tocouEm].filter(tempoOk);
      var envio = x.enviadoEm || x.criadoEm;
      if (!tempos.length || !tempoOk(envio)) return;
      var lead = porLead[x.idOportunidade];
      if (!lead) return;
      var dia = Funil.diaBelem(envio);
      var inter = Funil.diaBelem(Math.min.apply(null, tempos));
      var a = achados[lead.id];
      if (!a) { achados[lead.id] = { lead: lead, dia: dia, interagiuEm: inter }; ordem.push(lead.id); return; }
      if (dia < a.dia) a.dia = dia;
      if (inter < a.interagiuEm) a.interagiuEm = inter;
    });

    return ordem.map(function (id) { return achados[id]; }).filter(function (a) {
      if (ganho.indexOf(a.lead.etapa) !== -1) return false;
      return !(d.vendas || []).some(function (v) {
        return v.IdCliente === a.lead.idCliente && diaDeTexto(v.DataVenda) >= a.dia;
      });
    }).map(function (a) {
      var l = a.lead;
      return { idLead: l.id, idCliente: l.idCliente, nome: l.nome, idVendedor: l.idVendedor, etapa: l.etapa, interagiuEm: a.interagiuEm };
    });
  }

  // ── Item 5: vendas de ontem ─────────────────────────────────────────────
  function vendasDoDia(d) {
    var res = { quantidade: 0, valor: 0, porVendedor: {} };
    (d.vendas || []).forEach(function (v) {
      if (v.IdCliente === CLIENTE_SOCIOS || diaDeTexto(v.DataVenda) !== d.ontem) return;
      var valor = Cobranca.numero(v.Valor);
      var pv = res.porVendedor[v.IdVendedor] || (res.porVendedor[v.IdVendedor] = { quantidade: 0, valor: 0 });
      res.quantidade++; res.valor += valor;
      pv.quantidade++; pv.valor += valor;
    });
    return res;
  }

  // ── Item 6: propostas de ontem ──────────────────────────────────────────
  function propostasDoDia(d) {
    var porLead = {};
    (d.leads || []).forEach(function (l) { porLead[l.id] = l; });
    var res = { quantidade: 0, porVendedor: {} };
    Funil.calcularConversasPropostas(d.leads || [], d.ontem, d.ontem, Funil.ETAPAS_PROPOSTA_PADRAO)
      .propostaLista.forEach(function (p) {
        var l = porLead[p.leadId];
        if (l.idCliente === CLIENTE_SOCIOS) return;
        res.quantidade++;
        res.porVendedor[l.idVendedor] = (res.porVendedor[l.idVendedor] || 0) + 1;
      });
    return res;
  }

  var api = {
    diaDeTexto: diaDeTexto, periodos: periodos, servicoAgendado: servicoAgendado, conversas: conversas,
    blackSemVenda: blackSemVenda, vendasDoDia: vendasDoDia, propostasDoDia: propostasDoDia
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SGRelatorioDiario = api;
})(typeof window !== 'undefined' ? window : this);
