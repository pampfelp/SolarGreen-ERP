// Uma Tentativa de Contato por cliente por dia (30/12/2026): enviar duas vezes
// por engano, pelo card, pelo aviso ou à mão, não conta de novo. A trava que
// vale é a da gravação (router), que relê o lead; as telas avisam antes.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const R=require('../js/supervisor-regras.js');
const M=require('../js/supervisor-mensagens.js');
const ler=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const B=(a,m,d,h,mi)=>R.msBelem(a,m,d,h,mi), iso=ms=>new Date(ms).toISOString();
const T='Tentativa de Contato', espera=()=>new Promise(r=>setTimeout(r,5));

// ── Regra ──
const manha=B(2026,12,30,9,0), tent=(ms,o)=>Object.assign({Tipo:T,Em:iso(ms)},o);
const hoje=(l,ms)=>M.tentativaDeHoje(l,ms);
assert.equal(hoje({Atividades:[]},manha),null);
assert.equal(hoje(null,manha),null);
assert.equal(hoje({Atividades:[tent(manha)]},manha+1000),manha);
assert.equal(hoje({Atividades:[tent(manha)]},B(2026,12,30,23,59)),manha);          // 23h59 de Belém já é outro dia em UTC
assert.equal(hoje({Atividades:[tent(B(2026,12,30,22,30))]},B(2026,12,31,0,1)),null); // virou o dia em Belém
assert.equal(hoje({Atividades:[tent(manha-86400000)]},manha),null);
assert.equal(hoje({Atividades:[{Tipo:'Conversa no WhatsApp',Em:iso(manha)}]},manha+1000),null);
// Retorno marcado para hoje, depois da tentativa: na hora, libera mais uma, e só uma.
const as15=B(2026,12,30,15,0), comRetorno={Atividades:[tent(manha)],ProximoContatoEm:as15};
assert.equal(hoje(comRetorno,B(2026,12,30,14,59)),manha);
assert.equal(hoje(comRetorno,as15),null);
assert.equal(hoje({Atividades:[tent(manha),tent(as15+60000)],ProximoContatoEm:as15},as15+120000),as15+60000);

// ── Gravação: relê o lead numa transação ──
function banco(lead){
  let doc=JSON.parse(JSON.stringify(lead)), versao=0; const avisos=[];
  const aplicar=c=>{ Object.keys(c).forEach(k=>{ doc[k]=c[k]&&c[k].uniao?(doc[k]||[]).concat(c[k].uniao):c[k]; }); versao++; };
  const ref={update:c=>{ aplicar(c); return Promise.resolve(); }};
  const firestore=()=>({
    collection:n=>({doc:id=>n==='funil'?ref:{set:c=>{ avisos.push([id,c]); return Promise.resolve(); }}}),
    runTransaction:async fn=>{
      for(;;){
        const v=versao, fila=[];
        const r=await fn({get:async()=>{ await espera(); return {exists:true,data:()=>JSON.parse(JSON.stringify(doc))}; },update:(x,c)=>fila.push(c)});
        await espera();
        if(v!==versao)continue;   // outra gravação no meio: repete, como o Firestore
        fila.forEach(aplicar); return r;
      }
    }
  });
  firestore.FieldValue={arrayUnion:x=>({uniao:[x]}),delete:()=>'APAGAR'};
  const fonte=ler('js/firestore-router.js');
  const ini=fonte.indexOf('  function registrarAtividadeFunil('), fim=fonte.indexOf('  // Data do próximo contato sem mexer na etapa');
  assert.ok(ini!==-1&&fim>ini,'registrarAtividadeFunil mudou de lugar: atualize o teste');
  const ctx={window:{SupervisorMensagens:M},firebase:{firestore},console,Date,Promise,Object,String};
  vm.runInNewContext(`function db(){ return firebase.firestore(); }
    function campoSupervisor(v){ return v===null?firebase.firestore.FieldValue.delete():(typeof v==='number'?v:undefined); }
    function semUndefined(o){ var r={}; Object.keys(o).forEach(function(k){ if(o[k]!==undefined)r[k]=o[k]; }); return r; }
    ${fonte.slice(ini,fim)}; this.registrar=registrarAtividadeFunil;`,ctx);
  return {registrar:ctx.registrar,doc:()=>doc,avisos};
}

