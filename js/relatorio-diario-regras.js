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

  // Id de cliente só casa se os dois lados existem; vazio nunca casa com vazio.
  function mesmoId(a, b) {
    var x = String(a == null ? '' : a), y = String(b == null ? '' : b);
    return x !== '' && y !== '' && x === y;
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

  // [00:00:00 de ontem, 00:00:00 de hoje) em Belém, em ms.
  function janelaOntemMs(agoraMs) {
    var p = Funil.diaBelem(agoraMs).split('-');
    var ate = Date.UTC(+p[0], +p[1] - 1, +p[2]) - FUSO_BELEM_MS;
    return { de: ate - DIA_MS, ate: ate };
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
      concluidas: { quitada: [], semPagamento: [], aConferir: [], semValor: [], naoCobrar: [] } };
    var grupoDaSituacao = { quitada: 'quitada', em_aberto: 'semPagamento', a_conferir: 'aConferir',
      diferenca: 'aConferir', sem_valor: 'semValor', sem_cobranca: 'naoCobrar' };

    (d.leads || []).forEach(function (lead) {
      if (String(lead.etapa || '').trim() !== ETAPA_AGENDADO) return;
      if (idsComercial.indexOf(String(lead.pipeline || primeiro)) === -1) return;
      res.total++;

      // Última entrada na etapa; sem transição, a criação do lead; sem nenhuma, todas as OS valem.
      var maior = '';
      (lead.transicoes || []).forEach(function (t) {
        if (t.Etapa === ETAPA_AGENDADO && t.Em && (!maior || new Date(t.Em).getTime() > new Date(maior).getTime())) maior = t.Em;
      });
      var desde = maior ? Funil.diaBelem(new Date(maior).getTime()) : diaDeTexto(lead.dataCriacao);

      var validas = (d.agendamentos || []).filter(function (a) {
        return mesmoId(a.IdCliente, lead.idCliente) && normalizar(a['Status Agendamento']) !== 'cancelado'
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
      if (TIPOS_LEMBRETE.indexOf(n.tipo) === -1) return;
      // O lembrete imediato só leva criadoEmMs; o agendado leva enviarEmMs.
      var instante = tempoOk(n.enviarEmMs) ? n.enviarEmMs : n.criadoEmMs;
      if (!tempoOk(instante) || Funil.diaBelem(instante) !== ontem) return;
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
      if (MODELOS_BLACK.indexOf(x.modelo) === -1 || !x.idOportunidade || x.teste === true) return;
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
      if (ganho.indexOf(String(a.lead.etapa || '').trim()) !== -1) return false;
      return !(d.vendas || []).some(function (v) {
        return mesmoId(v.IdCliente, a.lead.idCliente) && diaDeTexto(v.DataVenda) >= a.dia;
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

  // ── Item 4: gastos da semana ────────────────────────────────────────────
  function centavos(n) { return Math.round(n * 100) / 100; }

  function custosPorVenda(custosVenda) {
    var m = {};
    (custosVenda || []).forEach(function (c) { (m[c.IdVenda] || (m[c.IdVenda] = [])).push(c); });
    return m;
  }

  // Dados em comum: linhas das OS concluídas (com o vínculo de classificar), OS por id e OS ligadas por venda.
  function baseGastos(d) {
    var ags = {};
    (d.agendamentos || []).forEach(function (a) { ags[a.IdAgendamento] = a; });
    var linhas = Cobranca.classificar({ agendamentos: d.agendamentos || [], vendas: d.vendas || [], clientes: d.clientes || [], hoje: d.hoje });
    var ligadas = {};
    linhas.forEach(function (l) {
      l.vendasLigadas.forEach(function (x) { ligadas[x.idVenda] = (ligadas[x.idVenda] || 0) + 1; });
    });
    return { ags: ags, linhas: linhas, ligadas: ligadas, custos: custosPorVenda(d.custosVenda) };
  }

  function dentro(dia, de, ate) { return !!dia && dia >= de && dia <= ate; }

  // Custo lançado da OS: soma dos custos das vendas ligadas. Com `repartir`, a venda
  // ligada a várias OS concluídas divide o custo igualmente entre elas.
  function custoDaOs(linha, b, repartir) {
    var t = 0;
    linha.vendasLigadas.forEach(function (x) {
      var soma = 0;
      (b.custos[x.idVenda] || []).forEach(function (c) { soma += Cobranca.numero(c.Valor); });
      t += repartir ? soma / b.ligadas[x.idVenda] : soma;
    });
    return t;
  }

  // Média do custo lançado por serviço nos `dias` dias que terminam em `ate` (inclusive).
  function mediaCustoPorServico(d) {
    var b = baseGastos(d);
    var p = d.ate.split('-');
    var de = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]) - ((d.dias || 90) - 1) * DIA_MS).toISOString().slice(0, 10);
    var soma = {};
    b.linhas.forEach(function (l) {
      if (!dentro(diaDeTexto(b.ags[l.idAgendamento]['Data Inicio']), de, d.ate)) return;
      var c = custoDaOs(l, b, true);
      if (!(c > 0)) return;
      var s = soma[l.idServico] || (soma[l.idServico] = { total: 0, amostra: 0 });
      s.total += c; s.amostra++;
    });
    var res = {};
    Object.keys(soma).forEach(function (k) { res[k] = { media: centavos(soma[k].total / soma[k].amostra), amostra: soma[k].amostra }; });
    return res;
  }

  // Recorrente vence no Dia Vencimento, ou no último dia do mês quando o mês é mais curto.
  function recorrenteNaSemana(rec, semana) {
    var dv = parseInt(rec['Dia Vencimento'], 10);
    if (!(dv >= 1 && dv <= 31)) return false;
    for (var i = 0; i < 7; i++) {
      var dia = somaDias(semana.de, i).split('-');
      var ultimo = new Date(Date.UTC(+dia[0], +dia[1], 0)).getUTCDate();
      if (Math.min(dv, ultimo) === +dia[2]) return true;
    }
    return false;
  }

  function gastosSemana(d) {
    var b = baseGastos(d);
    var sem = d.periodos.semana, ant = d.periodos.semanaAnterior;
    var medias = d.medias || {};

    // Custos das vendas ligadas às OS concluídas na semana passada, uma vez cada (por IdCusto).
    var vistos = {}, aguardandoOs = [];
    var co = { os: 0, total: 0, pago: 0, aguardando: 0, estimado: 0, semEstimativa: 0 };
    b.linhas.forEach(function (l) {
      if (!dentro(diaDeTexto(b.ags[l.idAgendamento]['Data Inicio']), ant.de, ant.ate)) return;
      co.os++;
      if (!(custoDaOs(l, b, false) > 0)) {
        if (medias[l.idServico]) co.estimado += medias[l.idServico].media; else co.semEstimativa++;
        return;
      }
      l.vendasLigadas.forEach(function (x) {
        (b.custos[x.idVenda] || []).forEach(function (c) {
          if (!c.IdCusto || vistos[c.IdCusto]) return;
          vistos[c.IdCusto] = true;
          var v = Cobranca.numero(c.Valor), st = normalizar(c.Status);
          if (st === 'pago') co.pago += v;
          else if (st === 'aguardando pagamento') { co.aguardando += v; aguardandoOs.push(c); }
        });
      });
    });
    co.total = co.pago + co.aguardando;

    var contas = { venda: 0, recorrente: 0, total: 0 }, naConta = {};
    (d.custosVenda || []).forEach(function (c) {
      if (!c.IdCusto || normalizar(c.Status) !== 'aguardando pagamento' || !dentro(diaDeTexto(c.Data), sem.de, sem.ate)) return;
      contas.venda += Cobranca.numero(c.Valor);
      naConta[c.IdCusto] = true;
    });
    (d.custoRecorrente || []).forEach(function (r) {
      if (normalizar(r.Status) === 'ativo' && recorrenteNaSemana(r, sem)) contas.recorrente += Cobranca.numero(r.Valor);
    });
    contas.total = contas.venda + contas.recorrente;

    var saida = contas.total + co.estimado;
    aguardandoOs.forEach(function (c) { if (!naConta[c.IdCusto]) saida += Cobranca.numero(c.Valor); });

    // Entrada: OS da semana fora as canceladas; concluída entra pelo saldo, aberta pelo valor.
    var porId = {};
    b.linhas.forEach(function (l) { porId[l.idAgendamento] = l; });
    var entrada = 0, semValor = 0;
    (d.agendamentos || []).forEach(function (a) {
      var st = normalizar(a['Status Agendamento']);
      if (st === 'cancelado' || !dentro(diaDeTexto(a['Data Inicio']), sem.de, sem.ate)) return;
      var valor = Cobranca.numero(a.Valor);
      if (valor <= 0) { semValor++; return; }
      if (valor < 1) return;
      if (st === 'concluido') { if (porId[a.IdAgendamento]) entrada += porId[a.IdAgendamento].saldo; }
      else if (st === 'agendado' || st === 'em andamento') entrada += valor;
    });

    ['pago', 'aguardando', 'total', 'estimado'].forEach(function (k) { co[k] = centavos(co[k]); });
    contas.venda = centavos(contas.venda); contas.recorrente = centavos(contas.recorrente); contas.total = centavos(contas.total);
    return { custoOsSemanaAnterior: co, contasSemana: contas, saidaPrevista: centavos(saida), entradaPrevista: centavos(entrada),
      osSemValor: semValor, saldo: centavos(entrada - saida) };
  }

  // ── E-mail ──────────────────────────────────────────────────────────────
  // Só tabela e CSS inline (o Gmail descarta <style>). Cores do sistema visual da Solar Green.
  var COR = { breu: '#06241a', verde: '#78D800', texto: '#003122', linha: '#9aa39a', branco: '#ffffff' };
  var LIMITE_NOMES = 30;
  var FONTE = 'font-family:Arial,Helvetica,sans-serif;';

  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // 'R$ 1.234,56'; negativo '-R$ 1.234,56'. À mão, porque Intl muda entre Node e Apps Script.
  function dinheiro(n) {
    var c = Math.round(Math.abs(Number(n) || 0) * 100);
    var reais = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+$)/g, '.');
    var cent = ('0' + (c % 100)).slice(-2);
    return (n < 0 && c > 0 ? '-' : '') + 'R$ ' + reais + ',' + cent;
  }

  function dataBr(dia) { var p = String(dia || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; }

  function celula(txt, ext) { return '<td style="' + FONTE + 'font-size:14px;line-height:20px;color:' + COR.texto + ';padding:6px 8px;border-bottom:1px solid ' + COR.linha + ';' + (ext || '') + '">' + txt + '</td>'; }
  function tabela(linhas) { return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">' + linhas.join('') + '</table>'; }
  function par(rotulo, valor, forte) {
    var f = forte ? 'font-weight:bold;' : '';
    return '<tr>' + celula(esc(rotulo), f) + celula(valor, 'text-align:right;white-space:nowrap;' + f) + '</tr>';
  }
  function paragrafo(txt) { return '<p style="' + FONTE + 'font-size:14px;line-height:20px;color:' + COR.texto + ';margin:0;padding:6px 8px;">' + txt + '</p>'; }
  function nenhum() { return paragrafo('Nenhum'); }

  function nomesDe(itens, nomeVend) {
    var lista = itens.slice(0, LIMITE_NOMES).map(function (i) {
      return esc(i.nome || 'Sem nome') + ' (' + esc(nomeVend(i.idVendedor)) + ')';
    }).join(', ');
    if (itens.length > LIMITE_NOMES) lista += ' e mais ' + (itens.length - LIMITE_NOMES);
    return lista;
  }

  function secao(titulo, corpo) {
    return '<tr><td style="padding:20px 0 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'
      + '<td style="' + FONTE + 'font-size:16px;line-height:22px;font-weight:bold;color:' + COR.texto + ';padding:2px 0 2px 10px;border-left:4px solid ' + COR.verde + ';">' + esc(titulo) + '</td></tr>'
      + '<tr><td style="padding:6px 0 0 0;">' + corpo + '</td></tr></table></td></tr>';
  }

  function montarEmail(rel) {
    var erros = rel.erros || {};
    var vend = (rel.nomes && rel.nomes.vendedores) || {};
    function nomeVend(id) { return vend[id] || 'Sem vendedor'; }
    function porVendedor(mapa, valorDe) {
      return Object.keys(mapa || {}).map(function (id) { return { id: id, v: mapa[id] }; })
        .sort(function (a, b) { return valorDe(b.v) - valorDe(a.v); });
    }

    var corpos = {};

    var sa = rel.servicoAgendado;
    if (!erros.servicoAgendado && sa) {
      if (!sa.total) corpos.servicoAgendado = nenhum();
      else {
        var c = sa.concluidas;
        var grupos = [['Sem OS', sa.semOs], ['Concluída e quitada', c.quitada], ['Concluída, sem pagamento registrado', c.semPagamento],
          ['Concluída, a conferir', c.aConferir], ['Concluída, sem valor', c.semValor], ['Concluída, não cobrar', c.naoCobrar || []]];
        var h = paragrafo('Clientes na etapa Serviço Agendado: ' + sa.total) + tabela([par('Em agenda', String(sa.emAgenda))]
          .concat(grupos.map(function (g) {
            return '<tr>' + celula(esc(g[0]) + (g[1].length ? '<br>' + nomesDe(g[1], nomeVend) : ''), '') + celula(String(g[1].length), 'text-align:right;vertical-align:top;white-space:nowrap;') + '</tr>';
          })));
        corpos.servicoAgendado = h;
      }
    }

    if (!erros.conversas && rel.conversas) {
      corpos.conversas = !rel.conversas.length ? nenhum() : tabela(['<tr>' + ['Vendedor', 'Clientes', 'Lembretes', 'Lembretes com conversa'].map(function (t, i) {
        return celula(esc(t), 'font-weight:bold;' + (i ? 'text-align:right;' : ''));
      }).join('') + '</tr>'].concat(rel.conversas.map(function (l) {
        return '<tr>' + celula(esc(vend[l.idVendedor] || l.nome || 'Sem vendedor')) + celula(String(l.clientes), 'text-align:right;')
          + celula(String(l.lembretes), 'text-align:right;') + celula(String(l.lembretesComConversa), 'text-align:right;') + '</tr>';
      })));
    }

    if (!erros.black && rel.black) {
      var b = rel.black;
      corpos.black = !b.length ? nenhum() : paragrafo(b.length + (b.length === 1 ? ' cliente respondeu e ainda não comprou.' : ' clientes responderam e ainda não compraram.'))
        + tabela(b.slice(0, LIMITE_NOMES).map(function (x) {
          return '<tr>' + celula(esc(x.nome || 'Sem nome')) + celula(esc(x.etapa || '')) + celula(esc(nomeVend(x.idVendedor))) + '</tr>';
        }).concat(b.length > LIMITE_NOMES ? ['<tr>' + celula('e mais ' + (b.length - LIMITE_NOMES)).replace('<td ', '<td colspan="3" ') + '</tr>'] : []));
    }

    var g = rel.gastos;
    if (!erros.gastos && g) {
      var co = g.custoOsSemanaAnterior, ct = g.contasSemana;
      var vazio = !co.os && !ct.total && !g.saidaPrevista && !g.entradaPrevista && !g.osSemValor;
      corpos.gastos = vazio ? nenhum() : tabela([
        par('Custo lançado das OS da semana passada (' + co.os + (co.os === 1 ? ' OS)' : ' OS)'), dinheiro(co.total), true),
        par('Lançado pago', dinheiro(co.pago)), par('Lançado aguardando pagamento', dinheiro(co.aguardando)),
        par('Estimado pela média', dinheiro(co.estimado)), par('OS sem estimativa', String(co.semEstimativa)),
        par('Contas desta semana', dinheiro(ct.total), true),
        par('Custos de venda', dinheiro(ct.venda)), par('Custos recorrentes', dinheiro(ct.recorrente)),
        par('Saída prevista', dinheiro(g.saidaPrevista), true), par('Entrada prevista (OS desta semana)', dinheiro(g.entradaPrevista), true),
        par('OS sem valor', String(g.osSemValor)), par('Saldo previsto', dinheiro(g.saldo), true)
      ]);
    }

    var v = rel.vendas;
    if (!erros.vendas && v) {
      corpos.vendas = !v.quantidade ? nenhum() : paragrafo(v.quantidade + (v.quantidade === 1 ? ' venda, ' : ' vendas, ') + dinheiro(v.valor))
        + tabela(porVendedor(v.porVendedor, function (x) { return x.valor; }).map(function (x) {
          return par(nomeVend(x.id), x.v.quantidade + (x.v.quantidade === 1 ? ' venda, ' : ' vendas, ') + dinheiro(x.v.valor));
        }));
    }

    var p = rel.propostas;
    if (!erros.propostas && p) {
      corpos.propostas = !p.quantidade ? nenhum() : paragrafo(p.quantidade + (p.quantidade === 1 ? ' proposta' : ' propostas'))
        + tabela(porVendedor(p.porVendedor, function (x) { return x; }).map(function (x) { return par(nomeVend(x.id), String(x.v)); }));
    }

    var secoes = [['servicoAgendado', 'Serviço agendado'], ['conversas', 'Conversas de ontem'], ['black', 'Black sem venda'],
      ['gastos', 'Gastos da semana'], ['vendas', 'Vendas de ontem'], ['propostas', 'Propostas de ontem']];
    var dia = dataBr(rel.periodos.ontem);
    var html = '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relatório do dia</title></head>'
      + '<body style="margin:0;padding:0;background:' + COR.branco + ';"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:12px;">'
      + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;"><tr><td style="background:' + COR.breu + ';padding:16px 18px;">'
      + '<div style="' + FONTE + 'font-size:20px;line-height:26px;font-weight:bold;color:' + COR.verde + ';">Relatório do dia</div>'
      + '<div style="' + FONTE + 'font-size:14px;line-height:20px;color:' + COR.branco + ';">Ontem, ' + esc(dia) + '</div></td></tr>'
      + secoes.map(function (s) {
        return secao(s[1], erros[s[0]] ? paragrafo('Não calculado: ' + esc(erros[s[0]])) : corpos[s[0]] || nenhum());
      }).join('')
      + '</table></td></tr></table></body></html>';
    return { assunto: 'Relatório do dia - ' + dia + ' (ontem)', html: html };
  }

  var api = {
    diaDeTexto: diaDeTexto, periodos: periodos, janelaOntemMs: janelaOntemMs, servicoAgendado: servicoAgendado, conversas: conversas,
    blackSemVenda: blackSemVenda, vendasDoDia: vendasDoDia, propostasDoDia: propostasDoDia,
    mediaCustoPorServico: mediaCustoPorServico, gastosSemana: gastosSemana, montarEmail: montarEmail, dinheiro: dinheiro
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SGRelatorioDiario = api;
})(typeof window !== 'undefined' ? window : this);
