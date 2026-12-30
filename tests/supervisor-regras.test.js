// Supervisor de vendas: hora de Belém, etapas fora, pergunta de 1h30 e lote das
// 17h30, lembrete das 9h, cor do prazo com a Tentativa, fila de 25 dividida
// entre etapas, validade dos avisos, mensagens por etapa e a cópia no Apps Script.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const R=require('../js/supervisor-regras.js');
const M=require('../js/supervisor-mensagens.js');

const B=(a,m,d,h,mi)=>R.msBelem(a,m,d,h,mi);   // hora de Belém
const MIN=60000, HORA=60*MIN, DIA=24*HORA;
// 05/11/2026 é quinta; 06 sexta; 07 sábado; 09 segunda.

// ── Hora de Belém ──
assert.equal(B(2026,11,5,9,0),Date.UTC(2026,10,5,12,0));
assert.deepEqual(R.partes(Date.UTC(2026,10,6,2,30)),{ano:2026,mes:11,dia:5,hora:23,minuto:30,semana:4});
assert.equal(R.chaveDia(Date.UTC(2026,10,6,2,30)),'2026-11-05');
assert.equal(R.inicioDoDia(B(2026,11,5,15,40)),B(2026,11,5,0,0));
assert.equal(R.ehDiaUtil(B(2026,11,6,10)),true);
assert.equal(R.ehDiaUtil(B(2026,11,7,10)),false);
assert.equal(R.ehDiaUtil(B(2026,11,8,10)),false);
assert.equal(R.diasEntre(B(2026,11,4,23,50),B(2026,11,5,0,10)),1);
assert.equal(R.dataTextoMs('2026-11-05'),B(2026,11,5));
assert.equal(R.dataTextoMs('05/11/2026'),B(2026,11,5));
assert.equal(R.dataTextoMs(''),null);

// ── Campos de data e hora ──
assert.equal(R.msDosCampos('2026-11-05','14:30'),B(2026,11,5,14,30));
assert.equal(R.msDosCampos('2026-11-05',''),null);
assert.equal(R.msDosCampos('','14:30'),null);
assert.equal(R.msDosCampos('2026-11-05','25:00'),null);
assert.deepEqual(R.camposDoMs(B(2026,11,5,8,5)),{data:'2026-11-05',hora:'08:05'});
assert.deepEqual(R.camposDoMs(null),{data:'',hora:''});
assert.equal(R.textoDataHora(B(2026,11,5,8,5)),'05/11/2026 às 08:05');
assert.equal(R.erroDaData(null,B(2026,11,5,9)),'Informe a data e a hora do próximo contato.');
assert.match(R.erroDaData(B(2026,11,5,8),B(2026,11,5,9)),/daqui para a frente/);
assert.equal(R.erroDaData(B(2026,11,5,9),B(2026,11,5,9)),'');

// ── Pergunta: 1h30 depois, teto 17h30, fim de semana e noite vão para o próximo dia útil ──
assert.equal(R.horarioDaPergunta(B(2026,11,5,10,0)),B(2026,11,5,11,30));
assert.equal(R.horarioDaPergunta(B(2026,11,5,16,0)),B(2026,11,5,17,30));   // cairia 17h30 em ponto
assert.equal(R.horarioDaPergunta(B(2026,11,5,16,30)),B(2026,11,5,17,30));  // cairia 18h
assert.equal(R.horarioDaPergunta(B(2026,11,5,17,30)),B(2026,11,6,17,30));  // clique às 17h30
assert.equal(R.horarioDaPergunta(B(2026,11,5,21,0)),B(2026,11,6,17,30));
assert.equal(R.horarioDaPergunta(B(2026,11,6,18,0)),B(2026,11,9,17,30));   // sexta à noite -> segunda
assert.equal(R.horarioDaPergunta(B(2026,11,7,10,0)),B(2026,11,9,17,30));   // sábado
assert.equal(R.horarioDaPergunta(B(2026,11,8,23,59)),B(2026,11,9,17,30));  // domingo
assert.equal(R.horarioDaPergunta(B(2026,11,9,0,30)),B(2026,11,9,2,0));     // madrugada de dia útil: 1h30 depois

