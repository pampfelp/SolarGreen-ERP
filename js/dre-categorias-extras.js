/**
 * dre-categorias-extras.js — traz para a tela as categorias da DRE criadas pelo
 * uso (config/dre_categorias, 2026-12-23) e avisa quem já desenhou uma lista.
 * Formato do doc: { Categorias: { <id>: {Nome, Grupo, CriadaEm, CriadaPor} } }.
 */
(function(){
  'use strict';
  if(!window.SG_SESSION||!window.SGDre||!window.SGFireReady)return;
  window.SGFireReady.then(function(){
    window.SGUtil.escutarComRetry(function(){
      return firebase.firestore().collection('config').doc('dre_categorias');
    },function(snap){
      var mapa=(snap.exists&&snap.data().Categorias)||{};
      window.SGDre.definirExtras(Object.keys(mapa).sort().map(function(id){
        return {id:id,nome:mapa[id].Nome,grupo:mapa[id].Grupo};
      }));
      document.dispatchEvent(new CustomEvent('sg:dre-categorias'));
    },'config/dre_categorias');
  });
})();
