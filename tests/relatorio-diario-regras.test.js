const assert=require('node:assert/strict');
const R=require('../js/relatorio-diario-regras.js');
const T=(a,b,c,d,e,f)=>Date.UTC(a,b,c,d,e||0,f||0);

// diaDeTexto
assert.equal(R.diaDeTexto('02/12/2026'),'2026-12-02');
assert.equal(R.diaDeTexto('2/12/2026'),'2026-12-02');
assert.equal(R.diaDeTexto('2026-12-02'),'2026-12-02');
assert.equal(R.diaDeTexto('2026-12-02T03:00:00Z'),'2026-12-02');
assert.equal(R.diaDeTexto(''),'');
assert.equal(R.diaDeTexto('lixo'),'');

// periodos
assert.deepEqual(R.periodos(T(2026,11,3,11)),{ontem:'2026-12-02',semana:{de:'2026-11-30',ate:'2026-12-06'},semanaAnterior:{de:'2026-11-23',ate:'2026-11-29'}});
assert.equal(R.periodos(T(2026,11,6,11)).semana.ate,'2026-12-06');

// servicoAgendado
const pipes=[{IdPipeline:'p1',Nome:'Comercial',Ordem:1,Etapas:[]},{IdPipeline:'p2',Nome:'Pós-venda',Ordem:2,Etapas:[]}];
const lead=(id,extra)=>Object.assign({id,idCliente:'c'+id,idVendedor:'v1',etapa:'Serviço Agendado',nome:'N'+id,pipeline:'p1',dataCriacao:'01/11/2026',transicoes:[{Etapa:'Serviço Agendado',Em:'2026-11-20T15:00:00Z'}],atividades:[]},extra||{});
const os=(id,cli,extra)=>Object.assign({IdAgendamento:id,IdCliente:cli,IdServico:'s1',Valor:400,'Status Agendamento':'Concluído','Data Inicio':'2026-11-25'},extra||{});
const venda=(id,cli,valor,extra)=>Object.assign({IdVenda:id,IdCliente:cli,IdServico:'s1',IdVendedor:'v1',DataVenda:'2026-11-26',Valor:valor},extra||{});
const hoje=new Date(2026,11,3);
const sa=(leads,ags,vds)=>R.servicoAgendado({leads,pipelines:pipes,agendamentos:ags,vendas:vds||[],clientes:[],hoje});
// concluída antes da última entrada na etapa -> semOs
let r=sa([lead('1')],[os('a','c1',{'Data Inicio':'2026-11-10'})]);
assert.equal(r.total,1); assert.equal(r.semOs.length,1); assert.equal(r.semOs[0].idLead,'1');
// concluída e Agendada -> emAgenda
r=sa([lead('1')],[os('a','c1'),os('b','c1',{'Status Agendamento':'Agendado','Data Inicio':'2026-12-10'})]);
assert.equal(r.emAgenda,1); assert.equal(r.semOs.length,0); assert.equal(r.concluidas.quitada.length+r.concluidas.semPagamento.length,0);
// sem venda -> semPagamento; venda que cobre -> quitada; valor 0 -> semValor; diferença -> aConferir
r=sa([lead('1')],[os('a','c1')]); assert.equal(r.concluidas.semPagamento.length,1);
r=sa([lead('1')],[os('a','c1')],[venda('x','c1',400,{OsVinculadas:['a']})]); assert.equal(r.concluidas.quitada.length,1);
r=sa([lead('1')],[os('a','c1',{Valor:0})]); assert.equal(r.concluidas.semValor.length,1);
r=sa([lead('1')],[os('a','c1')],[venda('x','c1',370,{OsVinculadas:['a']})]); assert.equal(r.concluidas.aConferir.length,1);
// cancelada é ignorada; sem OS nenhuma -> semOs
r=sa([lead('1')],[os('a','c1',{'Status Agendamento':'Cancelado'})]); assert.equal(r.semOs.length,1);
// fora do Comercial ou em outra etapa não entra; pipeline vazio cai no primeiro
r=sa([lead('1',{pipeline:'p2'}),lead('2',{etapa:'Negociação'}),lead('3',{pipeline:''})],[]);
assert.equal(r.total,1); assert.equal(r.semOs[0].idLead,'3');
// sem transição usa a criação do lead; OS antes da criação não vale
r=sa([lead('1',{transicoes:[],dataCriacao:'20/11/2026'})],[os('a','c1',{'Data Inicio':'2026-11-10'})]); assert.equal(r.semOs.length,1);
// OS do mesmo dia da entrada vale
r=sa([lead('1')],[os('a','c1',{'Data Inicio':'20/11/2026'})]); assert.equal(r.concluidas.semPagamento.length,1);

