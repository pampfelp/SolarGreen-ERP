/**
 * dre-jev.js — pede ao Jev (TypeSafe) a categoria da DRE de um custo, pelo
 * Apps Script (a chave da TypeSafe fica nas Propriedades do script, nunca
 * aqui: crença 13). Só é chamado quando sugerir() não achou categoria.
 *
 * Falha em silêncio: sem rede, sem a ação publicada no Apps Script, erro ou
 * resposta baixa, devolve categoria '' e o formulário segue só com a regra.
 */
(function(){
  'use strict';
  var VAZIO={categoria:'',confianca:0};
  var cache={}; // mesma descrição na mesma sessão não paga duas vezes

  function pedir(descricao,ctx){
    if(!window.SGDre||!window.SGAuth)return Promise.resolve(VAZIO);
    var pedido=window.SGDre.montarPedidoJev(descricao,ctx);
    if(!pedido)return Promise.resolve(VAZIO);
    var chave=JSON.stringify(pedido.state);
    if(cache[chave])return cache[chave];
    cache[chave]=window.SGAuth.apiCall('sugerirCategoriaJev',{pedido:pedido}).then(function(resp){
      if(!resp||!resp.ok||!resp.resposta){ delete cache[chave]; return VAZIO; }
      return window.SGDre.lerRespostaJev(resp.resposta);
    }).catch(function(){ delete cache[chave]; return VAZIO; });
    return cache[chave];
  }

  var cacheEscolha={};
  function escolher(pedido){
    if(!pedido||!window.SGAuth)return Promise.resolve(null);
    var chave=JSON.stringify(pedido);
    if(cacheEscolha[chave])return cacheEscolha[chave];
    cacheEscolha[chave]=window.SGAuth.apiCall('sugerirCategoriaJev',{pedido:pedido}).then(function(resp){
      var e=resp&&resp.ok?window.SGDre.lerEscolhaJev(resp.resposta):null;
      if(!e)delete cacheEscolha[chave];
      return e;
    }).catch(function(){ delete cacheEscolha[chave]; return null; });
    return cacheEscolha[chave];
  }

  /**
   * Custo do serviço (2026-12-23): aqui o Jev é a primeira opinião, e a regra de
   * palavras só entra se ele não responder. Devolve sempre a que melhor se
   * adequa, com a confiança para a tela avisar quando for baixa. Se nenhuma
   * serve, devolve `nova` com o grupo que o Jev escolheu e o nome tirado da
   * observação. Resposta: {categoria,confianca,origem,nova}.
   */
  function classificar(descricao){
    var D=window.SGDre, ctx={ehEscritorio:false};
    function pelaRegra(){ var s=D.sugerir(descricao); return {categoria:s.categoria,confianca:0,origem:s.categoria?'regra':'',nova:null}; }
    return escolher(D.montarPedidoJevServico(descricao)).then(function(e){
      if(!e)return pelaRegra();
      if(D.ehCategoriaValida(e.escolha))return {categoria:e.escolha,confianca:e.confianca,origem:'jev',nova:null};
      if(e.escolha==='insuficiente')return {categoria:'',confianca:e.confianca,origem:'jev',nova:null};
      if(e.escolha!=='nenhuma')return pelaRegra();
      return escolher(D.montarPedidoJevGrupo(descricao,ctx)).then(function(g){
        var achou=g&&D.GRUPOS.some(function(x){return x.id===g.escolha;});
        // Sem resposta sobre o grupo: custo de serviço é, por definição, custo dos serviços prestados.
        return {categoria:'',confianca:achou?g.confianca:0,origem:'jev',nova:{nome:D.nomeDaObservacao(descricao),grupo:achou?g.escolha:'cpv'}};
      });
    });
  }

  window.SGDreJev={pedir:pedir,classificar:classificar};
})();
