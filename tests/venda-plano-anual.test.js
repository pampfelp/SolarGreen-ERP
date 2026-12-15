// Venda nova de Plano Anual também cria o plano na tela de Planos (2026-12-15).
// Roda o js/firestore-router.js de verdade contra um Firestore em memória.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const R=require('../js/plano-regras.js');

const PLANO=R.ID_SERVICO_PLANO_ANUAL;
const completo={IdCliente:'ok',Nome:'Cliente Ok',CPFEquatorial:'1',EmailEquatorial:'a@a',SenhaEquatorial:'x'};

// ── Regra pura ──
assert.deepEqual(R.faltaEquatorial(completo),[]);
assert.deepEqual(R.faltaEquatorial({CPFEquatorial:'1',EmailEquatorial:'  '}),['email de acesso','senha de acesso']);
assert.deepEqual(R.faltaEquatorial(null),['CPF do titular','email de acesso','senha de acesso']);
const pl=(x)=>Object.assign({TipoAssinatura:'Anual',Status:'Ativo',DiaVencimento:'10/09/2027'},x);
assert.ok(R.planoAnualVigente([pl()],'2026-12-15'));
assert.equal(R.planoAnualVigente([pl({DiaVencimento:'15/12/2026'})],'2026-12-15'),null,'vencido no dia: é renovação');
assert.equal(R.planoAnualVigente([pl({Status:'Inativo'})],'2026-12-15'),null);
assert.equal(R.planoAnualVigente([pl({TipoAssinatura:'Mensal'})],'2026-12-15'),null);
assert.ok(R.planoAnualVigente([pl({DiaVencimento:''})],'2026-12-15'),'sem vencimento, continua valendo');

// ── O que já foi feito, pelas OS concluídas ──
const os=(x)=>Object.assign({IdCliente:'ok',IdServico:'c2ad6230','Status Agendamento':'Concluído','Data Inicio':'2026-09-12'},x);
const pf=(x)=>Object.assign({IdCliente:'ok',TipoAssinatura:'Anual',DataAssinatura:'10/09/2026',DiaVencimento:'10/09/2027'},x);
assert.deepEqual(R.feitoPelasOS(pf(),[os()]),{VistoriaDiagnostica:'2026-09-12'});
assert.deepEqual(R.feitoPelasOS(pf(),[os({IdServico:'e1010a0f','Data Inicio':'18/09/2026'})]),{Limpeza:'2026-09-18',ManutencaoPreventiva:'2026-09-18'},'data BR e as duas juntas');
assert.deepEqual(R.feitoPelasOS(pf(),[os({IdServico:'srv002'})]),{ManutencaoPreventiva:'2026-09-12'});
assert.deepEqual(R.feitoPelasOS(pf(),[os({'Status Agendamento':'Agendado'}),os({'Status Agendamento':'Cancelado'}),os({IdCliente:'outro'}),os({IdServico:'432b86ed'})]),{},'agendada, cancelada, de outro cliente ou outro serviço não marca');
assert.deepEqual(R.feitoPelasOS(pf(),[os({'Data Inicio':'2026-08-11'})]),{VistoriaDiagnostica:'2026-08-11'},'30 dias antes da assinatura entra');
assert.deepEqual(R.feitoPelasOS(pf(),[os({'Data Inicio':'2026-08-10'}),os({'Data Inicio':'2027-09-11'})]),{},'fora da janela do plano não entra');
assert.deepEqual(R.feitoPelasOS(pf({TipoAssinatura:'Mensal',DiaVencimento:'10/09/2026'}),[os()]),{VistoriaDiagnostica:'2026-09-12'},'vencimento do Mensal não encerra o plano');
assert.deepEqual(R.feitoPelasOS(pf({DataAssinatura:'',DiaVencimento:''}),[os()]),{VistoriaDiagnostica:'2026-09-12'});

