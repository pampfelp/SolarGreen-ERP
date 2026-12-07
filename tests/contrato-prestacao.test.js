// Contrato geral de Prestação de Serviços (legado/proposta.html): roda o
// catálogo SERVICOS_PRESTACAO e o composePrestacao tirados do próprio HTML.
// Com CONTRATO_PRESTACAO_HTML=<arquivo>, grava também o contrato com os 14
// serviços marcados, para gerar o PDF de conferência do texto.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const fonte=fs.readFileSync(path.join(__dirname,'../legado/proposta.html'),'utf8');
function trecho(ini,fim){
  const a=fonte.indexOf(ini), b=fonte.indexOf(fim,a);
  assert.ok(a>=0&&b>a,'trecho não achado: '+ini);
  return fonte.slice(a,b);
}
const ctx={};
vm.runInNewContext(
  "function fmtMoney(n){ return 'R$\\u00a0'+(Math.abs(parseFloat(n)||0)).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}); }\n"+
  "function escH(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;'); }\n"+
  "function isoToBR(iso){ var p=String(iso).split('-'); return p[2]+'/'+p[1]+'/'+p[0]; }\n"+
  "function dateKey(d){ return '2026-12-07'; }\n"+
  trecho('var CONTRATADA={','// Máscaras dos campos')+
  trecho('var SERVICOS_PRESTACAO=[','var CONTRACT_TYPES=[')+
  trecho('var ORDINAIS_CLAUSULA','function composeRecibo')+
  'this.compose=composePrestacao; this.campos=camposPrestacao; this.SERVICOS=SERVICOS_PRESTACAO;',ctx);

const cli={nome:'Cliente Teste',cpf:'000.000.000-00',endereco:'Rua Exemplo, 100, Belém/PA',cidade:'Belém'};
function base(extra){
  const v={}; ctx.campos().forEach(f=>{ v[f.key]=f.default; });
  return Object.assign(v,{valorTotal:'2500'},extra);
}
const texto=h=>h.replace(/<[^>]+>/g,' ').replace(/&nbsp;| /g,' ').replace(/\s+/g,' ');
const titulos=h=>(h.match(/CLÁUSULA [^<]+/g)||[]);

// 1) Campos saem do catálogo: um checkbox por serviço.
assert.equal(ctx.campos().filter(f=>/^sv_/.test(f.key)).length,ctx.SERVICOS.length);

// 2) Bloqueios: nenhum serviço, sem valor, serviço que depende do detalhamento, entrada inválida.
assert.match(ctx.compose(base({}),cli),/Marque pelo menos um serviço/);
assert.match(ctx.compose(base({sv_limpeza:true,valorTotal:''}),cli),/Informe o valor total/);
assert.match(ctx.compose(base({sv_manutencaoCorretiva:true}),cli),/detalhamento/);
assert.match(ctx.compose(base({sv_limpeza:true,formaPagamento:'Entrada e saldo',valorEntrada:'0'}),cli),/entrada precisa/);
assert.match(ctx.compose(base({sv_limpeza:true,formaPagamento:'Entrada e saldo',valorEntrada:'2500'}),cli),/entrada precisa/);

// 3) Exemplo dele: retirada e reinstalação + homologação.
let h=ctx.compose(base({sv_retiradaReinstalacao:true,sv_homologacao:true,formaPagamento:'Cartão de crédito parcelado',parcelas:'3'}),cli);
assert.deepEqual(titulos(h).map(t=>t.split(' – ')[1]),['DO OBJETO','DAS CONDIÇÕES ESPECÍFICAS DE CADA SERVIÇO','DAS OBRIGAÇÕES DA CONTRATADA','DAS OBRIGAÇÕES DO CONTRATANTE','DAS EXCLUSÕES','DO PREÇO E PAGAMENTO','DA DESISTÊNCIA','DA GARANTIA','DA VIGÊNCIA','DO FORO']);
assert.match(texto(h),/condições da Cláusula Sexta\./);
assert.match(texto(h),/3 parcelas no cartão de crédito: 2 de R\$ 833,33 e a última de R\$ 833,34/);
assert.match(h,/page-break-before:always/);

