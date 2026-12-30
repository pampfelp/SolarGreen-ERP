// Funil com o supervisor de vendas: a Tentativa de Contato zera só a cor do
// prazo (não a data da etapa) e mover para etapa do supervisor pede a data e a
// hora do próximo contato, gravando ProximoContatoEm pelo salvarFunil.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const R=require('../js/supervisor-regras.js');
const M=require('../js/supervisor-mensagens.js');
// Campos do formulário "Fazer contato" (fct-*); o resto da tela não existe no teste.
const campos={}, abertas=[], leadsAvisados=[];
let respostaApi={ok:true};
function campo(id){
  if(!/^(fct-|fat-|fContatoModal|fAtividadeModal)/.test(id))return null;
  const classes=new Set(['hidden']);
  return campos[id]=campos[id]||{value:'',innerHTML:'',textContent:'',disabled:false,style:{},classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)}};
}
let chamadas=[], respostaDialogo=null, dialogos=[];
const context={
  localStorage:{getItem:()=>null},
  navigator:{},
  document:{getElementById:campo,querySelector:()=>null,querySelectorAll:()=>[],createElement:()=>({style:{}})},
  window:{
    SupervisorRegras:R, SupervisorMensagens:M, SG_SESSION:{nome:'carla souza'},
    open:u=>abertas.push(u),
    SGEpoca:{criar:()=>({marcar(){},atual(){return 0;}})},
    SGUtil:{escapeHtml:s=>String(s),dateKey:d=>d.toISOString().slice(0,10),fmtDateBR:d=>String(d)},
    SGAuth:{apiCall:(acao,dados)=>{ chamadas.push({acao,dados}); return Promise.resolve(respostaApi); }},
    SGSupervisor:{leadMudou:(id,l)=>leadsAvisados.push([id,l]),pedirProximoContato:o=>{ dialogos.push(o); return Promise.resolve(respostaDialogo); }},
    SGPerda:{sugerir:()=>({tipo:'outros',origem:'palavra'})},
    SGConfirm:{pedirTexto:()=>Promise.resolve('Contratou outra empresa')}
  }
};
const source=fs.readFileSync(path.join(__dirname,'../js/funil.js'),'utf8');
const marker='  window.funilApp={init:init,atualizarClienteCache:atualizarClienteCache,abrirLead:abrirLead};';
assert.ok(source.includes(marker),'linha do funilApp mudou: atualize o marcador do teste');
vm.runInNewContext(source.replace(marker,`  render=function(){}; garantirDataVisivelNoFiltro=function(){}; mostrarToastFunil=function(){};
  window.funilTeste={
    definir:function(leads,pipes){ funilRecords=leads; funilPipelines=pipes; },
    lead:function(id){ return funilRecords.filter(function(x){return x.id===id;})[0]; },
    enriquecer:enriquecerComSLA, mover:moverLeadParaEtapa, pede:pedeProximoContato,
    aceita:aceitaProximoContato, peloSistema:entrouPeloSistema, contato:abrirModalContato, atividade:abrirModalAtividade, pode:podeFazerContato, cliente:function(id,c){ clientesMap[id]=c; }
  };\n${marker}`),context);
const F=context.window.funilTeste;

const pipes=[
  {IdPipeline:'com',Nome:'Comercial',Ordem:1,Etapas:[
    {Nome:'Novo Lead',Papel:''},{Nome:'Tentativa de Contato',Papel:'',DiasAmarelo:2,DiasVermelho:4},
    {Nome:'Negociação',Papel:'proposta',DiasVermelho:7},{Nome:'Serviço Agendado',Papel:'proposta'},
    {Nome:'Ganho',Papel:'ganho'},{Nome:'Perdido',Papel:'perdido'}]},
  {IdPipeline:'adm',Nome:'Administrativo',Ordem:2,Etapas:[{Nome:'A fazer',Papel:''},{Nome:'Feito',Papel:''}]}
];
const DIA=86400000, agora=Date.now();
function lead(id,o){
  return Object.assign({id,idCliente:'c'+id,idVendedor:'v1',etapa:'Tentativa de Contato',pipeline:'com',obs:'',valor:400,motivoPerda:'',
    dt:new Date(agora-30*DIA),transicoes:[{Etapa:'Tentativa de Contato',Em:new Date(agora-10*DIA).toISOString()}],atividades:[],
    etapasPassadas:[],proximoContatoEm:null,supervisorAvisoId:''},o);
}
const espera=()=>new Promise(r=>setImmediate(r));

