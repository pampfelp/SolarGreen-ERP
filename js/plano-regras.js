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

  // Serviços inclusos: os mesmos que a proposta do Plano Anual promete.
  function planoDaVenda(v) {
    var d = String(v.dataVenda).split('-');
    return {
      IdPlano: v.idVenda, IdVenda: v.idVenda, IdCliente: v.idCliente, TipoAssinatura: 'Anual', Valor: parseFloat(v.valor) || 0,
      DataAssinatura: paraBR(v.dataVenda), DiaVencimento: paraBR([Number(d[0]) + 1, d[1], d[1] === '02' && d[2] === '29' ? '28' : d[2]].join('-')),
      Status: 'Ativo', Monitoramento: true, VistoriaDiagnostica: true, Limpeza: true, ManutencaoPreventiva: true, CobrancaMensal: false
    };
  }

  var api = { ID_SERVICO_PLANO_ANUAL: ID_SERVICO_PLANO_ANUAL, faltaEquatorial: faltaEquatorial,
    planoAnualVigente: planoAnualVigente, planoDaVenda: planoDaVenda };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SGPlanoRegras = api;
})(typeof window !== 'undefined' ? window : this);
