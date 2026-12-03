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

// gastosSemana e mediaCustoPorServico
const per=R.periodos(T(2026,11,3,11)); // semana 30/11-06/12, anterior 23/11-29/11
const cus=(id,vd,valor,status,data,extra)=>Object.assign({IdCusto:id,IdVenda:vd,Descricao:'x',Valor:valor,Status:status,Data:data,Categoria:'Material'},extra||{});
const rec=(id,dia,extra)=>Object.assign({_id:id,Descricao:'r',Categoria:'Fixo',Status:'ativo',Valor:100,'Dia Vencimento':dia},extra||{});
const gs=(o)=>R.gastosSemana(Object.assign({agendamentos:[],vendas:[],clientes:[],custosVenda:[],custoRecorrente:[],periodos:per,medias:{},hoje},o));
// V1 ligada a duas OS concluídas na semana anterior; custos 300 Pago + 200 Aguardando
const duasOs=[os('A','c1'),os('B','c1')];
const v1=venda('V1','c1',800,{OsVinculadas:['A','B']});
let g=gs({agendamentos:duasOs,vendas:[v1],custosVenda:[cus('k1','V1',300,'Pago','20/11/2026'),cus('k2','V1',200,'Aguardando Pagamento','2026-12-10')]});
assert.deepEqual(g.custoOsSemanaAnterior,{os:2,total:500,pago:300,aguardando:200,estimado:0,semEstimativa:0});
assert.deepEqual([g.contasSemana.venda,g.saidaPrevista],[0,200]); // aguardando de V1 com data fora da semana ainda sai
// aguardando de V1 com Data nesta semana entra uma vez só
g=gs({agendamentos:duasOs,vendas:[v1],custosVenda:[cus('k1','V1',300,'Pago','20/11/2026'),cus('k2','V1',200,'Aguardando Pagamento','02/12/2026')]});
assert.deepEqual([g.contasSemana.venda,g.contasSemana.total,g.saidaPrevista],[200,200,200]);
// aguardando na semana que vem e pago nesta semana ficam fora das contas
g=gs({custosVenda:[cus('k3','Vx',90,'Aguardando Pagamento','07/12/2026'),cus('k4','Vx',70,'Pago','02/12/2026')]});
assert.deepEqual([g.contasSemana.venda,g.saidaPrevista],[0,0]);
// venda do cliente da6dbd89 (gaveta) com aguardando nesta semana entra
g=gs({vendas:[venda('VS','da6dbd89',0)],custosVenda:[cus('k5','VS',80,'Aguardando Pagamento','2026-12-04')]});
assert.equal(g.contasSemana.venda,80);
// média: 3 vistorias nos últimos 90 dias (120, 150, 180); a de 100 dias atrás fica fora
const vist=(id,cli,data)=>os(id,cli,{IdServico:'vist','Data Inicio':data});
const ags90=[vist('a1','c1','2026-11-20'),vist('a2','c2','2026-10-10'),vist('a3','c3','2026-09-01'),vist('a4','c4','2026-08-20')];
const vds90=[120,150,180,999].map((v,i)=>venda('W'+i,'c'+(i+1),0,{OsVinculadas:['a'+(i+1)]}));
const cs90=[120,150,180,999].map((v,i)=>cus('m'+i,'W'+i,v,'Pago','2026-11-01'));
const md=R.mediaCustoPorServico({agendamentos:ags90,vendas:vds90,clientes:[],custosVenda:cs90,ate:'2026-11-29',dias:90,hoje});
assert.deepEqual(md,{vist:{media:150,amostra:3}});
// venda com 2 OS reparte o custo igualmente só na média
assert.deepEqual(R.mediaCustoPorServico({agendamentos:duasOs,vendas:[v1],clientes:[],custosVenda:[cus('k1','V1',300,'Pago','20/11/2026')],ate:'2026-11-29',dias:90,hoje}),{s1:{media:150,amostra:2}});
// OS de vistoria sem custo lançado -> estimado pela média; serviço sem histórico -> semEstimativa
g=gs({agendamentos:[vist('p1','c9','2026-11-24'),os('p2','c8',{'Data Inicio':'2026-11-24'})],medias:md});
assert.deepEqual(g.custoOsSemanaAnterior,{os:2,total:0,pago:0,aguardando:0,estimado:150,semEstimativa:1});
assert.equal(g.saidaPrevista,150);
// venda ligada sem nenhum custo também conta como sem custo lançado
g=gs({agendamentos:[vist('p1','c9','2026-11-24')],vendas:[venda('VZ','c9',0,{OsVinculadas:['p1']})],medias:md});
assert.equal(g.custoOsSemanaAnterior.estimado,150);
// recorrente dia 31 na semana 30/11-06/12 vence 30/11; inativo não entra; dia fora da semana não entra
g=gs({custoRecorrente:[rec('r1','31'),rec('r2',31,{Status:'inativo'}),rec('r3',15)]});
assert.deepEqual([g.contasSemana.recorrente,g.contasSemana.total,g.saidaPrevista],[100,100,100]);
// semana que cruza mês e ano: 28/12/2026-03/01/2027
const per2=R.periodos(T(2026,11,31,12));
assert.deepEqual(per2.semana,{de:'2026-12-28',ate:'2027-01-03'});
g=gs({periodos:per2,custoRecorrente:[rec('a',28),rec('b',31),rec('c',1),rec('d',3),rec('e',4),rec('f',27)]});
assert.equal(g.contasSemana.recorrente,400);
// entrada: Agendado 400 + Concluído 300 com 100 pago = 600; Cancelado fora
const ent=(id,cli,extra)=>os(id,cli,Object.assign({'Data Inicio':'2026-12-02'},extra));
g=gs({agendamentos:[ent('e1','c1',{'Status Agendamento':'Agendado',Valor:400}),ent('e2','c2',{Valor:300}),ent('e3','c3',{'Status Agendamento':'Cancelado',Valor:900})],
  vendas:[venda('E2','c2',100,{OsVinculadas:['e2']})]});