// ── Lembrete: só 9h (era 9h/13h/16h até 08/12/2026), seg a sex, com 1 h de folga ──
assert.equal(R.horarioDoLembrete(B(2026,11,5,8,59)),null);
assert.equal(R.horarioDoLembrete(B(2026,11,5,9,0)).chave,'2026-11-05-9');
assert.equal(R.horarioDoLembrete(B(2026,11,5,9,59)).chave,'2026-11-05-9');
assert.equal(R.horarioDoLembrete(B(2026,11,5,10,0)),null);
assert.equal(R.horarioDoLembrete(B(2026,11,5,13,14)),null);
assert.equal(R.horarioDoLembrete(B(2026,11,5,16,45)),null);
assert.equal(R.horarioDoLembrete(B(2026,11,7,9,5)),null);   // sábado

// ── Pipelines e etapas fora ──
const etapas=[
  {Nome:'Novo Lead',Papel:'',Ordem:1},
  {Nome:'Tentativa de Contato',Papel:'',Ordem:2,DiasAmarelo:2,DiasVermelho:4},
  {Nome:'Retomar Contato',Papel:'',Ordem:3,DiasAmarelo:1,DiasVermelho:3},
  {Nome:'Gerar Proposta',Papel:'',Ordem:4,DiasAmarelo:'',DiasVermelho:2},
  {Nome:'Negociação',Papel:'proposta',Ordem:5,DiasAmarelo:3,DiasVermelho:7},
  {Nome:'Serviço Agendado',Papel:'proposta',Ordem:6,DiasVermelho:1},
  {Nome:'Ganho',Papel:'ganho',Ordem:7,DiasVermelho:1},
  {Nome:'Perdido',Papel:'perdido',Ordem:8,DiasVermelho:1},
  {Nome:'Desistiu',Papel:'perdido',Ordem:9,DiasVermelho:1}
];
const PIPES=[
  {IdPipeline:'adm',Nome:'Administrativo',Ordem:2,Etapas:[{Nome:'A fazer',Papel:'',DiasVermelho:1}]},
  {IdPipeline:'com',Nome:'Comercial',Ordem:1,Etapas:etapas},
  {IdPipeline:'exp',Nome:'Expansão',Ordem:3,Etapas:[{Nome:'Novo Lead',Papel:''},{Nome:'Reunião Agendada',Papel:''}]}
];
assert.equal(R.pipelineDoSupervisor(PIPES),'com');
assert.equal(R.pipelineDoSupervisor([PIPES[2]]),'exp');    // sem Comercial: o que tem Novo Lead
assert.equal(R.pipelineDoSupervisor([PIPES[0]]),'');
assert.equal(R.idPipelineDoLead('',PIPES),'com');           // card antigo sem Pipeline
['Tentativa de Contato','Retomar Contato','Gerar Proposta','Negociação'].forEach(e=>assert.equal(R.etapaNoSupervisor(e,'com',PIPES),true,e));
['Novo Lead','Serviço Agendado','Servico agendado','Ganho','Perdido','Desistiu',''].forEach(e=>assert.equal(R.etapaNoSupervisor(e,'com',PIPES),false,e));
assert.equal(R.etapaNoSupervisor('A fazer','adm',PIPES),false);
assert.equal(R.etapaNoSupervisor('Reunião Agendada','exp',PIPES),false);
assert.equal(R.etapaNoSupervisor('Tentativa de Contato','',PIPES),true);

// ── Cor do prazo: Tentativa zera só a bolinha ──
const agora=B(2026,11,5,9,30);
const lead=(o)=>Object.assign({id:'L',etapa:'Tentativa de Contato',pipeline:'com',idVendedor:'v1',transicoes:[],atividades:[],criadoMs:B(2026,10,1),proximoContatoEm:null},o);
const entrou=(etapa,ms)=>({Etapa:etapa,Em:new Date(ms).toISOString()});
const ativ=(tipo,ms)=>({Tipo:tipo,Em:new Date(ms).toISOString(),Observacao:''});