// ── Firestore em memória ──
function montar(dados,falharCommit){
  const copia=JSON.parse(JSON.stringify(dados));
  const col=(n)=>copia[n]||(copia[n]={});
  const snapDoc=(n,id)=>({exists:!!col(n)[id],id,data:()=>col(n)[id]});
  const consulta=(n,filtros)=>({
    where:(c,_op,v)=>consulta(n,filtros.concat([[c,v]])), limit:()=>consulta(n,filtros),
    get:async()=>{const docs=Object.keys(col(n)).filter(id=>filtros.every(([c,v])=>col(n)[id][c]===v)).map(id=>snapDoc(n,id));return {docs,empty:!docs.length,forEach:f=>docs.forEach(f)};}
  });
  const gravar=(n,id,doc,op)=>{col(n)[id]=op&&op.merge?Object.assign({},col(n)[id],doc):doc;};
  const ref=(n,id)=>({n,id,get:async()=>snapDoc(n,id),set:async(d,op)=>gravar(n,id,d,op),delete:async()=>{delete col(n)[id];}});
  const db={collection:n=>Object.assign(consulta(n,[]),{doc:id=>ref(n,id)}),
    batch:()=>{const ops=[];return {set:(r,d,op)=>ops.push([r.n,r.id,d,op]),commit:async()=>{if(falharCommit)throw new Error('sem rede');ops.forEach(o=>gravar(...o));}};}};
  const firestore=()=>db; firestore.FieldValue={serverTimestamp:()=>'agora'};
  const window={SGPlanoRegras:R,SGFireReady:Promise.resolve(),SGFireDb:db,SG_SESSION:{idVendedor:'v1'},addEventListener(){}};
  const ctx={window,console,setTimeout,clearTimeout,Promise,document:{addEventListener(){}},
    firebase:{firestore,auth:()=>({currentUser:{uid:'u'},onAuthStateChanged:f=>{f({uid:'u'});return()=>{};}})}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../js/firestore-router.js'),'utf8'),ctx);
  return {salvar:window.SGFireActions.salvarVenda,dados:copia};
}
const venda=(x)=>Object.assign({idVenda:'ven1',idCliente:'ok',idServico:PLANO,idVendedor:'v1',dataVenda:'2026-12-15',valor:'978.80'},x);
const base={clientes:{ok:completo,falta:{IdCliente:'falta',Nome:'Falta',CPFEquatorial:'1'}},planos:{},vendas:{}};

(async()=>{
  let b=montar(base), r=await b.salvar(venda());
  assert.equal(r.ok,true,r.erro);
  assert.equal(b.dados.vendas.ven1.Valor,978.8);
  assert.deepEqual(JSON.parse(JSON.stringify(Object.values(b.dados.planos))),[{
    IdPlano:'ven1',IdVenda:'ven1',IdCliente:'ok',TipoAssinatura:'Anual',Valor:978.8,
    DataAssinatura:'15/12/2026',DiaVencimento:'15/12/2027',Status:'Ativo',
    Monitoramento:false,VistoriaDiagnostica:false,Limpeza:false,ManutencaoPreventiva:false,CobrancaMensal:false
  }]);
  assert.equal(r.plano.DiaVencimento,'15/12/2027');

  // salvar de novo (edição) não mexe no plano que alguém já ajustou
  b.dados.planos.ven1.Valor=1500;
  r=await b.salvar(venda({valor:'900'}));
  assert.equal(r.ok,true); assert.equal(r.plano,undefined);
  assert.equal(b.dados.planos.ven1.Valor,1500);

  // segunda venda do mesmo cliente (entrada + restante) não duplica e avisa
  r=await b.salvar(venda({idVenda:'ven2'}));
  assert.equal(r.ok,true); assert.ok(r.planoVigente); assert.equal(Object.keys(b.dados.planos).length,1);
  assert.ok(b.dados.vendas.ven2);

  // sem os dados da Equatorial: nem venda nem plano
  b=montar(base); r=await b.salvar(venda({idCliente:'falta'}));
  assert.equal(r.ok,false); assert.match(r.erro,/email de acesso, senha de acesso/);
  assert.deepEqual([b.dados.vendas,b.dados.planos],[{},{}]);

  // outro serviço não pede Equatorial nem cria plano
  r=await b.salvar(venda({idCliente:'falta',idServico:'outro'}));
  assert.equal(r.ok,true); assert.deepEqual(b.dados.planos,{});
  // ...e trocar o serviço dessa venda para Plano Anual passa pela regra
  r=await b.salvar(venda({idCliente:'falta'}));
  assert.equal(r.ok,false); assert.equal(b.dados.vendas.ven1.IdServico,'outro');
  r=await b.salvar(venda());
  assert.equal(r.ok,true); assert.equal(Object.keys(b.dados.planos).length,1);

  // venda antiga de Plano Anual, cliente sem os dados: editar continua livre
  b=montar(Object.assign({},base,{vendas:{ven1:{IdVenda:'ven1',IdCliente:'falta',IdServico:PLANO,Valor:500}}}));
  r=await b.salvar(venda({idCliente:'falta',valor:'700'}));
  assert.equal(r.ok,true,r.erro); assert.equal(b.dados.vendas.ven1.Valor,700); assert.deepEqual(b.dados.planos,{});

  // falha na gravação: nenhum dos dois fica pela metade
  b=montar(base,true); r=await b.salvar(venda());
  assert.equal(r.ok,false); assert.deepEqual([b.dados.vendas,b.dados.planos],[{},{}]);
  console.log('venda-plano-anual: ok');
})().catch(e=>{console.error(e);process.exit(1);});
