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

// Leituras do relatório: roda relatorioDiarioGerar_ na vm com o Firestore trocado por stubs.
const mascara=trecho('function fsCampoMascara_(','// Devolve false');
const AGORA=Date.UTC(2026,11,3,11); // 08h de 03/12 em Belém
const BLACK='black_plantao_solar_2026_11';
const lead=(id,cli,etapa)=>({_id:id,IdCliente:cli,IdVendedor:'v1',Etapa:etapa,Pipeline:'p1',DataCriacao:'2026-11-20',NomeCliente:'Lead '+cli});
const disp=(id,opp,extra)=>Object.assign({_id:id,modelo:BLACK,idOportunidade:opp,enviadoEm:Date.UTC(2026,10,25),respondeuEm:Date.UTC(2026,11,2,15)},extra||{});
function rodar(o){
  const ctx=vm.createContext({});
  ARQUIVOS.forEach(nome=>vm.runInContext(copias[nome],ctx,{filename:nome}));
  const dados=Object.assign({
    funil:[lead('LB','B','Serviço Agendado'),lead('LC','C','Proposta'),lead('LD','D','Proposta')],
    agendamentos:[{IdAgendamento:'A1',IdCliente:'A',IdServico:'s1',Valor:400,'Status Agendamento':'Concluído','Data Inicio':'2026-11-25'},
                  {IdAgendamento:'A2',IdCliente:'A',IdServico:'s1',Valor:400,'Status Agendamento':'Agendado','Data Inicio':'2026-12-10'}],
    vendas:[{IdVenda:'V1',IdCliente:'A',IdServico:'s1',IdVendedor:'v1',DataVenda:'2026-11-26',Valor:400,OsVinculadas:['A1']}],
    custos_venda:[{IdCusto:'k1',IdVenda:'V1',Valor:100,Status:'Pago',Data:'2026-11-27'}],
    servicos:[{IdServico:'s1','Nome Servico':'Vistoria'}],
    disparosResp:[disp('d1','LC')], disparosToque:[disp('d1','LC',{respondeuEm:undefined,tocouEm:Date.UTC(2026,11,2,16)})]
  },o||{});
  const reg={faixa:[],listar:[],batch:[],logs:[],consulta:[]};
  ctx.console={log:m=>reg.logs.push(m)};
  ctx.fsListar_=(cfg,c)=>{reg.listar.push(c);return dados[c]||[];};
  ctx.fsConsulta_=(cfg,c,campo)=>{reg.consulta.push([c,campo]);return [];};
  ctx.fsConsultaFaixa_=(cfg,c,campo)=>{reg.faixa.push([c,campo]);
    if(c==='disparos')return campo==='respondeuEm'?dados.disparosResp:dados.disparosToque;
    return [];};
  ctx.fsBatchGet_=(cfg,caminhos,campos)=>{reg.batch.push({caminhos,campos});
    const out={};caminhos.forEach(c=>{const id=c.split('/')[1];out[c]=id==='B'?{Nome:'Bia'}:{IdCliente:id,'Nome Razao Social':'Cli '+id};});return out;};
  vm.runInContext(mascara+dep+gerar,ctx);
  const r=ctx.relatorioDiarioGerar_({},AGORA);
  return {rel:r.rel,leituras:r.leituras,reg};
}

let x=rodar();
// disparos: duas consultas por faixa (respondeuEm e tocouEm), nunca por modelo
assert.deepEqual(x.reg.faixa.filter(f=>f[0]==='disparos').map(f=>f[1]),['respondeuEm','tocouEm']);
assert.equal(x.reg.consulta.length,0,'disparos não pode ser lido por fsConsulta_');
assert.equal(x.leituras.disparos,1,'disparo repetido nas duas consultas conta uma vez');
assert.equal(x.rel.black.length,1);
// clientes: só A (OS), B (Serviço Agendado) e C (alvo de disparo); sem D, sem repetido, sem listar a coleção
assert.equal(x.reg.batch.length,1);
assert.deepEqual([...x.reg.batch[0].caminhos],['clientes/A','clientes/B','clientes/C']);
assert.ok(!x.reg.listar.includes('clientes'));
assert.deepEqual([...x.reg.batch[0].campos],['IdCliente','`Vendedor Responsavel`','`Nome Razao Social`','Nome']);
assert.equal(x.leituras.clientes,3);
assert.equal(x.rel.black[0].nome,'Cli C');
// servicos entra no log das leituras
assert.ok(x.reg.listar.includes('servicos')&&x.leituras.servicos===1);
// log das médias com o nome do serviço
assert.ok(x.reg.logs.includes('Média de custo por serviço (90 dias): Vistoria R$ 100.00 (1 OS)'),JSON.stringify(x.reg.logs));
// sem ids: nada de Firestore para clientes
x=rodar({funil:[],agendamentos:[],disparosResp:[],disparosToque:[]});
assert.equal(x.reg.batch.length,0);
assert.equal(x.leituras.clientes,0);
// 5000 itens numa consulta de disparos: a seção vira erro em vez de sair truncada
const cheio=Array.from({length:5000},(_,i)=>({_id:'z'+i}));
x=rodar({disparosResp:cheio});
assert.match(x.rel.erros.black,/limite/);
x=rodar({disparosToque:cheio});
assert.match(x.rel.erros.black,/limite/);
// mesma proteção nas notificações
assert.ok(gerar.includes("limitar(fsConsultaFaixa_(cfg, 'notificacoes', 'enviarEmMs'"));

// Carga no GAS: global sem module, require nem window.
const ctx=vm.createContext({});
ARQUIVOS.forEach(nome=>vm.runInContext(copias[nome],ctx,{filename:nome}));
assert.equal(typeof vm.runInContext('SGRelatorioDiario.periodos',ctx),'function');
assert.equal(typeof vm.runInContext('SGCobrancaRegra.classificar',ctx),'function');

console.log('relatorio-diario-gas: ok');
