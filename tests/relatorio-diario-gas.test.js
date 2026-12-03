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

// Rodada da revisão final: trecho do relatório no Apps Script.
const trecho=(de,ate)=>{const a=gs.indexOf(de);assert.ok(a!==-1,'CODE GS.txt sem '+de);const b=gs.indexOf(ate,a);assert.ok(b>a);return gs.slice(a,b);};
const gerar=trecho('function relatorioDiarioGerar_(','function relatorioDiarioMandar_(');
const mandar=trecho('function relatorioDiarioMandar_(','function relatorioDiarioEnviar(');
const enviar=trecho('function relatorioDiarioEnviar(','function relatorioDiarioTeste(');
const teste=trecho('function relatorioDiarioTeste(','function relatorioDiarioInstalarGatilho(');
// sem trava global (o webhook de cobrança e o agendamento usam a mesma)
assert.ok(!/LockService/.test(mandar+enviar+teste),'relatório não pode usar LockService');
// cache por dia só no gatilho
assert.ok(enviar.includes("CacheService.getScriptCache()")&&enviar.includes("'relatorio-diario:' + ontem")&&enviar.includes('21600')&&enviar.includes("' já enviado'"));
assert.ok(!/CacheService/.test(teste));
// lembretes: duas consultas pela janela da regra, juntadas por _id
assert.ok(gerar.includes('R.janelaOntemMs(agoraMs)'));
assert.ok(gerar.includes("fsConsultaFaixa_(cfg, 'notificacoes', 'enviarEmMs', janela.de, janela.ate"));
assert.ok(gerar.includes("fsConsultaFaixa_(cfg, 'notificacoes', 'criadoEmMs', janela.de - 3600000, janela.ate"));
assert.ok(gerar.includes('porId[n._id] = n'));
// falha de leitura vira erro da seção, com as dependências do pedido
assert.ok(gerar.includes("'falha ao ler ' + falhou + ': ' + falhas[falhou]"));
const dep=trecho('var RELATORIO_DIARIO_DEPENDENCIAS_','// Lê o Firestore');
[["servicoAgendado","'funil', 'funil_pipelines', 'agendamentos', 'vendas', 'clientes'"],["conversas","'funil', 'vendedores', 'notificacoes'"],
 ["black","'funil', 'funil_pipelines', 'disparos', 'vendas'"],["gastos","'agendamentos', 'vendas', 'clientes', 'custos_venda', 'custo_recorrente'"],
 ["vendas","'vendas'"],["propostas","'funil'"]].forEach(([k,v])=>assert.ok(dep.includes(k+': ['+v+']'),'dependências de '+k));
// erro não tratado vira e-mail "não saiu"
assert.ok(mandar.includes('catch (e)')&&mandar.includes("': não saiu'")&&mandar.includes("'<p>O relatório não saiu: '")&&mandar.includes('console.error'));
// id do lead e etapa
assert.ok(gerar.includes('String(d._id || d.IdOportunidade || d.IdFunil')&&gerar.includes("etapa: String(d.Etapa || '').trim()"));
// teste sem argumento usa o usuário ativo
assert.ok(teste.includes('email || Session.getActiveUser().getEmail()'));

// Carga no GAS: global sem module, require nem window.
const ctx=vm.createContext({});
ARQUIVOS.forEach(nome=>vm.runInContext(copias[nome],ctx,{filename:nome}));
assert.equal(typeof vm.runInContext('SGRelatorioDiario.periodos',ctx),'function');
assert.equal(typeof vm.runInContext('SGCobrancaRegra.classificar',ctx),'function');

console.log('relatorio-diario-gas: ok');
