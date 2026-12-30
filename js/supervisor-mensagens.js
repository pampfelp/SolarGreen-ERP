/**
 * supervisor-mensagens.js: a mensagem pronta que o supervisor de vendas abre no
 * WhatsApp do vendedor, por etapa do Comercial (2026-11-05).
 *
 * ESTE É O ÚNICO LUGAR DESTES TEXTOS (crença 21). Trocar um texto é trocar aqui
 * e subir o ?v= no index.html; nada mais muda.
 *
 * APROVADO PELO FELIPE em 2026-11-05 (crença 19): ele deu o sentido de cada
 * etapa e o texto de Retomar Contato e Negociação, e mandou lapidar pelo método
 * da Ootto (dm-script-writer e cta-writer: o motivo antes do pedido, uma
 * pergunta fácil de responder no fim) e publicar. Sentido das etapas:
 * Tentativa = chamamos e não respondeu; Retomar = respondeu e combinamos de
 * falar depois, com ou sem proposta; Gerar Proposta = proposta em elaboração
 * ou com mudança de preço; Negociação = já tem o preço, falta fechar.
 *
 * VARIAÇÃO POR TENTATIVA (2026-12-23, pedido do Felipe): a primeira tentativa
 * na etapa usa POR_ETAPA; da segunda em diante, VARIACOES, uma por tentativa.
 * Acabando a lista, volta à segunda, para nunca repetir a mesma mensagem duas
 * vezes seguidas. A contagem recomeça quando o lead muda de etapa.
 *
 * MENSAGEM DO CLIENTE (2026-12-28, pedido do Felipe): o lead que o sistema pôs
 * em Novo Lead pode trazer o texto escrito só para ele em MensagemContato no
 * documento do funil. Vale para o primeiro contato; depois seguem os textos daqui.
 *
 * Campos: {nome} é o primeiro nome do cliente, {vendedor} o primeiro nome de
 * quem envia. Sem valor em reais.
 */