let l=lead({transicoes:[entrou('Tentativa de Contato',B(2026,10,30,10))]});
assert.equal(R.dataProcessoMs(l),B(2026,10,30,10));
assert.equal(R.situacaoDoLead(l,PIPES,agora).cor,'red');      // 6 dias, vermelho em 4
assert.equal(R.situacaoDoLead(l,PIPES,agora).atraso,2);
l=lead({transicoes:[entrou('Tentativa de Contato',B(2026,10,30,10))],atividades:[ativ('Tentativa de Contato',B(2026,11,4,15))]});
assert.equal(R.dataProcessoMs(l),B(2026,10,30,10));           // data da etapa não muda
assert.equal(R.situacaoDoLead(l,PIPES,agora).cor,'green');    // bolinha conta da tentativa
l=lead({transicoes:[entrou('Tentativa de Contato',B(2026,10,30,10))],atividades:[ativ('Ligação',B(2026,11,2,15))]});
assert.equal(R.dataProcessoMs(l),B(2026,11,2,15));            // conversa continua movendo a data
assert.equal(R.situacaoDoLead(l,PIPES,agora).cor,'yellow');
assert.equal(R.situacaoDoLead(lead({}),PIPES,agora).cor,'red');               // sem transição: conta da criação
assert.equal(R.situacaoDoLead(lead({etapa:'Gerar Proposta',transicoes:[entrou('Gerar Proposta',B(2026,11,4))]}),PIPES,agora).cor,'green');
// Qual tentativa zera: hoje 'todas'; no modo 'supervisor' só a com Origem: 'supervisor'.
assert.equal(R.TENTATIVA_ZERA_PRAZO,'todas');
const manual=ativ('Tentativa de Contato',B(2026,11,4,15)), doSup=Object.assign(ativ('Tentativa de Contato',B(2026,11,3,15)),{Origem:'supervisor'});
assert.equal(R.inicioDoPrazoMs(B(2026,10,30),[manual]),B(2026,11,4,15));
assert.equal(R.inicioDoPrazoMs(B(2026,10,30),[manual],'supervisor'),B(2026,10,30));
assert.equal(R.inicioDoPrazoMs(B(2026,10,30),[manual,doSup],'supervisor'),B(2026,11,3,15));
assert.equal(R.tentativaZeraPrazo({Tipo:'Ligação',Origem:'supervisor'}),false);
assert.equal(R.tentativaZeraPrazo({Tipo:'Tentativa de Contato'},'supervisor'),false);
assert.equal(R.corDoPrazo(0,{DiasAmarelo:0,DiasVermelho:''}),'yellow');
assert.equal(R.corDoPrazo(99,{DiasAmarelo:'',DiasVermelho:''}),'green');
assert.equal(R.corDoPrazo(99,null),'green');

// ── Data do próximo contato ──
assert.equal(R.temDataValida(B(2026,11,5,8,0),agora),true);   // hoje, mesmo já passada a hora
assert.equal(R.temDataValida(B(2026,11,4,17,0),agora),false); // ontem: vale como sem data
assert.equal(R.temDataValida(null,agora),false);
assert.equal(R.contatoNaHora(lead({proximoContatoEm:B(2026,11,5,9,40)}),PIPES,agora,15*MIN),true);
assert.equal(R.contatoNaHora(lead({proximoContatoEm:B(2026,11,5,9,50)}),PIPES,agora,15*MIN),false);
assert.equal(R.contatoNaHora(lead({proximoContatoEm:B(2026,11,4,9,0)}),PIPES,agora,15*MIN),false);
assert.equal(R.contatoNaHora(lead({etapa:'Perdido',proximoContatoEm:B(2026,11,5,9,0)}),PIPES,agora,0),false);

