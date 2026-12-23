// Custo do serviço: categoria pelo Jev, cópia para a venda nova e exclusão (2026-12-23).
// Roda js/firestore-router.js e js/dre-jev.js de verdade, com Firestore em memória e Jev simulado.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const D=require('../js/dre-categorias.js');
const ler=f=>fs.readFileSync(path.join(__dirname,'../js/',f),'utf8');
const plano=x=>JSON.parse(JSON.stringify(x));
const mesclar=(a,b)=>{const o=Object.assign({},a);for(const k in b){o[k]=b[k]&&typeof b[k]==='object'&&!Array.isArray(b[k])?mesclar(o[k]||{},b[k]):b[k];}return o;};

function montar(dados,falhar){
  const base=plano(dados), col=n=>base[n]||(base[n]={});
  const snap=(n,id)=>({exists:!!col(n)[id],id,data:()=>col(n)[id]});
  const consulta=(n,f)=>({where:(c,_o,v)=>consulta(n,f.concat([[c,v]])),limit:()=>consulta(n,f),
    get:async()=>{const docs=Object.keys(col(n)).filter(id=>f.every(([c,v])=>col(n)[id][c]===v)).map(id=>snap(n,id));return {docs,empty:!docs.length,forEach:g=>docs.forEach(g)};}});
  const db={collection:n=>Object.assign(consulta(n,[]),{doc:id=>({n,id,get:async()=>snap(n,id)})}),
    batch:()=>{const ops=[];return {
      set:(r,d,op)=>ops.push(()=>{col(r.n)[r.id]=op&&op.merge?mesclar(col(r.n)[r.id]||{},d):d;}),
      delete:r=>ops.push(()=>{delete col(r.n)[r.id];}),
      commit:async()=>{if(falhar)throw new Error('sem rede');ops.forEach(o=>o());}};}};
  const firestore=()=>db; firestore.FieldValue={serverTimestamp:()=>'agora'};
  const window={SGDre:D,SGPlanoRegras:require('../js/plano-regras.js'),SGFireReady:Promise.resolve(),SGFireDb:db,SG_SESSION:{idVendedor:'v1'},addEventListener(){}};
  vm.runInNewContext(ler('firestore-router.js'),{window,console,setTimeout,clearTimeout,Promise,document:{addEventListener(){}},
    firebase:{firestore,auth:()=>({currentUser:{uid:'u'},onAuthStateChanged:f=>{f({uid:'u'});return()=>{};}})}});
  return {a:window.SGFireActions,d:base};
}
const custo=x=>Object.assign({Id:'k1',Descricao:'Diária do técnico',Valor:150,Categoria:'execucao_servico',CategoriaOrigem:'jev'},x);
const servico=x=>Object.assign({idServico:'s1',nomeServico:'Vistoria',custosServico:[custo()]},x);
const venda=x=>Object.assign({idVenda:'ven1',idCliente:'c1',idServico:'s1',idVendedor:'v1',dataVenda:'2026-12-23',valor:'500'},x);

