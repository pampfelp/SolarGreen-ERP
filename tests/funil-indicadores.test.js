// Aba Indicadores do Funil: o que conta como feito e como falta, em cada dia.
const assert=require('node:assert/strict');
const I=require('../js/funil-indicadores-regras.js');
const S=require('../js/supervisor-regras.js');

const pipes=[
  {IdPipeline:'com',Nome:'Comercial',Ordem:1,Etapas:[
    {Nome:'Novo Lead',Papel:''},{Nome:'Tentativa de Contato',Papel:'',DiasVermelho:4},{Nome:'Gerar Proposta',Papel:'',DiasVermelho:30},
    {Nome:'Negociação',Papel:'proposta',DiasVermelho:7},{Nome:'Serviço Agendado',Papel:'proposta'},{Nome:'Ganho',Papel:'ganho'},{Nome:'Perdido',Papel:'perdido'}]},
  {IdPipeline:'adm',Nome:'Administrativo',Ordem:2,Etapas:[{Nome:'A fazer',Papel:''}]}
];
const vendedores=[{IdVendedor:'v1',Tipo:'Vendedor',Status:'Ativo'},{IdVendedor:'v2',Tipo:'Vendedor',Status:'Inativo'},{IdVendedor:'g',Tipo:'Gestor',Status:'Ativo'}];
const em=(dia,h,m)=>S.msBelem(2026,12,dia,h||0,m||0);
const iso=(dia,h,m)=>new Date(em(dia,h,m)).toISOString();
const agora=em(30,15); // quarta, 30/12/2026
let n=0;
function lead(o){ n++; return Object.assign({id:'l'+n,idCliente:'c'+n,idVendedor:'v1',nome:'Cliente '+n,etapa:'Tentativa de Contato',pipeline:'com',
  transicoes:[{Etapa:(o&&o.etapa)||'Tentativa de Contato',Em:iso(29,9)}],atividades:[],criadoMs:em(1),proximoContatoEm:null,avisoId:'',datasMarcadas:[]},o); }
const calc=(o)=>I.calcular(Object.assign({leads:[],pipelines:pipes,vendedores,vendas:[],agendamentos:[],dono:()=>'v1',dia:'2026-12-30',agoraMs:agora},o));
const ids=(itens,k,feito)=>itens.filter(i=>i.k===k&&i.feito===feito).map(i=>i.idLead||i.idCliente);
const tentativa=(...a)=>({Tipo:'Tentativa de Contato',Em:iso(...a)}), zap=(...a)=>({Tipo:'Conversa no WhatsApp',Em:iso(...a)});

// Tentativa: uma por cliente por dia, mesmo com duplicata antiga; hora da primeira.
let a=lead({atividades:[tentativa(30,10,5),tentativa(30,9,2)]}), r=calc({leads:[a]});
assert.deepEqual(ids(r,'tent',true),[a.id]);
assert.equal(r.find(i=>i.k==='tent').hora,'09:02');
assert.deepEqual(ids(r,'conv',false),[a.id],'tentou e não conversou');
assert.deepEqual(ids(r,'data',false),[a.id],'falou hoje e ficou sem data');
assert.deepEqual(ids(r,'tent',false),[]);

// Data para a frente tira da falta de data; a que já passou hoje, não.
a=lead({atividades:[zap(30,10)],proximoContatoEm:em(31,9)});
let b=lead({atividades:[zap(30,10)],proximoContatoEm:em(30,9)});
r=calc({leads:[a,b]});
assert.deepEqual(ids(r,'data',false),[b.id]);
assert.deepEqual(ids(r,'conv',true),[a.id,b.id]);
assert.deepEqual(ids(r,'conv',false),[]);

// Falta falar: combinado de hoje (por hora), combinado perdido e vermelho; igual à lista das 9h.
const tarde=lead({proximoContatoEm:em(30,17)}), cedo=lead({proximoContatoEm:em(30,8)});
const perdido=lead({proximoContatoEm:em(28,9)}), vermelho=lead({transicoes:[{Etapa:'Tentativa de Contato',Em:iso(10)}]});
const semData=lead({proximoContatoEm:em(28,9),atividades:[zap(28,10)]}), amanha=lead({proximoContatoEm:em(31,9)});
const inativo=lead({idVendedor:'v2',proximoContatoEm:em(30,8)}), criado=lead({transicoes:[],criadoMs:em(1)});
const todos=[tarde,cedo,perdido,vermelho,semData,amanha,inativo,criado];
r=calc({leads:todos});
assert.deepEqual(ids(r,'tent',false).slice(0,2),[cedo.id,tarde.id]);
assert.deepEqual(ids(r,'tent',false).slice(2).sort(),[perdido.id,vermelho.id,criado.id].sort(),'sem transição, o prazo conta da criação');
assert.deepEqual(ids(r,'data',false),[semData.id]);
const fila=S.montarFila(todos,pipes,['v1'],agora,0,['g']).v1;
assert.deepEqual(ids(r,'tent',false).slice(2).concat(ids(r,'data',false)).sort(),fila.slice().sort());