// 4) Homologação mantém as frases do contrato avulso aprovado em 2026-10-07.
const homolAvulso=texto(trecho('function composeHomologacao','// ── Número por extenso'));
[
  'em até 96 (noventa e seis) horas úteis. A CONCESSIONÁRIA tem até 48 (quarenta e oito) horas para emitir o protocolo.',
  'a CONCESSIONÁRIA tem até 15 (quinze) dias para responder quando não há necessidade de obra na rede de distribuição, e até 45 (quarenta e cinco) dias quando há.',
  'que tem até 14 (quatorze) dias para realizá-la. Aprovada a vistoria, a homologação está concluída.',
  'que pode ir de 30 (trinta) a 365 (trezentos e sessenta e cinco) dias.',
  'correções simples, como reconectar um cabo desconectado, são feitas pela CONTRATADA sem custo adicional',
  'Somente a primeira reprovação técnica da vistoria final pode gerar orçamento ao CONTRATANTE.',
  'A CONTRATADA não acompanha a vistoria final, porque a data e o horário são definidos pela CONCESSIONÁRIA.'
].forEach(frase=>{
  assert.ok(homolAvulso.includes(frase),'frase não está no avulso: '+frase);
  assert.ok(texto(h).includes(frase),'frase sumiu do geral: '+frase);
});
assert.ok(!/outro integrador|instalado por terceiro/.test(texto(h)));
h=ctx.compose(base({sv_homologacao:true,homologOutroIntegrador:true,integradorAnterior:'Solar X'}),cli);
assert.match(texto(h),/instalado por terceiro, a empresa Solar X, que não concluiu/);
// Com o padrão de entrada contratado junto, a homologação não o exclui.
assert.match(texto(h),/adequação do padrão de entrada, fornecimento/);
h=ctx.compose(base({sv_homologacao:true,sv_padraoEntrada:true}),cli);
assert.ok(!/adequação do padrão de entrada, fornecimento/.test(texto(h)));

// 5) Sem condição específica, a numeração anda e a remissão ao preço acompanha.
h=ctx.compose(base({sv_manutencaoPreventiva:true}),cli);
assert.equal(titulos(h)[1].split(' – ')[1],'DAS OBRIGAÇÕES DA CONTRATADA');
assert.match(texto(h),/condições da Cláusula Quinta\./);

// 6) Formas de pagamento: soma das parcelas bate com o total.
h=ctx.compose(base({sv_limpeza:true,valorTotal:'1000',formaPagamento:'Boleto parcelado',parcelas:'3'}),cli);
assert.match(texto(h),/3 parcelas mensais e consecutivas por boleto: 2 de R\$ 333,33 e a última de R\$ 333,34/);
h=ctx.compose(base({sv_limpeza:true,formaPagamento:'Entrada e saldo',valorEntrada:'1000'}),cli);
assert.match(texto(h),/R\$ 1\.000,00 de entrada no fechamento deste contrato e o saldo de R\$ 1\.500,00 na conclusão dos serviços/);
h=ctx.compose(base({sv_limpeza:true}),cli);
assert.match(texto(h),/à vista, via Pix, no fechamento deste contrato/);

// 7) Todos os serviços juntos cabem na lista de letras e nas ordinais.
const todos={}; ctx.SERVICOS.forEach(s=>{ todos['sv_'+s.id]=true; });
h=ctx.compose(base(Object.assign(todos,{detalhamento:'conforme orçamento anexo',potenciaKwp:'5.5',unidadeConsumidora:'123456',formaPagamento:'Entrada e saldo',valorEntrada:'1000'})),cli);
assert.ok(!/undefined/.test(h));
assert.equal(titulos(h).length,10);
if(process.env.CONTRATO_PRESTACAO_HTML){
  fs.writeFileSync(process.env.CONTRATO_PRESTACAO_HTML,'<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><style>body{font-family:"Times New Roman",Times,serif;font-size:12.5px;line-height:1.65;color:#111;max-width:760px;margin:0 auto;padding:0 8px 48px;}.aviso{font-family:Arial,sans-serif;font-size:11px;color:#a33;border:1px solid #a33;padding:6px 10px;margin-bottom:16px;}.letterhead-bar{height:4px;background:#78D800;margin-bottom:28px;}h2{font-size:15px;text-align:center;font-weight:700;margin-bottom:18px;text-transform:uppercase;}.cp-clause-title{font-weight:700;margin-top:16px;margin-bottom:5px;}p{margin-bottom:7px;text-align:justify;}.cp-sign{margin-top:48px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:24px;}.cp-sign-line{border-top:1px solid #333;width:280px;padding-top:5px;font-size:11px;text-align:center;}@page{margin:1.5cm 2cm 2cm;}</style></head><body>'+
    '<div class="aviso">TEXTO COMPLETO PARA APROVAÇÃO: os 14 serviços marcados ao mesmo tempo, só para mostrar todo o texto. Cliente fictício. Na prática o contrato traz só os serviços marcados.</div><div class="letterhead-bar"></div>'+h+'</body></html>');
}
console.log('contrato-prestacao: ok');