// ── Fila: todos os vencidos de cada vendedor ativo, de todas as etapas, o mais vermelho primeiro ──
function vermelhos(v,etapa,n,diasBase,prefixo){
  return Array.from({length:n},(_,i)=>lead({id:prefixo+String(i).padStart(2,'0'),idVendedor:v,etapa:etapa,
    transicoes:[entrou(etapa,agora-(diasBase+i)*DIA)]}));
}
const base=[].concat(
  vermelhos('v1','Tentativa de Contato',30,5,'t'),  // atraso 1..30
  vermelhos('v1','Negociação',3,8,'n'),             // atraso 1..3
  vermelhos('v1','Gerar Proposta',2,40,'g'),        // atraso 38..39, o mais vermelho de todos
  vermelhos('v2','Retomar Contato',4,3,'r'),
  vermelhos('inativo','Tentativa de Contato',5,5,'x'),
  [lead({id:'comdata',idVendedor:'v1',transicoes:[entrou('Tentativa de Contato',agora-20*DIA)],proximoContatoEm:B(2026,11,6,10)})],
  [lead({id:'datavelha',idVendedor:'v1',transicoes:[entrou('Tentativa de Contato',agora-60*DIA)],proximoContatoEm:B(2026,11,3,10)})],
  [lead({id:'agendado',idVendedor:'v1',etapa:'Serviço Agendado',transicoes:[entrou('Serviço Agendado',agora-60*DIA)]})],
  [lead({id:'verde',idVendedor:'v1',transicoes:[entrou('Tentativa de Contato',agora-60*DIA)],atividades:[ativ('Tentativa de Contato',agora-HORA)]})]
);
const fila=R.montarFila(base,PIPES,['v1','v2'],agora,25);
assert.deepEqual(Object.keys(fila).sort(),['v1','v2']);
assert.equal(fila.v1.length,25);
// Sem limite informado entra todo mundo (30/12/2026): 30 de Tentativa, 3 de Negociação, 2 de Gerar Proposta e a data velha.
assert.equal(R.montarFila(base,PIPES,['v1'],agora).v1.length,36);
// rodada 1: Tentativa (datavelha, atraso 56), Gerar Proposta (39), Negociação (3); rodada 2 idem.
assert.deepEqual(fila.v1.slice(0,6),['datavelha','g01','n02','t29','g00','n01']);
assert.ok(fila.v1.indexOf('n02')!==-1&&fila.v1.indexOf('n00')!==-1);  // as 3 da Negociação entram
assert.ok(fila.v1.indexOf('g00')!==-1);
assert.equal(fila.v1.indexOf('comdata'),-1);
assert.equal(fila.v1.indexOf('agendado'),-1);
assert.equal(fila.v1.indexOf('verde'),-1);
assert.equal(fila.v1.filter(id=>id[0]==='t'||id==='datavelha').length,20);   // o resto da cota vai para a Tentativa
assert.deepEqual(fila.v2,['r03','r02','r01','r00']);  // r00: 3 dias, vermelho a partir de 3
assert.equal(R.montarFila(base,PIPES,['v1'],agora,3).v1.length,3);
const comPergunta=base.map(x=>x.id==='datavelha'?Object.assign({},x,{avisoId:'supervisor_pergunta:datavelha:1'}):x);
assert.equal(R.montarFila(comPergunta,PIPES,['v1'],agora).v1[0],'datavelha');   // pergunta sem resposta não tira da lista (15/12)
assert.deepEqual(R.montarFila([],PIPES,['v1'],agora),{});