(async()=>{
  // Ação do sistema zera o tempo na etapa e o cartão avisa que não foi o vendedor.
  F.definir([lead('s',{etapa:'Novo Lead',transicoes:[{Etapa:'Novo Lead',Em:new Date(agora-40*DIA).toISOString()},{Etapa:'Novo Lead',Em:new Date(agora).toISOString(),Origem:'sistema',De:'Novo Lead'}]}),lead('t',{etapa:'Novo Lead',transicoes:[{Etapa:'Novo Lead',Em:new Date(agora-DIA).toISOString()}]})],pipes);
  F.enriquecer([F.lead('s'),F.lead('t')]);
  assert.equal(F.lead('s').diasNaEtapa,0);
  assert.equal(F.peloSistema(F.lead('s')),true);
  assert.equal(F.peloSistema(F.lead('t')),false);
  // Novo Lead mostra a data, sem exigir.
  assert.equal(F.pede('Novo Lead','com'),false);
  assert.equal(F.aceita('Novo Lead','com'),true);
  assert.equal(F.aceita('Serviço Agendado','com'),false);

  // Cor do prazo: Tentativa deixa verde, data da etapa e dias continuam.
  F.definir([lead('a'),lead('b',{atividades:[{Tipo:'Tentativa de Contato',Em:new Date(agora-60000).toISOString()}]})],pipes);
  F.enriquecer([F.lead('a'),F.lead('b')]);
  assert.equal(F.lead('a').slaColor,'red');
  assert.equal(F.lead('b').slaColor,'green');
  assert.equal(F.lead('b').diasNaEtapa,10);
  assert.equal(F.lead('b').dataProcesso.getTime(),F.lead('a').dataProcesso.getTime());

  // Quem pede data.
  assert.equal(F.pede('Negociação','com'),true);
  assert.equal(F.pede('Serviço Agendado','com'),false);
  assert.equal(F.pede('Feito','adm'),false);

  // Mover para etapa do supervisor: pede a data; cancelar não move.
  let cancelou=false;
  respostaDialogo=null;
  F.mover('a','Negociação',()=>{cancelou=true;});
  await espera();
  assert.equal(dialogos.length,1);
  assert.equal(cancelou,true);
  assert.equal(F.lead('a').etapa,'Tentativa de Contato');
  assert.equal(chamadas.length,0);

  // Com a data: move e grava ProximoContatoEm, apaga a pergunta pendente e resolve o aviso.
  const marcada=agora+2*DIA;
  respostaDialogo=marcada;
  F.lead('a').supervisorAvisoId='supervisor_lembrete:a:2026-11-05-9';
  F.mover('a','Negociação');
  await espera();
  assert.equal(F.lead('a').etapa,'Negociação');
  assert.equal(F.lead('a').proximoContatoEm,marcada);
  const salvar=chamadas.find(c=>c.acao==='salvarFunil');
  assert.equal(salvar.dados.proximoContatoEm,marcada);
  assert.equal(salvar.dados.supervisorPerguntaEm,null);
  assert.equal(salvar.dados.resolverAviso,'supervisor_lembrete:a:2026-11-05-9');

  // Etapa fora do supervisor: não pede data e resolve o aviso pendente.
  chamadas=[]; dialogos=[];
  F.lead('b').supervisorAvisoId='supervisor_contato:b:1';
  F.mover('b','Serviço Agendado');
  await espera();
  assert.equal(dialogos.length,0);
  const s2=chamadas.find(c=>c.acao==='salvarFunil');
  assert.equal(s2.dados.proximoContatoEm,undefined);
  assert.equal(s2.dados.resolverAviso,'supervisor_contato:b:1');

  // Entrar em Novo Lead: o aviso da data marcada segue, os outros se encerram.
  F.definir([lead('n1',{supervisorAvisoId:'supervisor_contato:n1:9'}),lead('n2',{supervisorAvisoId:'supervisor_pergunta:n2:9'})],pipes);
  for(const [id,esperado] of [['n1',undefined],['n2','supervisor_pergunta:n2:9']]){
    chamadas=[]; F.mover(id,'Novo Lead'); await espera();
    assert.equal(chamadas.find(c=>c.acao==='salvarFunil').dados.resolverAviso,esperado,id);
  }
  chamadas=[]; dialogos=[];

  // Fazer contato pelo card: etapas com mensagem aprovada e Novo Lead (28/12/2026).
  assert.equal(F.pode(lead('x')),true);
  assert.equal(F.pode(lead('x',{etapa:'Novo Lead'})),true);
  ['Serviço Agendado','Ganho','Perdido'].forEach(e=>assert.equal(F.pode(lead('x',{etapa:e})),false,e));
  assert.equal(F.pode(lead('x',{etapa:'A fazer',pipeline:'adm'})),false);

  const tent=dias=>({Tipo:'Tentativa de Contato',Em:new Date(agora-dias*DIA).toISOString()});
  const textoUrl=()=>decodeURIComponent(abertas[abertas.length-1].split('?text=')[1]);
  const abrir=o=>{
    chamadas=[]; F.definir([lead('c',o)],pipes); F.cliente('cc',{'Nome Razao Social':'MARIA lima',Telefone:'(91) 98888-7777'}); F.contato('c');
  };
  // A tentativa de antes de entrar na etapa (20 dias) não conta; as duas de depois contam.
  abrir({atividades:[tent(20),tent(5),tent(3)],supervisorAvisoId:'supervisor_lembrete:c:1'});
  assert.equal(campos['fct-texto'].value,M.mensagem('Tentativa de Contato',{nome:'Maria',vendedor:'Carla',tentativa:3}));
  assert.equal((campos['fct-tentativa'].innerHTML.match(/<option/g)||[]).length,5);
  assert.equal(campos['fct-tentativa'].value,'3');

  // Sem data: registra, limpa a data e agenda a pergunta; texto editado é o que sai.
  campos['fct-texto'].value='Oi & tudo bem?';
  campos['fct-enviarBtn'].onclick();
  assert.equal(abertas.length,1);
  assert.ok(abertas[0].startsWith('https://wa.me/5591988887777?text='));
  assert.equal(textoUrl(),'Oi & tudo bem?');
  assert.equal(campos.fContatoModal.classList.contains('hidden'),true);
  await espera();
  assert.equal(F.lead('c').atividades.length,4);
  assert.match(chamadas[0].dados.observacao,/tentativa 3\)/);
  assert.equal(chamadas[0].dados.proximoContatoEm,null);
  assert.equal(typeof chamadas[0].dados.supervisorPerguntaEm,'number');
  assert.equal(chamadas[0].dados.resolverAviso,'supervisor_lembrete:c:1');
  assert.equal(chamadas.length,1);   // tentativa e data numa gravação só
  assert.equal(leadsAvisados[leadsAvisados.length-1][1].Atividades.length,4);
  F.contato('c');
  assert.equal(campos['fct-tentativa'].value,'4');
  // Segundo envio no mesmo dia (30/12): botão travado com a hora do primeiro, e nem o clique passa.
  assert.equal(campos['fct-enviarBtn'].disabled,true);
  assert.match(campos['fct-msg'].textContent,/hoje às \d\d:\d\d/);
  chamadas=[]; campos['fct-enviarBtn'].onclick(); await espera();
  assert.equal(abertas.length,1);
  assert.equal(chamadas.length,0);
  assert.equal(F.lead('c').atividades.length,4);
  // Caixa aberta antes de outra pessoa enviar: o clique confere o lead de agora.
  abrir({});
  assert.equal(campos['fct-enviarBtn'].disabled,false);
  F.lead('c').atividades=[tent(0)];
  campos['fct-enviarBtn'].onclick(); await espera();
  assert.equal(abertas.length,1); assert.equal(chamadas.length,0);
  // Recusado na gravação: desfaz a tentativa e não mexe na data.
  abrir({proximoContatoEm:agora-DIA});
  respostaApi={ok:false,jaRegistrada:true,erro:'x'};
  campos['fct-enviarBtn'].onclick(); await espera();
  assert.deepEqual(chamadas.map(c=>c.acao),['registrarAtividadeFunil']);
  assert.equal(F.lead('c').atividades.length,0);
  assert.equal(F.lead('c').proximoContatoEm,agora-DIA);
  respostaApi={ok:true};
  abertas.length=1;
  // Inserir Atividade à mão: a tentativa repetida não entra; a conversa entra.
  abrir({atividades:[tent(0)]}); F.atividade('c');
  campos['fat-salvarBtn'].onclick(); await espera();
  assert.match(campos['fat-msg'].textContent,/hoje às/);
  assert.equal(chamadas.length,0);
  // À mão, sem data: agenda a pergunta. Com data futura: não mexe.
  abrir({}); F.atividade('c'); campos['fat-salvarBtn'].onclick(); await espera();
  assert.equal(typeof chamadas[0].dados.supervisorPerguntaEm,'number');
  assert.ok(!('moverAoEnviar' in chamadas[0].dados));
  abrir({proximoContatoEm:agora+3*DIA}); F.atividade('c'); campos['fat-salvarBtn'].onclick(); await espera();
  assert.equal(chamadas[0].dados.supervisorPerguntaEm,undefined);

  // Data futura que já estava marcada e não mudou: não mexe nela nem no aviso.
  abrir({proximoContatoEm:agora+3*DIA+12345});
  campos['fct-enviarBtn'].onclick(); await espera();
  assert.deepEqual(chamadas.map(c=>c.acao),['registrarAtividadeFunil']);
  assert.equal(F.lead('c').proximoContatoEm,agora+3*DIA+12345);
  assert.ok(!('proximoContatoEm' in chamadas[0].dados)&&!('resolverAviso' in chamadas[0].dados));

  // Data nova: grava e não agenda pergunta. Data passada ou pela metade: não envia.
  abrir({});
  Object.assign(campos['fct-proximoData'],{value:'2020-01-01'}); campos['fct-proximoHora'].value='10:00';
  const antes=abertas.length;
  campos['fct-enviarBtn'].onclick(); assert.equal(abertas.length,antes); assert.ok(campos['fct-msg'].textContent);
  campos['fct-proximoHora'].value='';
  campos['fct-enviarBtn'].onclick(); assert.equal(abertas.length,antes);
  const nova=R.camposDoMs(agora+4*DIA);
  campos['fct-proximoData'].value=nova.data; campos['fct-proximoHora'].value=nova.hora;
  campos['fct-enviarBtn'].onclick(); await espera();
  assert.equal(chamadas[0].dados.proximoContatoEm,R.msDosCampos(nova.data,nova.hora));
  assert.equal(chamadas[0].dados.supervisorPerguntaEm,null);

  // Falha ao gravar: a tentativa e a data voltam ao que eram.
  respostaApi={ok:false,erro:'x'};
  abrir({proximoContatoEm:agora-DIA});
  campos['fct-enviarBtn'].onclick(); await espera();
  assert.equal(F.lead('c').atividades.length,0);
  assert.equal(F.lead('c').proximoContatoEm,agora-DIA);
  respostaApi={ok:true};

  // Sem nome e sem telefone: texto sem buraco e envio travado.
  F.definir([lead('d')],pipes); F.contato('d');
  assert.ok(campos['fct-texto'].value.startsWith('Oi! Aqui é Carla'));
  assert.equal(campos['fct-enviarBtn'].disabled,true);

  // Novo Lead posto pelo sistema: a caixa abre com a mensagem deste cliente.
  const sis=o=>({etapa:'Novo Lead',transicoes:[{Etapa:'Negociação',Em:new Date(agora-20*DIA).toISOString()},Object.assign({Etapa:'Novo Lead',Em:new Date(agora-DIA).toISOString(),Origem:'sistema',De:'Negociação'},o)]});
  abrir(Object.assign(sis(),{mensagemContato:'Oi, Maria! Aqui é {vendedor}, da Solar Green. E a usina?',atividades:[tent(15)]}));
  assert.equal(campos['fct-texto'].value,'Oi, Maria! Aqui é Carla, da Solar Green. E a usina?');
  assert.equal(campos['fct-tentativa'].value,'0');
  assert.match(campos['fct-tentativa'].innerHTML,/^<option value="0">Mensagem deste cliente/);
  campos['fct-tentativa'].value='1'; campos['fct-tentativa'].onchange();
  assert.equal(campos['fct-texto'].value,M.mensagem('Negociação',{nome:'Maria',vendedor:'Carla',tentativa:1}));
  campos['fct-tentativa'].value='0'; campos['fct-tentativa'].onchange();
  campos['fct-enviarBtn'].onclick(); await espera();
  assert.equal(textoUrl(),'Oi, Maria! Aqui é Carla, da Solar Green. E a usina?');
  assert.equal(chamadas[0].dados.observacao,'Mensagem deste cliente (tentativa 2) aberta no WhatsApp pelo card.');
  assert.equal(typeof chamadas[0].dados.supervisorPerguntaEm,'number');
  // Primeira mensagem em Novo Lead (30/12): o card vai para Tentativa de Contato na mesma gravação.
  assert.deepEqual(JSON.parse(JSON.stringify(chamadas[0].dados.moverAoEnviar)),{de:'Novo Lead',para:'Tentativa de Contato'});
  assert.equal(chamadas.length,1);
  assert.equal(F.lead('c').etapa,'Tentativa de Contato');
  assert.equal(F.lead('c').diasNaEtapa,0);
  assert.equal(F.lead('c').transicoes[F.lead('c').transicoes.length-1].Etapa,'Tentativa de Contato');
  assert.equal(F.lead('c').etapasPassadas.indexOf('Tentativa de Contato')!==-1,true);
  // A que saiu foi a 1ª da etapa nova: a próxima é a 2ª.
  F.contato('c');
  assert.equal(campos['fct-tentativa'].value,'2');
  assert.equal(campos['fct-texto'].value,M.mensagem('Tentativa de Contato',{nome:'Maria',vendedor:'Carla',tentativa:2}));
  // Gravação recusada: volta para Novo Lead como estava.
  respostaApi={ok:false,erro:'x'};
  abrir(Object.assign(sis(),{mensagemContato:'Oi!'}));
  campos['fct-enviarBtn'].onclick(); await espera();
  assert.equal(F.lead('c').etapa,'Novo Lead');
  assert.equal(F.lead('c').transicoes.length,2);
  assert.equal(F.lead('c').etapasPassadas.length,0);
  respostaApi={ok:true};
  // Só essas duas etapas: em Negociação o card fica onde está.
  abrir({etapa:'Negociação',transicoes:[{Etapa:'Negociação',Em:new Date(agora-DIA).toISOString()}]});
  campos['fct-enviarBtn'].onclick(); await espera();
  assert.equal(F.lead('c').etapa,'Negociação');
  assert.ok(!('moverAoEnviar' in chamadas[0].dados));

  // Novo Lead sem mensagem própria nem etapa anterior: caixa vazia, nada sai sem texto.
  abrir({etapa:'Novo Lead',transicoes:[{Etapa:'Novo Lead',Em:new Date(agora-DIA).toISOString()}]});
  assert.equal(campos['fct-texto'].value,'');
  assert.match(campos['fct-tentativa'].innerHTML,/^<option value="0">Texto livre<\/option>$/);
  const n0=abertas.length; campos['fct-enviarBtn'].onclick(); assert.equal(abertas.length,n0);
  campos['fct-texto'].value='Oi, Maria!'; campos['fct-enviarBtn'].onclick(); await espera();
  assert.equal(chamadas[0].dados.observacao,'Mensagem escrita na hora (tentativa 1) aberta no WhatsApp pelo card.');

  console.log('funil-supervisor: ok');
})().catch(e=>{ console.error(e); process.exit(1); });