(async()=>{
  // ── Categorias criadas ──
  const fixas=D.CATEGORIAS.length;
  D.definirExtras([{id:'x_seguro',nome:'Seguro de obra',grupo:'cpv'},{id:'folha',nome:'Repetida',grupo:'cpv'},{id:'x_ruim',nome:'Ruim',grupo:'nada'}]);
  assert.equal(D.CATEGORIAS.length,fixas+1); assert.equal(D.grupoDe('x_seguro').id,'cpv'); assert.equal(D.rotuloDe('x_seguro'),'Seguro de obra');
  assert.ok('x_seguro' in D.montarPedidoJev('seguro da obra').questions.categoria.criteria,'o Jev passa a enxergar a criada');
  assert.equal(D.categoriaPorNome('  SEGURO de  obra ','pessoal').id,'x_seguro','mesmo nome não duplica');
  D.definirExtras([]); assert.equal(D.CATEGORIAS.length,fixas);
  assert.equal(D.categoriaPorNome('ART do CREA','cpv').id,'x_art_do_crea');

  // ── Jev ──
  const pedidos=[];
  const jev=(respostas)=>{const w={SGDre:D,SGAuth:{apiCall:async(_a,p)=>{pedidos.push(p.pedido);const r=respostas.shift();if(!r)throw new Error('fora');return {ok:true,resposta:{answers:{categoria:{type:'choice',choice:r[0],probabilities:{[r[0]]:r[1]}}}}};}}};
    vm.runInNewContext(ler('dre-jev.js'),{window:w,Promise});return w.SGDreJev;};
  let r=await jev([['transporte',.93]]).classificar('Deslocamento até o cliente');
  assert.deepEqual(plano(r),{categoria:'transporte',confianca:.93,origem:'jev',nova:null});
  r=await jev([['transporte',.55]]).classificar('Ida e volta na estrada');
  assert.equal(r.categoria,'transporte','dúvida ainda devolve a que melhor se adequa'); assert.equal(r.confianca,.55);
  pedidos.length=0;
  r=await jev([['nenhuma',.9],['administrativo',.7]]).classificar('ART do CREA');
  assert.deepEqual(plano(r.nova),{nome:'ART do CREA',grupo:'administrativo'}); assert.equal(r.categoria,'');
  pedidos.forEach(p=>assert.deepEqual(Object.keys(p.questions),['categoria'],'limite do proxy no Apps Script'));
  assert.equal((await jev([['nenhuma',.9]]).classificar('ART do CREA')).nova.grupo,'cpv','grupo sem resposta');
  r=await jev([['insuficiente',.9]]).classificar('João Souza'); assert.deepEqual([r.categoria,r.nova,r.origem],['',null,'jev'],'observação vaga não cria categoria');
  const ps=D.montarPedidoJevServico('Diária'); assert.ok('insuficiente' in ps.questions.categoria.criteria); assert.ok(!('insuficiente' in D.montarPedidoJev('Diária').questions.categoria.criteria),'pedido comum não muda');
  assert.ok(JSON.stringify({model:'jev-latest',...D.montarPedidoJevServico('x'.repeat(300))}).length<6000,'limite do proxy');
  r=await jev([]).classificar('Corrida de uber'); assert.equal(r.categoria,'transporte'); assert.equal(r.origem,'regra');

  // ── Serviço ──
  let b=montar({}); r=await b.a.salvarServico(servico({custosServico:[custo({Categoria:'x_art_do_crea'})],categoriasNovas:[{id:'x_art_do_crea',nome:'ART do CREA',grupo:'cpv'}]}));
  assert.equal(r.ok,true,r.erro); assert.equal(b.d.config.dre_categorias.Categorias.x_art_do_crea.Nome,'ART do CREA');
  assert.equal(b.d.servicos.s1.CustosServico[0].Categoria,'x_art_do_crea');
  r=await b.a.salvarServico({idServico:'s1',nomeServico:'Vistoria'}); assert.equal(b.d.servicos.s1.CustosServico.length,1,'tela antiga não apaga');
  await b.a.salvarServico(servico({custosServico:[custo()],categoriasNovas:[{id:'x_b',nome:'B',grupo:'cpv'}]}));
  assert.equal(Object.keys(b.d.config.dre_categorias.Categorias).length,2,'criar uma não apaga a outra');
  for(const ruim of [{Valor:0},{Descricao:''},{Categoria:'inventada'}]){ r=await b.a.salvarServico(servico({custosServico:[custo(ruim)]})); assert.equal(r.ok,false); }

  // ── Venda nova copia; edição não ──
  const base={clientes:{c1:{Nome:'C'}},servicos:{s1:{CustosServico:[custo(),custo({Id:'k2',Descricao:'Uber',Valor:40.5,Categoria:'transporte'})]},s2:{}}};
  b=montar(base); r=await b.a.salvarVenda(venda()); assert.equal(r.ok,true,r.erro); assert.equal(r.custosCriados,2);
  const c=b.d.custos_venda.ven1_k2; assert.ok(c.CriadoEm); delete c.CriadoEm;
  assert.deepEqual(plano(c),{IdCusto:'ven1_k2',IdVenda:'ven1',IdCustoServico:'k2',Descricao:'Uber',Valor:40.5,Status:'Aguardando Pagamento',Data:'23/12/2026',Categoria:'transporte',CategoriaOrigem:'jev'});
  b.d.custos_venda.ven1_k1.Valor=220; b.d.servicos.s1.CustosServico[0].Valor=999;
  r=await b.a.salvarVenda(venda({valor:'600'})); assert.equal(r.custosCriados,0); assert.equal(b.d.custos_venda.ven1_k1.Valor,220);
  r=await b.a.salvarVenda(venda({idVenda:'ven2',idServico:'s2'})); assert.equal(r.custosCriados,0);
  r=await b.a.salvarVenda(venda({idVenda:'ven3',idCliente:'da6dbd89'})); assert.equal(r.custosCriados,0,'gaveta do escritório');

  // ── Excluir a venda ──
  b.d.custos_venda.ven1_k1.Status='Pago'; b.d.custos_venda.mao={IdCusto:'mao',IdVenda:'ven1',Status:'Aguardando Pagamento'};
  r=await b.a.excluirVenda({idVenda:'ven1'}); assert.equal(r.ok,true,r.erro);
  assert.deepEqual(Object.keys(b.d.custos_venda).sort(),['mao','ven1_k1']); assert.ok(!b.d.vendas.ven1);

  // ── Falha: nada pela metade ──
  b=montar(base,true); r=await b.a.salvarVenda(venda()); assert.equal(r.ok,false); assert.deepEqual([b.d.vendas||{},b.d.custos_venda||{}],[{},{}]);
  console.log('custo-servico: ok');
})().catch(e=>{console.error(e);process.exit(1);});