// ── O que cobrar (30/12/2026) ──
{
  const verde=[entrou('Negociação',agora-DIA)], p=o=>R.pendenciaDoLead(lead(Object.assign({etapa:'Negociação',transicoes:verde},o)),PIPES,agora);
  const ontem=B(2026,11,4,15), perg='supervisor_pergunta:L:1';
  assert.equal(p({}),'');                                                                    // no prazo e nunca perguntado
  assert.equal(p({proximoContatoEm:ontem}),'retorno');                                       // combinado que passou, mesmo no prazo da etapa
  assert.equal(p({proximoContatoEm:ontem,atividades:[ativ('Ligação',B(2026,11,3,10))]}),'retorno'); // falou antes do combinado
  assert.equal(p({proximoContatoEm:ontem,atividades:[ativ('Ligação',B(2026,11,4,16))]}),'semData'); // falou e não marcou a próxima
  assert.equal(p({avisoId:perg}),'semData');                                                 // pergunta sem resposta
  const script={Etapa:'Negociação',Em:new Date(B(2026,11,4,16)).toISOString(),Origem:'sistema',De:'Retomar Contato'};
  assert.equal(p({avisoId:perg,transicoes:[script]}),'');                                    // pergunta anterior ao script não cobra
  assert.equal(p({avisoId:'supervisor_pergunta:L:'+B(2026,11,4,17,30),transicoes:[script]}),'semData');
  assert.equal(p({avisoId:'supervisor_pergunta:L:2026-11-05-9',transicoes:[script]}),'semData');
  assert.equal(p({avisoId:perg,proximoContatoEm:B(2026,11,9,10)}),'');                       // marcou: para de cobrar
  assert.equal(p({avisoId:perg,transicoes:[entrou('Negociação',agora-30*DIA)]}),'vermelho'); // prazo vencido vem antes
  const novo=o=>p(Object.assign({etapa:'Novo Lead',transicoes:[entrou('Novo Lead',agora-90*DIA)]},o));
  assert.equal(novo({}),'');                                                                 // Novo Lead segue fora dos prazos
  assert.equal(novo({proximoContatoEm:ontem}),'retorno');
  assert.equal(p({etapa:'Perdido',proximoContatoEm:ontem,transicoes:[entrou('Perdido',ontem)]}),'');
  // Gestão é cobrada pelo combinado, não pelo prazo da etapa.
  const dono=[lead({id:'g1',idVendedor:'ceo',etapa:'Negociação',transicoes:verde,proximoContatoEm:ontem}),lead({id:'g2',idVendedor:'ceo',transicoes:[entrou('Tentativa de Contato',agora-60*DIA)]})];
  assert.deepEqual(R.montarFila(dono,PIPES,['v1'],agora,0,['ceo']),{ceo:['g1']});
  assert.deepEqual(R.montarFila(dono,PIPES,['v1'],agora),{});
  const l=lead({etapa:'Negociação',transicoes:verde,proximoContatoEm:ontem}), id=R.idAviso(R.TIPOS_AVISO.lembrete,'L','2026-11-05-9');
  assert.equal(R.avisoAindaVale(id,l,PIPES,agora),true);
  assert.equal(R.avisoAindaVale(id,Object.assign({},l,{proximoContatoEm:B(2026,11,9,10)}),PIPES,agora),false);
  assert.equal(R.textoDoAviso(R.TIPOS_AVISO.lembrete,{nome:'MARIA LIMA',etapa:'Negociação',temTelefone:true,motivo:'retorno',combinadoEm:ontem}).titulo,'Você não falou com Maria');
  assert.match(R.textoDoAviso(R.TIPOS_AVISO.lembrete,{nome:'Maria',motivo:'retorno',combinadoEm:ontem,temTelefone:true}).corpo,/04\/11\/2026 às 15:00/);
  assert.equal(R.textoDoAviso(R.TIPOS_AVISO.pergunta,{nome:'Maria',motivo:'semData'}).titulo,'Você não marcou a próxima data de Maria');
}

// ── Avisos: id, validade e texto ──
const T=R.TIPOS_AVISO;
assert.equal(R.idAviso(T.contato,'ab12cd34',1762344000000),'supervisor_contato:ab12cd34:1762344000000');
assert.deepEqual(R.lerIdAviso('supervisor_lembrete:ab12cd34:2026-11-05-9'),{tipo:'supervisor_lembrete',idLead:'ab12cd34',chave:'2026-11-05-9'});
assert.equal(R.lerIdAviso('cobranca:x'),null);
const marcado=B(2026,11,5,9,0);
const lc=lead({transicoes:[entrou('Tentativa de Contato',agora-DIA)],proximoContatoEm:marcado});
assert.equal(R.avisoAindaVale(R.idAviso(T.contato,'L',marcado),lc,PIPES,agora),true);
assert.equal(R.avisoAindaVale(R.idAviso(T.contato,'L',marcado-HORA),lc,PIPES,agora),false);           // remarcado
assert.equal(R.avisoAindaVale(R.idAviso(T.contato,'L',marcado),Object.assign({},lc,{etapa:'Ganho'}),PIPES,agora),false);
assert.equal(R.avisoAindaVale(R.idAviso(T.pergunta,'L',1),Object.assign({},lc,{proximoContatoEm:null}),PIPES,agora),true);
assert.equal(R.avisoAindaVale(R.idAviso(T.pergunta,'L',1),lc,PIPES,agora),false);                     // já marcou a data
const lv=lead({transicoes:[entrou('Tentativa de Contato',agora-10*DIA)]});
assert.equal(R.avisoAindaVale(R.idAviso(T.lembrete,'L','2026-11-05-9'),lv,PIPES,agora),true);
assert.equal(R.avisoAindaVale(R.idAviso(T.lembrete,'L','2026-11-04-16'),lv,PIPES,agora),false);       // de ontem
assert.equal(R.avisoAindaVale(R.idAviso(T.lembrete,'L','2026-11-05-9'),Object.assign({},lv,{atividades:[ativ('Tentativa de Contato',agora-MIN)]}),PIPES,agora),false); // enviou
assert.equal(R.avisoAindaVale(R.idAviso(T.lembrete,'L','2026-11-05-9'),Object.assign({},lv,{proximoContatoEm:B(2026,11,6,9)}),PIPES,agora),false); // pôs data
assert.equal(R.avisoAindaVale(R.idAviso(T.lembrete,'L','2026-11-05-9'),null,PIPES,agora),false);       // lead excluído