(async()=>{
  // Duas abas ao mesmo tempo: só uma conta.
  let b=banco({Atividades:[]});
  const rs=await Promise.all([1,2].map(()=>b.registrar({idOportunidade:'a',tipo:T,resolverAviso:'av'})));
  assert.deepEqual(rs.map(r=>r.ok).sort(),[false,true]);
  assert.equal(b.doc().Atividades.length,1);
  assert.equal(rs.find(r=>!r.ok).jaRegistrada,true);
  assert.match(rs.find(r=>!r.ok).erro,/hoje/);
  assert.equal(b.avisos.length,1);
  // A data vai junto na tentativa aceita; a repetida não mexe nela.
  const c2=banco({Atividades:[],ProximoContatoEm:1});
  await c2.registrar({idOportunidade:'a',tipo:T,proximoContatoEm:null,supervisorPerguntaEm:777});
  assert.deepEqual([c2.doc().ProximoContatoEm,c2.doc().SupervisorPerguntaEm],['APAGAR',777]);
  await c2.registrar({idOportunidade:'a',tipo:T,proximoContatoEm:555,supervisorPerguntaEm:888});
  assert.deepEqual([c2.doc().ProximoContatoEm,c2.doc().SupervisorPerguntaEm,c2.doc().Atividades.length],['APAGAR',777,1]);
  // Sem os campos (Inserir Atividade), a data fica como está.
  const c3=banco({Atividades:[],ProximoContatoEm:1}); await c3.registrar({idOportunidade:'a',tipo:T});
  assert.equal(c3.doc().ProximoContatoEm,1);
  // Novo Lead vai para Tentativa de Contato na mesma gravação; outra etapa, ou card já movido, fica.
  const mv=async etapa=>{ const x=banco({Etapa:etapa,Atividades:[],Transicoes:[],EtapasPassadas:[]}); await x.registrar({idOportunidade:'a',tipo:T,moverAoEnviar:M.AO_ENVIAR}); return x.doc(); };
  const m1=await mv('Novo Lead');
  assert.equal(m1.Etapa,T); assert.deepEqual(m1.EtapasPassadas,[T]);
  assert.equal(m1.Transicoes[0].Em,m1.Atividades[0].Em);   // a tentativa conta na etapa nova
  assert.equal(M.numeroDaTentativa(m1),2);
  const m2=await mv('Negociação');
  assert.equal(m2.Etapa,'Negociação'); assert.equal(m2.Transicoes.length,0);
  // Inserir Atividade à mão não move.
  const m3=banco({Etapa:'Novo Lead',Atividades:[],Transicoes:[]}); await m3.registrar({idOportunidade:'a',tipo:T});
  assert.equal(m3.doc().Etapa,'Novo Lead');
  // Conversa e ligação continuam livres no mesmo dia; ontem não trava hoje.
  assert.equal((await b.registrar({idOportunidade:'a',tipo:'Ligação'})).ok,true);
  assert.equal(b.doc().Atividades.length,2);
  b=banco({Atividades:[tent(Date.now()-86400000)]});
  assert.equal((await b.registrar({idOportunidade:'a',tipo:T})).ok,true);

  // ── Aviso do sininho e tela Lembretes ──
  function aviso(leadLido,resposta){
    const abertas=[], chamadas=[], dados=[], toasts=[], funil=[];
    const ctx={console,Promise,setTimeout,Date,document:{getElementById:()=>null,addEventListener(){}},
      firebase:{firestore:()=>({collection:()=>({doc:()=>({get:()=>Promise.resolve({exists:true,id:'L',data:()=>leadLido})})})})},
      window:{SupervisorRegras:R,SupervisorMensagens:M,SG_SESSION:{idVendedor:'v1',nome:'Carla'},open:u=>abertas.push(u),
        SGToast:{mostrar:t=>toasts.push(t)},funilApp:{abrirLead:id=>funil.push(id)},
        SGAuth:{apiCall:(acao,d)=>{ chamadas.push(acao); dados.push(d); return Promise.resolve(acao==='registrarAtividadeFunil'?resposta:{ok:true}); }}}};
    vm.runInNewContext(ler('js/supervisor.js'),ctx);
    return {S:ctx.window.SGSupervisor,abertas,chamadas,dados,toasts,funil};
  }
  const n={id:'supervisor_lembrete:L:x',para:['v1'],acao:{tipo:'supervisor_lembrete',idOportunidade:'L',etapa:T,nome:'Maria',telefone:'(91) 98888-7777'}};
  const lead=at=>({Etapa:T,Transicoes:[],Atividades:at});
  // Já houve tentativa hoje: não abre o WhatsApp, não grava, leva ao lead.
  let a=aviso(lead([tent(Date.now()-1000)]),{ok:true});
  a.S.preparar([n]); await espera();
  assert.equal(a.S.enviar(n),false);
  await espera();
  assert.deepEqual([a.abertas.length,a.chamadas.length,a.funil],[0,0,['L']]);
  assert.match(a.toasts[0],/hoje/);
  // Primeiro envio vale; o segundo clique, com o mesmo aviso ainda na tela, não.
  a=aviso(lead([]),{ok:true});
  a.S.preparar([n]); await espera();
  assert.equal(a.S.enviar(n),true); await espera();
  assert.equal(a.S.enviar(n),false); await espera();
  assert.equal(a.abertas.length,1);
  assert.deepEqual(a.chamadas,['registrarAtividadeFunil']);
  assert.equal(a.dados[0].proximoContatoEm,null);
  assert.equal(typeof a.dados[0].supervisorPerguntaEm,'number');
  assert.equal(a.dados[0].moverAoEnviar.para,T);
  // Recusado na gravação (outra aba chegou antes): avisa e segue travado nesta tela.
  a=aviso(lead([]),{ok:false,jaRegistrada:true,erro:'Já houve tentativa hoje.'});
  a.S.enviar(n); await espera();
  assert.match(a.toasts[0],/hoje/);
  assert.equal(a.S.enviar(n),false);
  // Sem telefone também devolve false: a tela Lembretes não pode marcar "Enviado".
  assert.equal(a.S.enviar({id:'z',acao:{idOportunidade:'L',nome:'X',telefone:''}}),false);
  assert.match(ler('js/supervisao.js'),/if\(window\.SGSupervisor\.enviar\(n\)\)_clicados\[id\]=true;/);

  // Lista grande das 9h: o retorno combinado para as 15h fica no topo dos pendentes.
  const cs={window:{SupervisorRegras:R},document:{},Date,setInterval(){}};
  vm.runInNewContext(ler('js/supervisao.js'),cs);
  const nove=Date.now()-6*3600000, muitos=Array.from({length:120},(_,i)=>({id:'l'+i,tipo:'supervisor_lembrete',para:['v1'],criadoEmMs:nove}));
  const lista=cs.window.SGSupervisao.ordenar(muitos.concat([{id:'feito',tipo:'supervisor_contato',para:['v1'],resolvidaEm:1,criadoEmMs:nove},{id:'c15',tipo:'supervisor_contato',para:['v1'],criadoEmMs:nove+1,enviarEmMs:Date.now()-1000}]));
  assert.equal(lista[0].id,'c15');
  assert.equal(lista[121].id,'feito');
  const mistura=cs.window.SGSupervisao.ordenar([{id:'venc',tipo:'supervisor_lembrete'},{id:'data',tipo:'supervisor_pergunta'},{id:'tarde',tipo:'supervisor_contato',enviarEmMs:Date.now()+9e6},{id:'perdido',tipo:'supervisor_lembrete',acao:{motivo:'retorno'}},{id:'agora',tipo:'supervisor_contato'}]);
  assert.deepEqual(Array.from(mistura,x=>x.id),['agora','perdido','tarde','data','venc']);

  console.log('tentativa-unica: ok');
})().catch(e=>{ console.error(e); process.exit(1); });
