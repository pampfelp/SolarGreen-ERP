// Relatório diário no Apps Script: as três cópias literais dos módulos, a ordem
// delas, o instalador do gatilho e a prova de que carregam no global do GAS.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const gs=fs.readFileSync(path.join(__dirname,'..','legado','CODE GS.txt'),'utf8').replace(/\r\n/g,'\n');
const ARQUIVOS=['funil-contagem.js','cobranca-regra.js','relatorio-diario-regras.js'];
const copias={}, posicoes=[];

ARQUIVOS.forEach(nome=>{
  const js=fs.readFileSync(path.join(__dirname,'..','js',nome),'utf8').replace(/\r\n/g,'\n');
  const ini='// >>> cópia literal de js/'+nome+' >>>\n', fim='// <<< fim da cópia de js/'+nome+' <<<';
  const a=gs.indexOf(ini), b=gs.indexOf(fim);
  assert.ok(a!==-1&&b>a,'CODE GS.txt sem a cópia de js/'+nome);
  assert.equal(gs.slice(a+ini.length,b),js,'a cópia no CODE GS.txt divergiu de js/'+nome+': copie o arquivo de novo');
  copias[nome]=gs.slice(a+ini.length,b);
  posicoes.push(a);
});

// O relatório lê SGFunilContagem e SGCobrancaRegra ao carregar: a ordem importa.
assert.ok(posicoes[0]<posicoes[1]&&posicoes[1]<posicoes[2],'ordem das cópias: funil-contagem, cobranca-regra, relatorio-diario-regras');

// Instalador: apaga só os gatilhos do próprio handler e cria um por dia, 7h de Belém.
const i=gs.indexOf('function relatorioDiarioInstalarGatilho()');
assert.ok(i!==-1,'CODE GS.txt sem relatorioDiarioInstalarGatilho');
const inst=gs.slice(i,gs.indexOf('\n}\n',i));
assert.match(inst,/getHandlerFunction\(\) === 'relatorioDiarioEnviar'\) ScriptApp\.deleteTrigger/);
assert.ok(inst.includes("newTrigger('relatorioDiarioEnviar')"));
assert.ok(inst.includes('everyDays(1)')&&inst.includes('atHour(7)')&&inst.includes("inTimezone('America/Belem')"));

// Carga no GAS: global sem module, require nem window.
const ctx=vm.createContext({});
ARQUIVOS.forEach(nome=>vm.runInContext(copias[nome],ctx,{filename:nome}));
assert.equal(typeof vm.runInContext('SGRelatorioDiario.periodos',ctx),'function');
assert.equal(typeof vm.runInContext('SGCobrancaRegra.classificar',ctx),'function');

console.log('relatorio-diario-gas: ok');