// ── Lista só às 9h, seg a sex, com todas as etapas do supervisor ──
assert.equal(R.horarioDoLembrete(B(2026,12,23,9,10)).chave,'2026-12-23-9');
assert.equal(R.horarioDoLembrete(B(2026,12,23,13,10)),null);                // 13h e 16h não voltam
assert.equal(R.horarioDoLembrete(B(2026,12,23,16,10)),null);
{
  const dia=B(2026,12,9,9,10), vermelho=(id,etapa)=>lead({id,etapa,transicoes:[entrou(etapa,dia-10*DIA)]});
  const leadsE=[vermelho('r1','Retomar Contato'),vermelho('n1','Negociação'),vermelho('t1','Tentativa de Contato'),vermelho('g1','Gerar Proposta')];
  assert.deepEqual(R.montarFila(leadsE,PIPES,['v1'],dia).v1.slice().sort(),['g1','n1','r1','t1']);
  assert.equal(R.avisoAindaVale(R.idAviso(T.lembrete,'n1','2026-12-09-9'),leadsE[1],PIPES,dia),true);
}
assert.deepEqual(R.textoDoAviso(T.contato,{nome:'MARIA DA SILVA',etapa:'Negociação',temTelefone:true}),
  {titulo:'Falar com Maria hoje',corpo:'Negociação. A mensagem da etapa está pronta para enviar.'});
assert.match(R.textoDoAviso(T.contato,{nome:'Maria',etapa:'Negociação',temTelefone:false}).corpo,/sem telefone/);
assert.match(R.textoDoAviso(T.lembrete,{nome:'Maria',etapa:'Negociação',temTelefone:true,atrasoDias:1}).corpo,/há 1 dia\./);
assert.equal(R.textoDoAviso(T.pergunta,{nome:'Maria'}).titulo,'Qual a próxima data para falar com Maria?');
// Telefones montados por pedaços (nada de número real no repositório).
const FIM='8888'+'1000';
assert.equal(R.telefoneWa('(91) 9'+FIM.slice(0,4)+'-'+FIM.slice(4)),'55919'+FIM);
assert.equal(R.telefoneWa('91'+FIM),'55919'+FIM);   // celular sem o nono dígito
assert.equal(R.telefoneWa(''),'');

// ── Mensagens por etapa: um lugar só, aprovadas em 2026-11-05, sem valor nem emoji ──
assert.equal(M.APROVADO,true);
['Tentativa de Contato','Retomar Contato','Gerar Proposta','Negociação'].forEach(e=>assert.ok(M.POR_ETAPA[e],e));
Object.keys(M.POR_ETAPA).forEach(e=>assert.equal(R.etapaNoSupervisor(e,'com',PIPES),true,'texto para etapa fora do supervisor: '+e));
[].concat(Object.values(M.POR_ETAPA),[M.PADRAO],...Object.values(M.VARIACOES),M.PADRAO_VARIACOES).forEach(t=>{
  assert.doesNotMatch(t,/R\$|\d|gr[aá]tis|desconto|garant/i,t);
  assert.doesNotMatch(t,/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u,t);
  assert.match(t,/\{nome\}/);
});
assert.equal(M.mensagem('Negociação',{nome:'JOÃO pedro',vendedor:'marcilene rodrigues'}),
  'E aí, João? O que achou da proposta? Essa condição vale para este mês, e nos próximos os preços devem passar por um ajuste. Posso já reservar o seu serviço para esta semana?');
