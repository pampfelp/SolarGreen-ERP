const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
// Gráfico do Funil = conversas por dia, mesma regra do card "Conversas" (2026-12-14).
// Caso do print: 31 leads conversaram no dia D; 13 voltaram a se mexer depois.
// A barra de D tem que dar 31; a lista de D continua com os 18 cuja última movimentação foi D.
const arquivo=process.argv[2]||path.join(__dirname,'../js/funil.js');
const contagem=require(path.join(__dirname,'../js/funil-contagem.js'));
const elements={};
function el(id){
  if(!elements[id])elements[id]={id,value:'',textContent:'',innerHTML:'',style:{},options:[],classList:{add(){},remove(){},toggle(){},contains(){return false;}},
    appendChild(){},addEventListener(){},querySelectorAll:()=>[],querySelector:()=>null,setAttribute(){},getAttribute:()=>null};
  return elements[id];
}
el('f-selVendedor').value='__all__';el('f-selOrigem').value='__all__';
const ctx={
  console,
  localStorage:{getItem:()=>null,setItem(){}},
  document:{getElementById:el,querySelector:()=>null,querySelectorAll:()=>[],createElement:()=>el('tmp'+Math.random()),addEventListener(){}},
  window:{SGEpoca:{criar:()=>({marcar(){}})},SGUtil:new Proxy({dateKey:d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'),escapeHtml:s=>String(s),calcularConversasPropostas:contagem.calcularConversasPropostas},{get:(o,k)=>k in o?o[k]:(()=>'')}),SGLocal:{ler:()=>null,guardar(){}}}
};
const src=fs.readFileSync(arquivo,'utf8');
const marker='  window.funilApp={';
assert.ok(src.includes(marker));
vm.runInNewContext(src.replace(marker,`  window.T={
    definir:function(l){funilRecords=l;funilPipelines=[{IdPipeline:'comercial',Etapas:[{Nome:'Novo Lead'},{Nome:'Retomar Contato'},{Nome:'Negociação',Papel:'proposta'},{Nome:'Perdido',Papel:'perdido'}]}];pipelineAtivo='comercial';},
    filtrar:getFiltered, grafico:renderChart, escolher:function(v){periodoEscolhido=v;}
  };\n${marker}`),ctx);
const T=ctx.window.T;
const D='2026-12-09',D1='2026-12-10',D2='2026-12-11';
const em=k=>k+'T15:00:00.000Z'; // 12h em Belém
function lead(i,dias){
  const ult=dias[dias.length-1];
  return {id:'L'+i,idCliente:'c'+i,idVendedor:'v1',pipeline:'comercial',etapa:'Retomar Contato',dateKey:'2026-11-01',
    dataProcessoKey:ult,transicoes:[{Etapa:'Novo Lead',Em:em('2026-11-01')}].concat(dias.map(k=>({Etapa:'Retomar Contato',Em:em(k)}))),atividades:[]};
}
const leads=[];
for(let i=0;i<18;i++)leads.push(lead(i,[D]));
for(let i=18;i<31;i++)leads.push(lead(i,i<25?[D,D1]:[D,D2]));
// Lead só criado em D (Novo Lead) e lead só dado como Perdido em D: não são conversa.
leads.push({id:'N',idCliente:'cN',idVendedor:'v1',pipeline:'comercial',etapa:'Novo Lead',dateKey:D,dataProcessoKey:D,transicoes:[{Etapa:'Novo Lead',Em:em(D)}],atividades:[]});
leads.push({id:'P',idCliente:'cP',idVendedor:'v1',pipeline:'comercial',etapa:'Perdido',dateKey:'2026-11-01',dataProcessoKey:D,transicoes:[{Etapa:'Perdido',Em:em(D)}],atividades:[]});
// Atividade de WhatsApp conta; dois registros no mesmo dia contam 1.
leads.push({id:'W',idCliente:'cW',idVendedor:'v1',pipeline:'comercial',etapa:'Retomar Contato',dateKey:'2026-11-01',dataProcessoKey:D1,transicoes:[],atividades:[{Tipo:'Conversa no WhatsApp',Em:em(D1)},{Tipo:'Ligação',Em:em(D1)}]});
T.definir(leads);

function barras(){
  const html=el('f-chartBars').innerHTML,out={};
  const re=/data-day="([\d-]+)"[^>]*>(?:<div class="bar-fill"[^>]*>(?:<span class="bar-count">(\d+)<\/span>)?)/g;let m;
  while((m=re.exec(html)))out[m[1]]=m[2]?+m[2]:0;
  return out;
}

// 1. Período escolhido à mão: barra de D = 31, igual ao card "Conversas" do dia.
T.escolher(true);
el('f-dateFrom').value='';el('f-dateTo').value='';
T.grafico(T.filtrar().semData);
let b=barras();
assert.equal(b[D],31,'barra de D conta as 31 conversas do dia');
assert.equal(b[D1],8,'D1: 7 leads que voltaram + o lead do WhatsApp (1 por dia)');
assert.equal(b[D2],6);
const card=contagem.calcularConversasPropostas(leads,D,D,[],['Perdido']).conversas;
assert.equal(b[D],card,'barra = card Conversas filtrado no dia');

// 2. Lista do dia D continua pela última movimentação (decisão de 09/11): 18 + o Novo Lead + o Perdido.
el('f-dateFrom').value=D;el('f-dateTo').value=D;
assert.equal(T.filtrar().allPeriod.length,20);

// 3. Período só com D: o gráfico corta nos limites e ainda mostra 31 (antes: 20 leads cortados pela última movimentação).
T.grafico(T.filtrar().semData);
b=barras();
assert.deepEqual(Object.keys(b),[D]);
assert.equal(b[D],31);

// 4. Sem conversa no período: mensagem própria.
el('f-dateFrom').value='2026-12-20';el('f-dateTo').value='2026-12-21';
T.grafico(T.filtrar().semData);
assert.match(el('f-chartBars').innerHTML,/Nenhuma conversa no período/);

// 5. "Tudo": só os últimos 30 dias (hoje e os 29 anteriores), sem mexer nas datas do filtro.
const dia=n=>{const h=new Date(),d=new Date(h.getFullYear(),h.getMonth(),h.getDate()-n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');};
T.definir([lead(1,[dia(90)]),lead(2,[dia(30)]),lead(3,[dia(29)]),lead(4,[dia(0)])]);
el('f-dateFrom').value=dia(90);el('f-dateTo').value=dia(0);
T.escolher(false);T.grafico(T.filtrar().semData);b=barras();
assert.equal(Object.keys(b).length,30);assert.equal(b[dia(29)],1);assert.equal(b[dia(0)],1);assert.equal(b[dia(30)],undefined);
assert.match(el('f-chartSub').textContent,/^últimos 30 dias · 2 conversa/);
assert.equal(el('f-dateFrom').value,dia(90));
T.escolher(true);T.grafico(T.filtrar().semData);b=barras();
assert.equal(Object.keys(b).length,91,'período escolhido mostra tudo o que foi filtrado');
T.definir([lead(1,[dia(90)])]);T.escolher(false);T.grafico(T.filtrar().semData);
assert.match(el('f-chartBars').innerHTML,/Nenhuma conversa nos últimos 30 dias/);
console.log('OK: barra = conversas do dia (31); lista do dia segue a última movimentação (20)');