assert.deepEqual([g.entradaPrevista,g.osSemValor,g.saldo],[600,0,600]);
// valor vazio -> osSemValor; valor entre 0 e 1 é "não cobrar": nem soma nem conta
g=gs({agendamentos:[ent('e1','c1',{'Status Agendamento':'Agendado',Valor:''}),ent('e2','c2',{'Status Agendamento':'Agendado',Valor:0.5})]});
assert.deepEqual([g.entradaPrevista,g.osSemValor],[0,1]);
// saldo = entrada - saída, em centavos
g=gs({agendamentos:[ent('e1','c1',{'Status Agendamento':'Agendado',Valor:400})],custosVenda:[cus('k9','Vx',100.1,'Aguardando Pagamento','2026-12-01')],custoRecorrente:[rec('r1',2,{Valor:'50,25'})]});
assert.deepEqual([g.saidaPrevista,g.saldo],[150.35,249.65]);

// montarEmail
const relVazio={periodos:per,servicoAgendado:{total:0,emAgenda:0,semOs:[],concluidas:{quitada:[],semPagamento:[],aConferir:[],semValor:[]}},
  conversas:[],black:[],gastos:{custoOsSemanaAnterior:{os:0,total:0,pago:0,aguardando:0,estimado:0,semEstimativa:0},contasSemana:{venda:0,recorrente:0,total:0},saidaPrevista:0,entradaPrevista:0,osSemValor:0,saldo:0},
  vendas:{quantidade:0,valor:0,porVendedor:{}},propostas:{quantidade:0,porVendedor:{}},nomes:{vendedores:{}}};