(function (root) {
  'use strict';

  var APROVADO = true;

  var POR_ETAPA = {
    'Tentativa de Contato': 'Oi, {nome}! Aqui é {vendedor}, da Solar Green. Uma pergunta rápida sobre a sua usina solar: ela continua gerando como no começo ou a conta de luz voltou a subir?',
    'Retomar Contato': 'Oi, {nome}! Aqui é {vendedor}, da Solar Green. A gente tentou se falar há um tempo, e a nossa proposta continua de pé. Que tal continuarmos a conversa hoje? Me diz o melhor horário pra você.',
    'Gerar Proposta': 'Oi, {nome}! Aqui é {vendedor}, da Solar Green. Estou finalizando a sua proposta e quero que ela venha certa para a sua usina. Posso te fazer duas perguntas rápidas agora?',
    'Negociação': 'E aí, {nome}? O que achou da proposta? Essa condição vale para este mês, e nos próximos os preços devem passar por um ajuste. Posso já reservar o seu serviço para esta semana?'
  };
  // Da segunda tentativa em diante, na ordem.
  var VARIACOES = {
    'Tentativa de Contato': [
      'Oi, {nome}! Aqui é {vendedor}, da Solar Green, de novo. Quando foi a última vez que alguém limpou ou revisou a sua usina?',
      'Oi, {nome}! Me tira uma dúvida: a sua conta de luz deste mês veio parecida com a do mês passado ou veio mais alta? Se quiser, me manda uma foto dela que eu olho para você.',
      'Oi, {nome}! Aqui é {vendedor}, da Solar Green. Você consegue ver pelo aplicativo quanto a sua usina está gerando? Se não consegue, eu te ajudo a conferir.',
      'Oi, {nome}! É melhor a gente falar da sua usina agora ou prefere que eu te chame em outro momento? Me diz o que fica bom para você.'
    ],
    'Retomar Contato': [
      'Oi, {nome}! Aqui é {vendedor}, da Solar Green. A gente ficou de conversar com mais calma sobre a sua usina. Hoje fica melhor de manhã ou à tarde?',
      'Oi, {nome}! Desde a nossa última conversa, mudou alguma coisa na sua usina ou na conta de luz? Me conta que eu te digo o que vale olhar primeiro.',
      'Oi, {nome}! Aqui é {vendedor}, da Solar Green. Ainda faz sentido a gente continuar aquela conversa ou você prefere deixar para outro momento? Assim eu me organizo por aqui.'
    ],
    'Gerar Proposta': [
      'Oi, {nome}! Aqui é {vendedor}, da Solar Green. Para a sua proposta sair certa, consegue me mandar uma foto da última conta de luz?',
      'Oi, {nome}! Ainda estou com a sua proposta aqui. Tem alguma coisa na usina que te preocupa e que você quer que eu inclua?',
      'Oi, {nome}! Quando a proposta estiver pronta, prefere que eu te mande por aqui ou que eu te ligue para explicar?'
    ],
    'Negociação': [
      'E aí, {nome}? Ficou alguma dúvida na proposta? Se for o valor, o prazo ou o serviço, me fala qual que a gente conversa.',
      'Oi, {nome}! Aqui é {vendedor}, da Solar Green. Você já conseguiu ver a proposta com quem decide junto com você? Se quiser, eu explico para vocês dois.',
      'Oi, {nome}! O que falta para a gente marcar o seu serviço? Me diz o que está pesando que a gente resolve junto.',
      'Oi, {nome}! Quer que eu mantenha a sua proposta aberta ou prefere que eu encerre por aqui? Qualquer uma das respostas me ajuda.'
    ]
  };
  // Etapa do Comercial criada depois, sem texto próprio.
  var PADRAO = 'Oi, {nome}! Aqui é {vendedor}, da Solar Green. Passando para saber da sua usina solar. Ficou alguma dúvida que eu possa resolver hoje?';

  var PADRAO_VARIACOES = [
    'Oi, {nome}! Aqui é {vendedor}, da Solar Green. Como está a sua usina? Se notou qualquer coisa estranha na geração ou na conta de luz, me conta.'
  ];

  // Texto da tentativa: 1, 2, 3, 4, 2, 3, 4... (com uma variação só, alterna).
  function textoDaTentativa(etapa, tentativa) {
    var propria = Object.prototype.hasOwnProperty.call(POR_ETAPA, etapa);
    var base = propria ? POR_ETAPA[etapa] : PADRAO;
    var extras = (propria ? VARIACOES[etapa] : PADRAO_VARIACOES) || [];
    var n = Math.floor(Number(tentativa)) || 1;
    if (n <= 1 || !extras.length) return base;
    if (extras.length === 1) return n % 2 === 0 ? extras[0] : base;
    return extras[(n - 2) % extras.length];
  }

  // Quantas mensagens diferentes a etapa tem (a primeira mais as variações).
  function totalDeMensagens(etapa) {
    var propria = Object.prototype.hasOwnProperty.call(POR_ETAPA, etapa);
    return 1 + ((propria ? VARIACOES[etapa] : PADRAO_VARIACOES) || []).length;
  }

  function emMs(v) {
    if (typeof v === 'number') return v;
    var t = Date.parse(v);
    return isNaN(t) ? null : t;
  }
  function etapaDe(lead) { return String((lead && lead.Etapa) || '').trim(); }
  // A transição mais recente entre as que passam no filtro.
  function ultimaTransicao(lead, serve) {
    var ultima = null, ultimaMs = null;
    ((lead && lead.Transicoes) || []).forEach(function (t) {
      if (!t || !serve(t)) return;
      var ms = emMs(t.Em);
      if (ms !== null && (ultimaMs === null || ms >= ultimaMs)) { ultimaMs = ms; ultima = t; }
    });
    return ultima;
  }
  // Etapa anterior, se foi o sistema que pôs o lead na atual vindo de outra
  // (Origem: 'sistema', De: etapa anterior); senão null.
  function entradaPeloSistema(lead) {
    var etapa = etapaDe(lead);
    var ultima = ultimaTransicao(lead, function (t) { return String(t.Etapa || '').trim() === etapa; });
    var de = String((ultima && ultima.De) || '').trim();
    return ultima && ultima.Origem === 'sistema' && de && de !== etapa ? de : null;
  }
  /**
   * Texto escrito só para este cliente, ou ''. Vale enquanto ninguém falou com
   * ele depois que o sistema o pôs em Novo Lead e gravou o texto
   * (MensagemContatoEm, ms), ali ou em Tentativa de Contato (o vendedor pode
   * mover o card antes de mandar).
   */
  var GASTA_A_MENSAGEM = ['Tentativa de Contato', 'Conversa no WhatsApp', 'Ligação'];
  function mensagemPropria(lead) {
    var texto = String((lead && lead.MensagemContato) || '').trim();
    if (!texto || ['Novo Lead', 'Tentativa de Contato'].indexOf(etapaDe(lead)) === -1) return '';
    var entrada = ultimaTransicao(lead, function (t) { return t.Origem === 'sistema'; });
    if (!entrada) return '';
    var desde = Math.max(emMs(entrada.Em), Number(lead.MensagemContatoEm) || 0);
    var falou = (lead.Atividades || []).some(function (a) {
      var ms = a && GASTA_A_MENSAGEM.indexOf(a.Tipo) !== -1 ? emMs(a.Em) : null;
      return ms !== null && ms >= desde;
    });
    return falou ? '' : texto;
  }
  // Etapa que dá o texto: a do lead ou, se foi o sistema que o moveu, a de
  // antes, para a conversa seguir de onde o vendedor parou (28/12/2026).
  function etapaDaMensagem(lead) {
    return entradaPeloSistema(lead) || etapaDe(lead);
  }
  /**
   * Número da tentativa que vai sair agora: as Tentativas de Contato gravadas
   * desde que o lead entrou na etapa, mais uma. `lead` é o documento do funil.
   */
  function numeroDaTentativa(lead) {
    var etapa = etapaDaMensagem(lead), entrou = null;
    ((lead && lead.Transicoes) || []).forEach(function (t) {
      if (String((t && t.Etapa) || '').trim() !== etapa) return;
      var ms = emMs(t.Em);
      if (ms !== null && (entrou === null || ms > entrou)) entrou = ms;
    });
    return 1 + ((lead && lead.Atividades) || []).filter(function (a) {
      if (!a || a.Tipo !== 'Tentativa de Contato') return false;
      var ms = emMs(a.Em);
      return entrou === null || (ms !== null && ms >= entrou);
    }).length;
  }

  /**
   * Uma Tentativa de Contato por cliente por dia de Belém (pedido do Felipe,
   * 30/12/2026): enviar duas vezes por engano não conta de novo. Devolve a hora
   * (ms) da tentativa de hoje que trava outra, ou null se está liberado. O
   * retorno marcado para hoje, depois dela, libera mais uma quando chega a hora.
   */
  var FUSO_BELEM_MS = -3 * 3600000, DIA_MS = 86400000;
  function diaBelem(ms) { return Math.floor((ms + FUSO_BELEM_MS) / DIA_MS); }
  function tentativaDeHoje(lead, agoraMs) {
    var ultima = null;
    ((lead && lead.Atividades) || []).forEach(function (a) {
      var ms = a && a.Tipo === 'Tentativa de Contato' ? emMs(a.Em) : null;
      if (ms !== null && diaBelem(ms) === diaBelem(agoraMs) && (ultima === null || ms > ultima)) ultima = ms;
    });
    var retorno = lead && lead.ProximoContatoEm;
    if (ultima !== null && typeof retorno === 'number' && retorno > ultima && retorno <= agoraMs) return null;
    return ultima;
  }
  // Aviso para a tela quando a tentativa de hoje já foi feita, ou ''.
  function avisoTentativaDeHoje(lead, agoraMs) {
    var ms = tentativaDeHoje(lead, agoraMs);
    if (ms === null) return '';
    var hora = new Date(ms + FUSO_BELEM_MS).toISOString().slice(11, 16);
    return 'Já houve tentativa de contato com este cliente hoje às ' + hora + '. A próxima fica liberada amanhã ou na hora do retorno marcado para hoje.';
  }

  /**
   * Primeira mensagem pelo botão Enviar tira o lead de Novo Lead (pedido do
   * Felipe, 30/12/2026). Só estas duas etapas; as outras o vendedor move.
   */
  var AO_ENVIAR = { de: 'Novo Lead', para: 'Tentativa de Contato' };

  function primeiro(s) { return String(s == null ? '' : s).trim().split(/\s+/)[0] || ''; }
  function capitalizar(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : ''; }

  function mensagem(etapa, dados) {
    return preencher(textoDaTentativa(etapa, (dados || {}).tentativa), dados);
  }
  function preencher(texto, dados) {
    var d = dados || {};
    var nome = capitalizar(primeiro(d.nome));
    var vendedor = capitalizar(primeiro(d.vendedor)) || 'a equipe';
    // Sem nome no cadastro, "Oi, !" vira "Oi!".
    return texto.replace(nome ? /\{nome\}/g : /, \{nome\}/g, nome).replace(/\{vendedor\}/g, vendedor);
  }

  var api = {
    APROVADO: APROVADO, POR_ETAPA: POR_ETAPA, VARIACOES: VARIACOES, PADRAO: PADRAO, PADRAO_VARIACOES: PADRAO_VARIACOES,
    mensagem: mensagem, preencher: preencher, mensagemPropria: mensagemPropria, numeroDaTentativa: numeroDaTentativa, tentativaDeHoje: tentativaDeHoje, avisoTentativaDeHoje: avisoTentativaDeHoje, AO_ENVIAR: AO_ENVIAR, etapaDaMensagem: etapaDaMensagem, totalDeMensagens: totalDeMensagens
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SupervisorMensagens = api;
})(typeof window !== 'undefined' ? window : null);