// Gestão: cobrada pelo combinado, não pelo prazo da etapa.
r=calc({leads:[lead({idVendedor:'g',transicoes:[{Etapa:'Tentativa de Contato',Em:iso(1)}]})]});
assert.deepEqual(ids(r,'tent',false),[]);

// Pergunta das 17h30 sem resposta cobra pelo avisoId.
a=lead({avisoId:'supervisor_pergunta:x:'+em(29,17,30),atividades:[tentativa(29,10)]});
assert.deepEqual(ids(calc({leads:[a]}),'data',false),[a.id]);

// Proposta, venda e outro pipeline.
const neg=lead({etapa:'Negociação',transicoes:[{Etapa:'Negociação',Em:iso(30,11,20)}],proximoContatoEm:em(31,9)});
const gerar=lead({etapa:'Gerar Proposta',proximoContatoEm:em(31,9)});
const agendado=lead({etapa:'Serviço Agendado'}), script=lead({etapa:'Negociação',transicoes:[{Etapa:'Negociação',Em:iso(30,8),Origem:'sistema'}],proximoContatoEm:em(31,9)});
const adm=lead({pipeline:'adm',etapa:'A fazer',transicoes:[{Etapa:'A fazer',Em:iso(30,9)}],atividades:[tentativa(30,9)]});
r=calc({leads:[neg,gerar,agendado,script,adm]});
assert.deepEqual(ids(r,'prop',true),[neg.id],'movido por script não conta');
assert.equal(r.find(i=>i.k==='prop'&&i.feito).hora,'11:20');
assert.deepEqual(ids(r,'prop',false),[gerar.id]);
assert.deepEqual(ids(r,'venda',false),[neg.id,script.id],'Serviço Agendado já vendeu');
assert.ok(!r.some(i=>i.idLead===adm.id),'só o Comercial');
r=calc({leads:[neg],vendas:[{idVenda:'x',idCliente:neg.idCliente,idVendedor:'v1',nome:'N',dia:'2026-12-30'}]});
assert.deepEqual(ids(r,'venda',false),[],'comprou e o card não andou');
assert.deepEqual(ids(r,'venda',true),[neg.id]);

// OS: criada no dia, fora cancelada; vira o dia em Belém, não em UTC; dono null some.
const os=(o)=>Object.assign({IdAgendamento:'o',IdCliente:'z',NomeCliente:'Zeca','Status Agendamento':'Agendado','Data Inicio':'2027-01-05',DataCriacao:iso(30,23,30)},o);
r=calc({agendamentos:[os(),os({IdCliente:'y','Status Agendamento':'Cancelado'}),os({IdCliente:'w',DataCriacao:iso(29,23,59)}),os({IdCliente:'velha',DataCriacao:undefined})]});
assert.deepEqual(ids(r,'ag',true),['z']);
assert.equal(r[0].nome,'Zeca'); assert.equal(r[0].hora,'23:30'); assert.equal(r[0].idLead,'');
assert.deepEqual(calc({agendamentos:[os()],dono:()=>null}),[]);

// Vendido e sem OS: últimos 30 dias, uma vez por cliente, sem OS ligada nem próxima.
const v=(idCliente,dia,o)=>Object.assign({idVenda:idCliente+dia,idCliente,idVendedor:'v1',nome:idCliente,dia},o);
const vendas=[v('s','2026-12-20'),v('s','2026-12-22'),v('velha','2026-11-20'),v('ligada','2026-12-20',{os:['o1']}),v('com','2026-12-20'),v('antes','2026-12-20'),v('canc','2026-12-20')];
const ags=[os({IdCliente:'com',DataCriacao:'20/12/2026'}),os({IdCliente:'antes',DataCriacao:undefined,'Data Inicio':'2026-12-15'}),os({IdCliente:'canc','Status Agendamento':'Cancelado'})];
assert.deepEqual(ids(calc({vendas,agendamentos:ags}),'ag',false),['s','canc']);
assert.deepEqual(ids(calc({vendas,agendamentos:null}),'ag',false),[],'OS ainda carregando: não acusa falta');

// Datas marcadas no dia, e dia passado sem nenhuma falta.
a=lead({datasMarcadas:[{Em:em(29,16),Para:em(30,9)},{Em:em(30,14),Para:em(31,9)}],proximoContatoEm:em(31,9),atividades:[tentativa(29,10)]});
assert.deepEqual(ids(calc({leads:[a]}),'data',true),[a.id]);
r=calc({leads:[a].concat(todos),dia:'2026-12-29',vendas});
assert.deepEqual(ids(r,'data',true),[a.id]);
assert.deepEqual(ids(r,'tent',true),[a.id]);
assert.ok(r.every(i=>i.feito));

// Meia-noite em Belém: 23h59 é um dia, 0h é o outro.
a=lead({atividades:[tentativa(30,23,59)]});
assert.deepEqual(ids(calc({leads:[a],agoraMs:em(30,23,59)}),'tent',true),[a.id]);
assert.deepEqual(ids(calc({leads:[a],dia:null,agoraMs:em(31)}),'tent',true),[]);
assert.equal(I.somaDias('2026-12-31',1),'2027-01-01');
console.log('funil-indicadores: ok');