let em=R.montarEmail(relVazio);
assert.equal(em.assunto,'Relatório do dia - 02/12/2026 (ontem)');
const titulos=['Serviço agendado','Conversas de ontem','Black sem venda','Gastos da semana','Vendas de ontem','Propostas de ontem'];
const pos=titulos.map(t=>em.html.indexOf(t));
assert.ok(pos.every(p=>p>=0)&&pos.every((p,i)=>!i||p>pos[i-1]),'seções fora de ordem');
assert.equal(em.html.split('Nenhum').length-1,6);
assert.ok(!/<style|devendo/i.test(em.html));
// dinheiro
assert.equal(R.dinheiro(1234.5),'R$ 1.234,50');
assert.equal(R.dinheiro(-1234567.891),'-R$ 1.234.567,89');
assert.equal(R.dinheiro(0),'R$ 0,00');
assert.equal(R.dinheiro(0.004),'R$ 0,00');
// conteúdo, escape, limite e erro por seção
const itens=Array.from({length:32},(_,i)=>({idLead:'l'+i,idCliente:'c'+i,nome:'Cliente '+i,idVendedor:'v1'}));
itens[0].nome='<script>alert(1)</script> & "x"';
em=R.montarEmail(Object.assign({},relVazio,{
  servicoAgendado:{total:34,emAgenda:2,semOs:[],concluidas:{quitada:[],semPagamento:itens,aConferir:[],semValor:[]}},
  conversas:[{idVendedor:'v1',nome:'',clientes:5,lembretes:3,lembretesComConversa:2}],
  gastos:Object.assign({},relVazio.gastos,{saidaPrevista:2000,entradaPrevista:1234.5,saldo:-765.5,contasSemana:{venda:1,recorrente:2,total:3}}),
  vendas:{quantidade:2,valor:3000,porVendedor:{v1:{quantidade:2,valor:3000}}},propostas:{quantidade:1,porVendedor:{v2:1}},
  nomes:{vendedores:{v1:'Ana'}},erros:{black:'falha ao ler disparos'}}));
assert.ok(!em.html.includes('<script>')&&em.html.includes('&lt;script&gt;')&&em.html.includes('&amp;')&&em.html.includes('&quot;x&quot;'));
assert.ok(em.html.includes('Concluída, sem pagamento registrado')&&em.html.includes('Cliente 29 (Ana)')&&!em.html.includes('Cliente 30 (')&&em.html.includes('e mais 2'));
assert.ok(em.html.includes('-R$ 765,50')&&em.html.includes('R$ 1.234,50')&&em.html.includes('Sem vendedor')&&em.html.includes('Ana'));
assert.ok(em.html.includes('Não calculado: falha ao ler disparos'));

// ── Rodada da revisão final ─────────────────────────────────────────────
// 1. Status com caixa e espaço
g=gs({custoRecorrente:[rec('r1',2,{Status:'Ativo'}),rec('r2',2,{Status:' ATIVO '}),rec('r3',2,{Status:'Inativo'})]});
assert.equal(g.contasSemana.recorrente,200);
g=gs({agendamentos:duasOs,vendas:[v1],custosVenda:[cus('k1','V1',300,' Pago ','20/11/2026'),cus('k2','V1',200,'aguardando pagamento','2026-12-10')]});
assert.deepEqual([g.custoOsSemanaAnterior.pago,g.custoOsSemanaAnterior.aguardando],[300,200]);
g=gs({custosVenda:[cus('k3','Vx',90,' Aguardando Pagamento ','02/12/2026')]});
assert.equal(g.contasSemana.venda,90);

// 2. janelaOntemMs e lembretes
const BEL=(a,b,c,h,m,s)=>Date.UTC(a,b,c,h+3,m||0,s||0); // horário de Belém -> ms
const iniJ=BEL(2026,11,2,0,0,0), fimJ=BEL(2026,11,3,0,0,0);
assert.deepEqual(R.janelaOntemMs(BEL(2026,11,3,0,30)),{de:iniJ,ate:fimJ});
assert.deepEqual(R.janelaOntemMs(BEL(2026,11,3,23,30)),{de:iniJ,ate:fimJ});
assert.deepEqual(R.janelaOntemMs(BEL(2026,11,3,0,0,0)),{de:iniJ,ate:fimJ});
assert.ok(BEL(2026,11,2,23,59,59)>=iniJ&&BEL(2026,11,2,23,59,59)<fimJ); // 23:59:59 de ontem dentro
assert.ok(!(BEL(2026,11,3,0,0,0)<fimJ)); // 00:00:00 de hoje fora
const ntf=(tipo,lead,extra)=>Object.assign({_id:tipo+':'+lead+':k',tipo,para:['v2']},extra);
const cl=(ns)=>R.conversas({leads:[],notificacoes:ns,vendedores:vend,ontem:ont});
assert.equal(cl([ntf('supervisor_lembrete','L9',{criadoEmMs:BEL(2026,11,2,10)})])[0].lembretes,1); // só criadoEmMs
assert.equal(cl([ntf('supervisor_lembrete','L9',{enviarEmMs:BEL(2026,11,2,10),criadoEmMs:BEL(2026,11,1,10)})])[0].lembretes,1);
assert.deepEqual(cl([ntf('supervisor_lembrete','L9',{enviarEmMs:BEL(2026,11,3,8),criadoEmMs:BEL(2026,11,2,23,30)})]),[]);
assert.deepEqual(cl([ntf('supervisor_lembrete','L9',{enviarEmMs:0,criadoEmMs:'x'})]),[]);