assert.equal(M.mensagem('Negociação',{nome:'',vendedor:'Leo'}).slice(0,7),'E aí? O');
assert.equal(M.mensagem('Etapa Nova',{nome:'Ana',vendedor:'Leo'}),M.PADRAO.replace('{nome}','Ana').replace('{vendedor}','Leo'));
assert.match(M.mensagem('Tentativa de Contato',{nome:'',vendedor:'Leo'}),/^Oi! Aqui é Leo/);

// ── Variação por tentativa (2026-12-23) ──
assert.deepEqual(Object.keys(M.VARIACOES),Object.keys(M.POR_ETAPA));
Object.keys(M.POR_ETAPA).concat('Etapa Nova').forEach(e=>{
  const t=[...Array(12)].map((_,i)=>M.mensagem(e,{nome:'Ana',vendedor:'Leo',tentativa:i+1}));
  assert.equal(t[0],M.mensagem(e,{nome:'Ana',vendedor:'Leo'}),'a primeira continua a aprovada em 05/11');
  t.forEach((x,i)=>{ assert.doesNotMatch(x,/[{}]|undefined/); if(i)assert.notEqual(x,t[i-1],e+': repetiu na tentativa '+(i+1)); });
});
{
  const em=h=>new Date(Date.UTC(2026,11,1,h)).toISOString(), at=(h,Tipo='Tentativa de Contato')=>({Tipo,Em:em(h)});
  const l={Etapa:'Negociação',Transicoes:[{Etapa:'Negociação',Em:em(1)},{Etapa:'Gerar Proposta',Em:em(3)},{Etapa:'Negociação',Em:em(5)}]};
  assert.equal(M.numeroDaTentativa(l),1);
  // Só conta a tentativa feita desde a última entrada na etapa; conversa não conta.
  assert.equal(M.numeroDaTentativa({...l,Atividades:[at(2),at(4),at(6),at(7,'Conversa no WhatsApp'),at(8)]}),3);
  assert.equal(M.numeroDaTentativa({Etapa:'Retomar Contato',Atividades:[at(2)]}),2);   // lead antigo, sem Transicoes
  assert.equal(M.numeroDaTentativa(null),1);
}

