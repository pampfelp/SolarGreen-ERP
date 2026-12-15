/**
 * plano-regras.js: regras para cadastrar um plano (2026-12-15), usadas pela tela
 * de Planos, pela Nova venda e pela gravação da venda (js/firestore-router.js).
 * A venda de Plano Anual era salva sem nenhum registro em Planos. Sem DOM, rede
 * ou Firestore: entra dado, sai resultado (tests/venda-plano-anual.test.js).
 */
(function (root) {
  'use strict';

  var ID_SERVICO_PLANO_ANUAL = 'b7afb112';

  // O plano depende de saber acessar a fatura de energia (Equatorial) do
  // titular — que pode ser uma pessoa diferente de quem assina o contrato.
  // Desde 2026-11-16 o site da Equatorial entra com email e senha (o CPF
  // serve pro "Primeiro acesso"); a data de nascimento passou a opcional.
  function faltaEquatorial(cliente) {
    var c = cliente || {}, falta = [];
    if (!String(c.CPFEquatorial || '').trim()) falta.push('CPF do titular');
    if (!String(c.EmailEquatorial || '').trim()) falta.push('email de acesso');
    if (!String(c.SenhaEquatorial || '').trim()) falta.push('senha de acesso');
    return falta;
  }

  // 'DD/MM/AAAA' vira 'AAAA-MM-DD', que se compara como texto.
  function paraIso(br) {
    var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(br || '').trim());
    return m ? m[3] + '-' + m[2] + '-' + m[1] : String(br || '').trim();
  }
  function paraBR(iso) { return String(iso).split('-').reverse().join('/'); }

  // Cliente com plano Anual ativo que ainda não venceu não ganha outro: a venda
  // pode ser a segunda parte do pagamento. Vencido até a data da venda = renovação.
  function planoAnualVigente(planos, dataVendaIso) {
    return (planos || []).filter(function (p) {
      var venc = paraIso(p.DiaVencimento);
      return p.TipoAssinatura === 'Anual' && String(p.Status || '').trim().toLowerCase() === 'ativo' && (!venc || venc > dataVendaIso);
    })[0] || null;
  }

  // As caixas do plano dizem o que JÁ FOI FEITO, não o que está incluso (Felipe,
  // 2026-12-15). OS concluída marca sozinha; Monitoramento não tem OS, é manual.
  var FEITO_POR_SERVICO = {
    c2ad6230: ['VistoriaDiagnostica'],              // Vistoria de Diagnóstico
    e1010a0f: ['Limpeza', 'ManutencaoPreventiva'],  // Limpeza + Manutenção preventiva
    srv002: ['ManutencaoPreventiva']                // Manutenção Preventiva
  };
  var DIAS_ANTES_DA_ASSINATURA = 30; // a vistoria costuma vir antes da venda do plano

  // { campo: data ISO da OS mais recente }, só das OS dentro do período do plano.
  function feitoPelasOS(plano, agendamentos) {
    var ini = paraIso(plano.DataAssinatura), fim = plano.TipoAssinatura === 'Anual' ? paraIso(plano.DiaVencimento) : '', feito = {};
    if (ini) {
      var d = ini.split('-');
      ini = new Date(Date.UTC(d[0], d[1] - 1, d[2] - DIAS_ANTES_DA_ASSINATURA)).toISOString().slice(0, 10);
    }
    (agendamentos || []).forEach(function (a) {
      var campos = FEITO_POR_SERVICO[a.IdServico], dia = paraIso(a['Data Inicio']);
      if (!campos || a.IdCliente !== plano.IdCliente || !/^conclu[ií]d[oa]$/i.test(String(a['Status Agendamento'] || '').trim())) return;
      if (!dia || (ini && dia < ini) || (fim && dia > fim)) return;
      campos.forEach(function (c) { if (!feito[c] || dia > feito[c]) feito[c] = dia; });
    });
    return feito;
  }

  // Nasce sem nada marcado: o que já foi feito aparece pelas OS (feitoPelasOS).
  function planoDaVenda(v) {
    var d = String(v.dataVenda).split('-');
    return {
      IdPlano: v.idVenda, IdVenda: v.idVenda, IdCliente: v.idCliente, TipoAssinatura: 'Anual', Valor: parseFloat(v.valor) || 0,
      DataAssinatura: paraBR(v.dataVenda), DiaVencimento: paraBR([Number(d[0]) + 1, d[1], d[1] === '02' && d[2] === '29' ? '28' : d[2]].join('-')),
      Status: 'Ativo', Monitoramento: false, VistoriaDiagnostica: false, Limpeza: false, ManutencaoPreventiva: false, CobrancaMensal: false
    };
  }

  var api = { ID_SERVICO_PLANO_ANUAL: ID_SERVICO_PLANO_ANUAL, faltaEquatorial: faltaEquatorial,
    planoAnualVigente: planoAnualVigente, planoDaVenda: planoDaVenda, feitoPelasOS: feitoPelasOS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SGPlanoRegras = api;
})(typeof window !== 'undefined' ? window : this);