// conversas
const vend=[{IdVendedor:'v1',Nome:'Ana',Tipo:'Vendedor'},{IdVendedor:'v2',Nome:'Bia',Tipo:'Vendedor'},{IdVendedor:'t1',Nome:'Téc',Tipo:'tecnico'},{IdVendedor:'t2',Nome:'Téc2',Tipo:'Técnico'}];
const lig=(id,idV,em)=>({id,idVendedor:idV,transicoes:[],atividades:[{Tipo:'Ligação',Em:em}]});
const ont='2026-12-02';
let cv=R.conversas({leads:[lig('L1','v1','2026-12-02T15:00:00Z'),lig('L2','t1','2026-12-02T15:00:00Z'),lig('L3','t2','2026-12-02T15:00:00Z'),lig('L4','zz','2026-12-02T15:00:00Z')],notificacoes:[],vendedores:vend,ontem:ont});
assert.deepEqual(cv.map(c=>c.idVendedor),['v1','zz']); assert.equal(cv[1].nome,'');
const notif=(tipo,lead,ms,para)=>({_id:tipo+':'+lead+':k',tipo,para,enviarEmMs:ms});
cv=R.conversas({leads:[lig('L1','v1','2026-12-02T15:00:00Z')],notificacoes:[notif('supervisor_contato','L1',T(2026,11,2,13),['v1']),notif('supervisor_pergunta','L1',T(2026,11,2,13),['v1'])],vendedores:vend,ontem:ont});
assert.deepEqual([cv[0].clientes,cv[0].lembretes,cv[0].lembretesComConversa],[1,1,1]);
// lembrete sem conversa, lembrete em 23:59:59 conta, em 00:00:00 de hoje não; só lembrete aparece
cv=R.conversas({leads:[],notificacoes:[notif('supervisor_lembrete','L9',T(2026,11,3,2,59,59),['v2']),notif('supervisor_lembrete','L9',T(2026,11,3,3,0,0),['v2'])],vendedores:vend,ontem:ont});
assert.deepEqual([cv.length,cv[0].idVendedor,cv[0].lembretes,cv[0].lembretesComConversa],[1,'v2',1,0]);
// ordem decrescente por clientes
cv=R.conversas({leads:[lig('A','v1','2026-12-02T15:00:00Z'),lig('B','v2','2026-12-02T15:00:00Z'),lig('C','v2','2026-12-02T16:00:00Z')],notificacoes:[],vendedores:vend,ontem:ont});
assert.deepEqual(cv.map(c=>c.idVendedor),['v2','v1']);

// blackSemVenda
const BM='black_plantao_solar_2026_11';
const disp=(extra)=>Object.assign({modelo:BM,idOportunidade:'L1',enviadoEm:T(2026,10,30,15),respondeuEm:T(2026,11,1,15)},extra||{});
const lb=(extra)=>Object.assign({id:'L1',idCliente:'c1',idVendedor:'v1',etapa:'Negociação',nome:'Z'},extra||{});
const bs=(ds,ls,vs)=>R.blackSemVenda({disparos:ds,leads:ls||[lb()],vendas:vs||[],etapasGanho:['Ganho']});
let b=bs([disp()]);
assert.deepEqual(b,[{idLead:'L1',idCliente:'c1',nome:'Z',idVendedor:'v1',etapa:'Negociação',interagiuEm:'2026-12-01'}]);
assert.equal(bs([disp()],[lb()],[{IdCliente:'c1',DataVenda:'05/12/2026'}]).length,0);
assert.equal(bs([disp()],[lb()],[{IdCliente:'c1',DataVenda:'2026-11-30'}]).length,0); // mesmo dia do disparo conta
assert.equal(bs([disp()],[lb()],[{IdCliente:'c1',DataVenda:'2026-11-29'}]).length,1); // antes do disparo não
assert.equal(bs([disp({respondeuEm:undefined})]).length,0);
assert.equal(bs([disp({modelo:'cobranca_x'})]).length,0);
assert.equal(bs([disp({idOportunidade:''})]).length,0);
assert.equal(bs([disp()],[lb({etapa:'Ganho'})]).length,0);
assert.equal(bs([disp({respondeuEm:0,tocouEm:T(2026,11,1,15)})]).length,1);
assert.equal(bs([disp(),disp({modelo:'black_plantao_solar_img_2026_11'})]).length,1);
// 23:30 de Belém = 02:30 UTC do dia seguinte
assert.equal(bs([disp({respondeuEm:T(2026,11,2,2,30)})])[0].interagiuEm,'2026-12-01');

// campos de tempo ausentes não derrubam
assert.deepEqual(R.conversas({leads:[],notificacoes:[{_id:'supervisor_contato:L1:k',tipo:'supervisor_contato',para:['v1']}],vendedores:vend,ontem:ont}),[]);
assert.equal(bs([disp({enviadoEm:undefined,criadoEm:undefined})]).length,0);
assert.equal(bs([disp({enviadoEm:undefined,criadoEm:T(2026,10,30,15)})]).length,1);

// vendasDoDia
let vd=R.vendasDoDia({ontem:ont,vendas:[{IdVenda:'1',IdCliente:'c1',IdVendedor:'v1',DataVenda:'02/12/2026',Valor:'1.000,50'},{IdVenda:'2',IdCliente:'c2',IdVendedor:'v1',DataVenda:'2026-12-02',Valor:500},{IdVenda:'3',IdCliente:'da6dbd89',IdVendedor:'v2',DataVenda:'02/12/2026',Valor:900},{IdVenda:'4',IdCliente:'c3',IdVendedor:'v2',DataVenda:'03/12/2026',Valor:10}]});
assert.deepEqual(vd,{quantidade:2,valor:1500.5,porVendedor:{v1:{quantidade:2,valor:1500.5}}});

// propostasDoDia
const lp=(id,em,extra)=>Object.assign({id,idCliente:'c'+id,idVendedor:'v1',transicoes:[{Etapa:'Serviço Agendado',Em:em}],atividades:[]},extra||{});
assert.deepEqual(R.propostasDoDia({ontem:ont,leads:[lp('1','2026-12-02T15:00:00Z')]}),{quantidade:1,porVendedor:{v1:1}});
assert.equal(R.propostasDoDia({ontem:ont,leads:[lp('1','2026-12-03T02:59:59Z')]}).quantidade,1);
assert.equal(R.propostasDoDia({ontem:ont,leads:[lp('1','2026-12-03T03:00:00Z')]}).quantidade,0);
assert.equal(R.propostasDoDia({ontem:ont,leads:[lp('1','2026-12-02T15:00:00Z',{idCliente:'da6dbd89'})]}).quantidade,0);

console.log('relatorio-diario-regras: ok');