// ── Novo Lead: só a data marcada avisa (2026-12-28) ──
{
  const marcado=B(2026,11,5,9,40), sis={Etapa:'Novo Lead',Em:new Date(B(2026,11,4,20)).toISOString(),Origem:'sistema',De:'Retomar Contato'};
  const novo=lead({id:'N',etapa:'Novo Lead',transicoes:[entrou('Retomar Contato',B(2026,10,20)),sis],proximoContatoEm:marcado});
  assert.equal(R.etapaAvisaData('Novo Lead','com',PIPES),true);
  assert.equal(R.etapaAvisaData('Retomar Contato','com',PIPES),true);
  ['Serviço Agendado','Ganho','Perdido',''].forEach(e=>assert.equal(R.etapaAvisaData(e,'com',PIPES),false,e));
  assert.equal(R.etapaAvisaData('Novo Lead','adm',PIPES),false);
  assert.equal(R.contatoNaHora(novo,PIPES,agora,15*MIN),true);
  assert.equal(R.avisoAindaVale(R.idAviso(T.contato,'N',marcado),novo,PIPES,agora),true);
  // Depois do Enviar, a pergunta da próxima data mantém a cadência.
  assert.equal(R.avisoAindaVale(R.idAviso(T.pergunta,'N',1),Object.assign({},novo,{proximoContatoEm:null}),PIPES,agora),true);
  // Nunca entra na lista das 9h, nem vermelho há meses.
  const velho=lead({id:'V',etapa:'Novo Lead',transicoes:[entrou('Novo Lead',agora-90*DIA)]});
  assert.deepEqual(R.montarFila([velho,novo],PIPES,['v1'],agora),{});
  assert.equal(R.avisoAindaVale(R.idAviso(T.lembrete,'V',R.chaveDia(agora)+'-9'),velho,PIPES,agora),false);
  // O tempo na etapa conta da ação do sistema.
  assert.equal(R.dataProcessoMs(novo),B(2026,11,4,20));

  // A mensagem segue a cadência da etapa de onde o sistema tirou o lead.
  const doc={Etapa:'Novo Lead',Transicoes:novo.transicoes,Atividades:[ativ('Tentativa de Contato',B(2026,10,21)),ativ('Tentativa de Contato',B(2026,10,25))]};
  assert.equal(M.etapaDaMensagem(doc),'Retomar Contato');
  assert.equal(M.numeroDaTentativa(doc),3);
  assert.equal(M.etapaDaMensagem({Etapa:'Novo Lead',Transicoes:[entrou('Novo Lead',agora)]}),'Novo Lead');
  // Saiu de Novo Lead pelo vendedor: vale a etapa nova.
  assert.equal(M.etapaDaMensagem({Etapa:'Negociação',Transicoes:novo.transicoes.concat([entrou('Negociação',agora)])}),'Negociação');
  // Mensagem escrita para o cliente: vale até o primeiro contato depois da ação do sistema.
  {
    const T='Oi, Ana! Aqui é {vendedor}, da Solar Green. Como está a usina?', em=h=>new Date(Date.parse(sis.Em)+h*3600000).toISOString();
    const d=o=>Object.assign({Etapa:'Novo Lead',MensagemContato:T,Transicoes:[sis],Atividades:[]},o), depois=(Tipo,h)=>[{Tipo,Em:em(h)}];
    assert.equal(M.mensagemPropria(d()),T);
    assert.equal(M.mensagemPropria(d({Transicoes:[Object.assign({},sis,{De:'Novo Lead'})]})),T);
    assert.equal(M.mensagemPropria(d({MensagemContato:'  '})),'');
    assert.equal(M.mensagemPropria(d({MensagemContato:undefined})),'');
    assert.equal(M.mensagemPropria(null),'');
    assert.equal(M.mensagemPropria(d({Atividades:depois('Tentativa de Contato',-5)})),T);   // contato de antes não gasta
    ['Tentativa de Contato','Conversa no WhatsApp','Ligação'].forEach(t=>assert.equal(M.mensagemPropria(d({Atividades:depois(t,1)})),'',t));
    // Contato feito antes de o texto ser gravado não o gasta; depois, gasta.
    const grav=Date.parse(em(10));
    assert.equal(M.mensagemPropria(d({MensagemContatoEm:grav,Atividades:depois('Tentativa de Contato',1)})),T);
    assert.equal(M.mensagemPropria(d({MensagemContatoEm:grav,Atividades:depois('Tentativa de Contato',11)})),'');
    // O vendedor pode mover para Tentativa de Contato antes de mandar; nas outras etapas ela já não serve.
    const vai=e=>d({Etapa:e,Transicoes:[sis,{Etapa:e,Em:em(2)}]});
    assert.equal(M.mensagemPropria(vai('Tentativa de Contato')),T);
    assert.equal(M.mensagemPropria(vai('Negociação')),'');
    assert.equal(M.mensagemPropria(d({Transicoes:[{Etapa:'Novo Lead',Em:em(0)}]})),'');     // sem ação do sistema
    assert.equal(M.preencher(T,{nome:'Ana',vendedor:'LEONARDO lins'}),'Oi, Ana! Aqui é Leonardo, da Solar Green. Como está a usina?');
  }
  // Já estava em Novo Lead quando o sistema reiniciou: sem etapa anterior útil.
  assert.equal(M.etapaDaMensagem({Etapa:'Novo Lead',Transicoes:[Object.assign({},sis,{De:'Novo Lead'})]}),'Novo Lead');
}

// ── Apps Script: cópia literal deste arquivo na seção do supervisor ──
const gs=fs.readFileSync(path.join(__dirname,'..','legado','CODE GS.txt'),'utf8').replace(/\r\n/g,'\n');
const js=fs.readFileSync(path.join(__dirname,'..','js','supervisor-regras.js'),'utf8').replace(/\r\n/g,'\n');
const ini='// >>> cópia literal de js/supervisor-regras.js >>>\n', fim='// <<< fim da cópia de js/supervisor-regras.js <<<';
const a=gs.indexOf(ini), b=gs.indexOf(fim);
assert.ok(a!==-1&&b>a,'CODE GS.txt sem a cópia de js/supervisor-regras.js');
assert.equal(gs.slice(a+ini.length,b),js,'a cópia no CODE GS.txt divergiu de js/supervisor-regras.js: copie o arquivo de novo');

console.log('supervisor-regras: ok');
