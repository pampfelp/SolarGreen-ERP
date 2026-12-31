// ════ FUNIL: ABA INDICADORES (30/12/2026) ════
// Quantas tentativas, conversas, datas, propostas, agendamentos e vendas no dia,
// quem fez e quem falta. A contagem fica em js/funil-indicadores-regras.js; os
// leads e as vendas vêm do Funil já carregado (window.funilApp).
(function(){
  var K={
    tent:{nome:'Tentativas de contato',curto:'Tentativas',falta:'Falta falar hoje',sub:'ainda faltam',feito:'Tentativa às ',acao:'contato'},
    conv:{nome:'Conversas',curto:'Conversas',falta:'Tentou e ainda não conversou',sub:'sem conversa',feito:'Conversa às '},
    data:{nome:'Datas não marcadas',curto:'Sem data',falta:'Sem próxima data',feitoTitulo:'Datas marcadas',feito:'Data marcada às ',acao:'data'},
    prop:{nome:'Propostas',curto:'Propostas',falta:'Aguardando proposta',sub:'aguardando',feito:'Proposta às '},
    ag:{nome:'Agendamentos',curto:'Agend.',falta:'Vendido e sem agendamento',sub:'sem agendar',feito:'Agendado às ',nota:'vendas dos últimos 30 dias'},
    venda:{nome:'Vendas',curto:'Vendas',falta:'Com proposta e sem venda',sub:'em aberto',feito:''}
  };
  var DATAS_DESDE='2026-12-31'; // antes disso o banco não guardava quando a data foi marcada
  var SEM='__sem__', LIMITE=6, POR_VEZ=200;
  var F={dia:null,k:'tent',v:'',s:'falta',e:'',q:'',mostrar:LIMITE}; // dia null = hoje, mesmo depois da meia-noite
  var agendamentos=null, donos={}, ativa=false, itens=[];

  function el(id){ return document.getElementById(id); }
  function R(){ return window.SGFunilIndicadoresRegras; }
  function S(){ return window.SupervisorRegras; }
  function esc(s){ return window.SGUtil.escapeHtml(String(s==null?'':s)); }
  function hoje(){ return S().chaveDia(Date.now()); }
  function admin(){ return !!(window.SGAuth&&window.SGAuth.isAdmin()); }
  function br(dia){ return dia.split('-').reverse().join('/'); }
  function chaveVend(i){ return i.idVendedor||SEM; }
  function nomeVend(id){ return id===SEM?'Sem vendedor':window.funilApp.nomeVendedor(id); }
  function normal(s){ return S().normalizar(s); }

  // OS não guarda vendedor: vale o Vendedor Responsável do cliente, a mesma regra
  // do aviso de OS concluída. Lê só os clientes das OS do dia, uma vez cada.
  function donoDaOs(a){
    var id=String(a.IdCliente||'');
    if(id&&donos[id]===undefined){
      donos[id]=null;
      window.SGUtil.buscarClientePorId(id).then(function(c){
        donos[id]=c?String(c['Vendedor Responsavel']||''):'';
        atualizar();
      });
    }
    var dono=id?donos[id]:'';
    if(admin())return dono||'';
    return dono&&dono===String((window.SG_SESSION||{}).idVendedor||'')?dono:null;
  }

  function atualizar(){
    if(!ativa||!window.funilApp)return;
    var d=window.funilApp.dadosDosIndicadores();
    itens=R().calcular(Object.assign(d,{agendamentos:agendamentos,dono:donoDaOs,dia:F.dia,agoraMs:Date.now()}));
    pintar();
  }

  function conta(k,v,feito){ return itens.filter(function(i){ return i.k===k&&(!v||chaveVend(i)===v)&&i.feito===feito; }).length; }
  function opcoes(sel,vazia,lista,atual){
    var html='<option value="">'+vazia+'</option>'+lista.map(function(o){ return '<option value="'+esc(o.v)+'"'+(o.v===atual?' selected':'')+'>'+esc(o.t)+'</option>'; }).join('');
    if(sel._html!==html){ sel.innerHTML=html; sel._html=html; }
    sel.value=atual;
  }

  function pintar(){
    var h=hoje(), dia=F.dia||h, ehHoje=dia===h, s=ehHoje?F.s:'feito', carregandoOs=agendamentos===null, semRegistro=!ehHoje&&dia<DATAS_DESDE;
    // Foco: o clique troca o HTML; devolve o foco ao botão equivalente.
    var foco=document.activeElement, chaveFoco=foco&&foco.dataset&&el('f-painelIndicadores').contains(foco)?foco.dataset.id:'';

    el('fi-data').textContent=br(dia);
    el('fi-proximo').disabled=ehHoje;
    el('fi-hoje').classList.toggle('on',ehHoje);
    el('fi-ontem').classList.toggle('on',dia===R().somaDias(h,-1));
    el('fi-dataCampo').max=h;
    el('fi-dataCampo').value=dia;

    var vends={};
    window.funilApp.dadosDosIndicadores().vendedores.forEach(function(v){ if(String(v.Tipo||'').trim()==='Vendedor'&&String(v.Status||'').trim()==='Ativo')vends[v.IdVendedor]=true; });
    itens.forEach(function(i){ vends[chaveVend(i)]=true; });
    if(F.v)vends[F.v]=true;
    vends=Object.keys(vends).sort(function(a,b){ return a===SEM?1:b===SEM?-1:nomeVend(a).localeCompare(nomeVend(b),'pt-BR'); });
    el('fi-vendedor').style.display=el('fi-porVendedor').style.display=admin()?'':'none';
    opcoes(el('fi-vendedor'),'Todos os vendedores',vends.map(function(v){ return {v:v,t:nomeVend(v)}; }),F.v);

    el('fi-nums').innerHTML=R().CHAVES.map(function(k){
      var feito=conta(k,F.v,true), falta=conta(k,F.v,false), num=feito, sub;
      if(k==='data'){ num=ehHoje?falta:'—'; sub=semRegistro?'sem registro neste dia':feito+(feito===1?' marcada':' marcadas'); }
      else if(!ehHoje)sub='no dia';
      else sub=falta?'<span class="fi-falta">'+falta+' '+K[k].sub+'</span>':'nada pendente';
      if(k==='ag'&&carregandoOs){ num='…'; sub='carregando'; }
      return '<button type="button" class="kpi kpi-clickable'+(F.k===k?' active':'')+'" data-id="k:'+k+'" data-k="'+k+'" aria-pressed="'+(F.k===k)+'"><div class="tag">'+K[k].nome+'</div><div class="num">'+num+'</div><div class="sub">'+sub+'</div><div class="bar"></div></button>';
    }).join('');

    el('fi-legenda').textContent=ehHoje?'em laranja, o que falta':'';
    el('fi-tabela').innerHTML='<thead><tr><th scope="col">Vendedor</th>'+R().CHAVES.map(function(k){ return '<th scope="col">'+(k==='data'&&!ehHoje?'Datas marcadas':K[k].curto)+'</th>'; }).join('')+'</tr></thead><tbody>'+
      vends.map(function(v){
        return '<tr><td><button type="button" data-id="v:'+esc(v)+'" data-v="'+esc(v)+'" class="'+(F.v===v&&!F.k?'sel':'')+'">'+esc(nomeVend(v))+'</button></td>'+R().CHAVES.map(function(k){
          var feito=conta(k,v,true), falta=conta(k,v,false), dt=k==='data'&&ehHoje;
          var dica=nomeVend(v)+', '+K[k].nome+': '+(dt?falta:feito)+(!dt&&falta?', faltam '+falta:'');
          return '<td><button type="button" data-id="c:'+esc(v)+':'+k+'" data-v="'+esc(v)+'" data-k="'+k+'" aria-label="'+esc(dica)+'" class="'+(F.v===v&&F.k===k?'sel':'')+'">'+(k==='data'&&semRegistro?'—':dt?falta:feito+(falta?'<i>'+falta+'</i>':''))+'</button></td>';
        }).join('')+'</tr>';
      }).join('')+'</tbody>';

    var base=itens.filter(function(i){ return (!F.k||i.k===F.k)&&(!F.v||chaveVend(i)===F.v); });
    var etapas=base.map(function(i){ return i.etapa; }).filter(function(x,i,a){ return x&&a.indexOf(x)===i; }).sort(function(a,b){ return a.localeCompare(b,'pt-BR'); });
    if(etapas.indexOf(F.e)===-1)F.e='';
    opcoes(el('fi-etapa'),'Todas as etapas',etapas.map(function(x){ return {v:x,t:x}; }),F.e);
    var busca=normal(F.q);
    base=base.filter(function(i){ return (!F.e||i.etapa===F.e)&&(!busca||normal(i.nome).indexOf(busca)!==-1); });
    var falta=base.filter(function(i){ return !i.feito; }), feito=base.filter(function(i){ return i.feito; }), lista=s==='falta'?falta:feito;

    var cfg=K[F.k];
    el('fi-titulo').innerHTML=!cfg?'Todos os indicadores':s==='falta'?cfg.falta+(cfg.nota?' <small>'+cfg.nota+'</small>':''):cfg.feitoTitulo||cfg.nome;
    el('fi-seg').innerHTML=[['falta','Falta',falta.length],['feito','Feito',feito.length]].map(function(b){
      var trava=b[0]==='falta'&&!ehHoje;
      return '<button type="button" data-id="s:'+b[0]+'" data-s="'+b[0]+'" class="'+(s===b[0]?'on':'')+'" aria-pressed="'+(s===b[0])+'"'+(trava?' disabled title="O que falta só existe para o dia de hoje"':'')+'>'+b[1]+(trava?'':' '+b[2])+'</button>';
    }).join('');
    el('fi-chips').innerHTML=[['k',cfg&&cfg.nome],['v',F.v&&nomeVend(F.v)],['e',F.e]].filter(function(c){ return c[1]; }).map(function(c){
      return '<button type="button" data-x="'+c[0]+'" aria-label="Tirar o filtro '+esc(c[1])+'">'+esc(c[1])+' ×</button>';
    }).join('');

    var resta=lista.length-F.mostrar;
    el('fi-lista').innerHTML=(lista.slice(0,F.mostrar).map(linha).join('')||'<div class="fi-vazio">'+(F.k==='ag'&&carregandoOs?'Carregando os agendamentos…':F.k==='data'&&semRegistro?'O sistema guarda quando cada data foi marcada desde '+br(DATAS_DESDE)+'.':'Nada aqui com estes filtros.')+'</div>')+
      (resta>0?'<div class="fi-li"><button type="button" class="s" data-mais="1">'+(lista.length<=POR_VEZ?'Ver todos os '+lista.length:'Ver mais '+Math.min(resta,POR_VEZ)+' de '+lista.length)+'</button></div>':'');

    if(chaveFoco){
      var alvo=[].filter.call(el('f-painelIndicadores').querySelectorAll('[data-id]'),function(b){ return b.dataset.id===chaveFoco; })[0];
      if(alvo&&alvo!==document.activeElement)alvo.focus({preventScroll:true});
    }
  }

  function linha(i){
    var cfg=K[i.k], partes=[];
    if(!F.k)partes.push(i.feito?(i.hora?'':cfg.nome):cfg.falta);
    partes.push(i.etapa,admin()||!i.idVendedor?nomeVend(chaveVend(i)):'');
    if(i.feito&&i.hora&&cfg.feito)partes.push(cfg.feito+i.hora);
    var botao='';
    if(i.idLead){ // OS ou venda de cliente fora do Funil não tem lead para abrir
      var acao=!i.feito&&cfg.acao==='data'?'data':!i.feito&&cfg.acao==='contato'&&window.funilApp.podeFazerContato(i.idLead)?'contato':'lead';
      botao='<button type="button" data-acao="'+acao+'" data-lead="'+esc(i.idLead)+'" class="'+(acao==='lead'?'s':'')+'">'+{contato:'Enviar mensagem',data:'Marcar data',lead:'Abrir lead'}[acao]+'</button>';
    }
    return '<div class="fi-li"><div><b>'+esc(i.nome||'Cliente sem nome')+'</b><span>'+partes.filter(Boolean).map(esc).join(' · ')+'</span></div>'+botao+'</div>';
  }

  function irPara(dia){
    var h=hoje();
    F.dia=!dia||dia>=h?null:dia;
    F.mostrar=LIMITE;
    atualizar();
  }
  function clique(ev){
    var b=ev.target.closest('button');
    if(!b||b.disabled)return;
    var d=b.dataset;
    if(d.acao){
      if(d.acao==='contato')window.funilApp.fazerContato(d.lead);
      else if(d.acao==='data')window.funilApp.marcarData(d.lead);
      else window.funilApp.abrirLead(d.lead);
      return;
    }
    if(d.mais){ F.mostrar+=POR_VEZ; pintar(); return; }
    if(d.x)F[d.x]='';
    else if(d.s)F.s=d.s;
    else if(d.v){ var igual=F.v===d.v&&F.k===(d.k||''); F.v=igual?'':d.v; F.k=igual?'':(d.k||''); }
    else if(d.k)F.k=F.k===d.k?'':d.k;
    else return;
    F.mostrar=LIMITE;
    pintar();
  }

  function abrirAba(qual){
    ativa=qual==='indicadores';
    [['f-tabFunil','f-painelFunil',!ativa],['f-tabIndicadores','f-painelIndicadores',ativa]].forEach(function(p){
      el(p[0]).setAttribute('aria-selected',p[2]?'true':'false');
      el(p[0]).tabIndex=p[2]?0:-1;
      el(p[1]).hidden=!p[2];
    });
    if(!ativa)return;
    // As OS só carregam quando alguém abre a aba (menos leitura do Firestore).
    if(agendamentos===null&&!abrirAba.pediu){
      abrirAba.pediu=true;
      window.SGFireReady.then(function(){
        window.SGUtil.assinarColecao('agendamentos',function(lista){ agendamentos=lista||[]; atualizar(); });
      });
    }
    atualizar();
  }

  function ligar(){
    if(!el('f-painelIndicadores'))return;
    var abas=['funil','indicadores'], botoes=[el('f-tabFunil'),el('f-tabIndicadores')];
    botoes.forEach(function(b,i){
      b.addEventListener('click',function(){ abrirAba(abas[i]); });
      b.addEventListener('keydown',function(e){
        if(['ArrowLeft','ArrowRight','Home','End'].indexOf(e.key)===-1)return;
        e.preventDefault();
        var alvo=e.key==='Home'?0:e.key==='End'?1:1-i;
        abrirAba(abas[alvo]); botoes[alvo].focus();
      });
    });
    el('f-painelIndicadores').addEventListener('click',clique);
    el('fi-anterior').addEventListener('click',function(){ irPara(R().somaDias(F.dia||hoje(),-1)); });
    el('fi-proximo').addEventListener('click',function(){ irPara(R().somaDias(F.dia||hoje(),1)); });
    el('fi-hoje').addEventListener('click',function(){ irPara(null); });
    el('fi-ontem').addEventListener('click',function(){ irPara(R().somaDias(hoje(),-1)); });
    el('fi-escolher').addEventListener('click',function(){
      var c=el('fi-dataCampo');
      if(c.showPicker)c.showPicker(); else c.click();
    });
    el('fi-dataCampo').addEventListener('change',function(){ if(this.value)irPara(this.value); });
    el('fi-vendedor').addEventListener('change',function(){ F.v=this.value; F.mostrar=LIMITE; pintar(); });
    el('fi-etapa').addEventListener('change',function(){ F.e=this.value; F.mostrar=LIMITE; pintar(); });
    el('fi-busca').addEventListener('input',function(){ F.q=this.value; F.mostrar=LIMITE; pintar(); });
    // Volta para a aba do navegador depois da meia-noite ou de horas parada: refaz a conta.
    document.addEventListener('visibilitychange',function(){ if(!document.hidden)atualizar(); });
  }

  window.SGFunilIndicadores={atualizar:atualizar,abrirAba:abrirAba};
  ligar();
})();