// 3. "não cobrar" separado de "sem valor"
r=sa([lead('1')],[os('a','c1',{Valor:0.01})]);
assert.deepEqual([r.concluidas.naoCobrar.length,r.concluidas.semValor.length],[1,0]);
r=sa([lead('1')],[os('a','c1',{Valor:0})]);
assert.deepEqual([r.concluidas.naoCobrar.length,r.concluidas.semValor.length],[0,1]);
em=R.montarEmail(Object.assign({},relVazio,{servicoAgendado:{total:1,emAgenda:0,semOs:[],concluidas:{quitada:[],semPagamento:[],aConferir:[],semValor:[],naoCobrar:[{idLead:'l1',nome:'Fulano',idVendedor:'v1'}]}},nomes:{vendedores:{v1:'Ana'}}}));
assert.ok(em.html.indexOf('Concluída, não cobrar')>em.html.indexOf('Concluída, sem valor')&&em.html.includes('Fulano (Ana)'));

// 6. IdCliente vazio não casa com nada
r=sa([lead('1',{idCliente:''})],[os('a','',{})]);
assert.deepEqual([r.total,r.semOs.length,r.concluidas.semPagamento.length],[1,1,0]);
r=sa([lead('1',{idCliente:undefined})],[os('a',undefined,{})]);
assert.equal(r.semOs.length,1);
assert.equal(bs([disp()],[lb({idCliente:''})],[{IdCliente:'',DataVenda:'05/12/2026'}]).length,1);
assert.equal(bs([disp()],[lb({idCliente:''})],[{DataVenda:'05/12/2026'}]).length,1);
assert.equal(bs([disp()],[lb({idCliente:123})],[{IdCliente:'123',DataVenda:'05/12/2026'}]).length,0);

// 7. rótulo do custo lançado
em=R.montarEmail(Object.assign({},relVazio,{gastos:Object.assign({},relVazio.gastos,{custoOsSemanaAnterior:{os:2,total:500,pago:300,aguardando:200,estimado:0,semEstimativa:0}})}));
assert.ok(em.html.includes('Custo lançado das OS da semana passada (2 OS)'));

// 8. custo sem IdCusto é ignorado
g=gs({agendamentos:duasOs,vendas:[v1],custosVenda:[cus(undefined,'V1',300,'Pago','20/11/2026'),cus('k2','V1',200,'Aguardando Pagamento','2026-12-10')]});
assert.deepEqual([g.custoOsSemanaAnterior.pago,g.custoOsSemanaAnterior.aguardando],[0,200]);
g=gs({custosVenda:[cus('','Vx',90,'Aguardando Pagamento','02/12/2026'),cus(undefined,'Vx',10,'Aguardando Pagamento','02/12/2026')]});
assert.equal(g.contasSemana.venda,0);

// 9. etapa com espaço
r=sa([lead('1',{etapa:' Serviço Agendado '})],[]); assert.equal(r.total,1);
assert.equal(bs([disp()],[lb({etapa:' Ganho '})]).length,0);

// 10. disparo de teste é ignorado no Black
assert.equal(bs([disp({teste:true})]).length,0);
assert.equal(bs([disp({teste:false})]).length,1);

console.log('relatorio-diario-regras: ok');
