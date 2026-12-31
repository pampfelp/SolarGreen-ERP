// ════ FIRESTORE ROUTER (piloto: login + clientes + vendas + funil) ════
// Intercepta só essas ações e responde com Firestore, no formato exato que o
// Apps Script já devolvia (mesmos nomes de campo) — assim clientes.js,
// vendas.js e funil.js não precisam mudar NADA na leitura/renderização.
// Todo o resto do sistema continua batendo no Apps Script de sempre.
(function(){
  function db(){ return firebase.firestore(); }

  function snapshotToArray(snap){
    var out=[]; snap.forEach(function(doc){ out.push(doc.data()); }); return out;
  }
  function getColecao(nome){ return db().collection(nome).get().then(snapshotToArray); }
  function semUndefined(obj){
    Object.keys(obj).forEach(function(k){ if(obj[k]===undefined) delete obj[k]; });
    return obj;
  }

  /**
   * Nome/telefone do cliente pra gravar DESNORMALIZADO junto do doc de
   * funil/venda/agendamento (2026-09-03). Motivo: Funil, Vendas e
   * Agendamentos exibiam a lista lendo a coleção `clientes` INTEIRA (1.200
   * docs) a cada abertura — uma das causas de estourar a cota diária de
   * leitura do Firestore (ver segundo-cerebro/padroes/dados-e-seguranca.md).
   * Com o nome gravado na própria linha, essas telas mostram tudo sem baixar
   * `clientes`; a coleção só é lida quando alguém abre o seletor de cliente
   * ou o painel de contato de um lead.
   *
   * Custa UMA leitura por gravação — e escrita não é limitada pela cota de
   * leitura que estoura. Se o cliente não existir, devolve {} e nada é
   * gravado (nunca sobrescreve o nome com vazio). A fonte da verdade continua
   * sendo `clientes`; `salvarCliente`/`updateCliente` propagam a correção
   * pros docs que já apontam pro cliente (`propagarNomeClienteDenorm`).
   */
  function extraNomeCliente(idCliente){
    if(!idCliente) return Promise.resolve({});
    return db().collection('clientes').doc(String(idCliente)).get().then(function(snap){
      if(!snap.exists) return {};
      var c=snap.data()||{};
      var nome=c['Nome Razao Social']||c.Nome||'';
      var out={};
      if(nome) out.NomeCliente=nome;
      if(c.Telefone) out.TelefoneCliente=c.Telefone;
      return out;
    }).catch(function(){ return {}; });
  }

  /**
   * Busca SÓ os clientes referenciados por uma lista de ids, em vez da
   * coleção inteira (2026-09-03). Usado por telas que precisam do cliente de
   * cada linha (Planos, Custos da Venda) mas não do cadastro todo — antes
   * baixavam os 1.200 clientes a cada abertura. `in` aceita no máx. 30 ids
   * por query, então quebra em lotes. IDs repetidos são deduplicados.
   */
  function getClientesPorIds(ids){
    var unicos=Object.keys((ids||[]).reduce(function(m,x){ if(x)m[String(x)]=1; return m; },{}));
    if(!unicos.length) return Promise.resolve([]);
    var lotes=[];
    for(var i=0;i<unicos.length;i+=30) lotes.push(unicos.slice(i,i+30));
    return Promise.all(lotes.map(function(lote){
      return db().collection('clientes')
        .where(firebase.firestore.FieldPath.documentId(),'in',lote).get().then(snapshotToArray);
    })).then(function(partes){ return partes.reduce(function(a,b){ return a.concat(b); },[]); });
  }

  /** Reflete um nome/telefone de cliente corrigido nos docs que o
   *  desnormalizaram. Só os poucos docs daquele cliente (where + batch). */
  function propagarNomeClienteDenorm(idCliente,nome,telefone){
    var patch=semUndefined({ NomeCliente:nome||undefined, TelefoneCliente:telefone||undefined });
    if(!idCliente||!Object.keys(patch).length) return Promise.resolve();
    return Promise.all(['funil','vendas','agendamentos'].map(function(col){
      return db().collection(col).where('IdCliente','==',String(idCliente)).get().then(function(snap){
        if(snap.empty) return null;
        var lote=db().batch();
        snap.forEach(function(d){ lote.set(d.ref,patch,{merge:true}); });
        return lote.commit();
      });
    }));
  }

  function getClientesData(){
    return Promise.all([getColecao('clientes'),getColecao('vendedores')]).then(function(r){
      return {ok:true, clientes:r[0], vendedores:r[1]};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }

  function salvarCliente(p){
    var id=p.idCliente;
    if(!id) return Promise.resolve({ok:false,erro:'idCliente é obrigatório.'});
    var doc={
      IdCliente:id,
      'Nome Razao Social':p.nome||'',
      'Tipo Pessoa':p.tipoPessoa||'',
      NomeMae:p.nomeMae||'',
      RG:p.rg||'',
      DataExpedicaoRG:p.dataExpedicaoRg||'',
      DataNascimento:p.dataNascimento||'',
      Telefone:p.telefone||'',
      'CPF ou CNPJ':p.cpfCnpj||'',
      Email:p.email||'',
      Endereco:p.endereco||'',
      CEP:p.cep||'',
      Ocupacao:p.ocupacao||'',
      Renda:p.renda||'',
      'Status Cliente':p.statusCliente||'',
      Origem:p.origem||'',
      'Vendedor Responsavel':p.vendedorResponsavel||'',
      CPFEquatorial:p.cpfEquatorial||'',
      DataNascimentoEquatorial:p.dataNascimentoEquatorial||'',
      EmailEquatorial:p.emailEquatorial||'',
      SenhaEquatorial:p.senhaEquatorial||'',
      NumeroUnidadeGeradora:p.numeroUnidadeGeradora||'',
      UnidadesBeneficiarias:p.unidadesBeneficiarias||[]
    };
    var ref=db().collection('clientes').doc(id);
    return ref.get().then(function(snap){
      var antigo=snap.exists?snap.data():null;
      return ref.set(doc).then(function(){
        // Propagação do nome desnormalizado é fire-and-forget: o cliente já
        // está salvo e as telas abertas já corrigem o mapa em memória
        // (propagarAtualizacaoCliente, js/clientes.js). Os docs persistidos
        // acertam em segundo plano — e, no pior caso, no próximo save.
        var nomeNovo=doc['Nome Razao Social']||'';
        var telNovo=doc.Telefone||'';
        var mudou=antigo&&((antigo['Nome Razao Social']||antigo.Nome||'')!==nomeNovo || (antigo.Telefone||'')!==telNovo);
        if(mudou){
          propagarNomeClienteDenorm(id,nomeNovo,telNovo).catch(function(err){
            console.error('Propagação de NomeCliente desnormalizado falhou:',err);
          });
        }
      });
    }).then(function(){ return {ok:true,idCliente:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  function excluirCliente(p){
    return db().collection('clientes').doc(p.idCliente).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  /**
   * Usada só pelo Gerador de Proposta (legado/proposta.html, 2026-08-25) —
   * ele conhece só um subconjunto dos campos do cliente (nome/cpf/endereco/
   * email/cpfEquatorial/dataNascimentoEquatorial, sem telefone/tipoPessoa/
   * statusCliente/vendedorResponsavel). Por isso usa `{merge:true}` em vez
   * do `.set()` sem merge de salvarCliente — salvarCliente sobrescreveria o
   * doc inteiro e apagaria os campos que essa tela nem conhece.
   */
  function updateCliente(p){
    var id=p.idCliente;
    if(!id) return Promise.resolve({ok:false,erro:'idCliente é obrigatório.'});
    var patch=semUndefined({
      'Nome Razao Social':p.nome,
      'CPF ou CNPJ':p.cpf,
      Endereco:p.endereco,
      Email:p.email,
      Telefone:p.telefone,
      CPFEquatorial:p.cpfEquatorial,
      DataNascimentoEquatorial:p.dataNascimentoEquatorial
    });
    return db().collection('clientes').doc(id).set(patch,{merge:true})
      .then(function(){
        if(p.nome || p.telefone !== undefined){ // fire-and-forget
          propagarNomeClienteDenorm(id,p.nome,p.telefone).catch(function(err){
            console.error('Propagação de NomeCliente desnormalizado falhou:',err);
          });
        }
        return {ok:true,idCliente:id};
      })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  function getVendasData(){
    // funil entra aqui pra alimentar as taxas de conversão médias (Novos
    // Contatos/Conversas/Propostas) direto da movimentação real do funil, em
    // vez do lançamento manual diário que existia antes (ver funil-crm.md).
    // metas/custosVenda: resquício de ANTES dessas coleções existirem de
    // verdade (voltavam sempre vazio, mesmo depois delas ganharem leitura/
    // escrita própria na parte 20) — corrigido pra ler de verdade, senão
    // "Meta do período"/"Previsão de funil"/"Custos de operação" nessa tela
    // ficam zerados pra sempre, mesmo com meta e custo cadastrados.
    // relatorios continua vazio de propósito: é o lançamento manual diário,
    // não usado mais nessa tela (ver funil-crm.md).
    return Promise.all([getColecao('vendedores'),getColecao('vendas'),getColecao('clientes'),getColecao('servicos'),getColecao('funil'),getColecao('metas'),getColecao('custos_venda'),getColecao('metas_individuais')]).then(function(r){
      return {ok:true, vendedores:r[0], vendas:r[1], clientes:r[2], servicos:r[3], funil:r[4],
        metas:r[5], metasIndividuais:r[7], relatorios:[], custosVenda:r[6]};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }

  /**
   * Plano que nasce junto da venda de Plano Anual (2026-12-15). Aplica a regra
   * da tela de Planos (js/plano-regras.js) sobre o cadastro lido na hora.
   */
  function planoParaVenda(p){
    return Promise.all([
      db().collection('clientes').doc(String(p.idCliente)).get(),
      db().collection('planos').where('IdCliente','==',p.idCliente).get()
    ]).then(function(r){
      var falta=window.SGPlanoRegras.faltaEquatorial(r[0].exists?r[0].data():null);
      if(falta.length)throw new Error('Venda não salva. Falta no cadastro do cliente, conta Equatorial: '+falta.join(', ')+'.');
      var vigente=window.SGPlanoRegras.planoAnualVigente(snapshotToArray(r[1]),p.dataVenda);
      return vigente?{planoVigente:vigente}:{plano:window.SGPlanoRegras.planoDaVenda(p)};
    });
  }

  /**
   * Custos do serviço vendido, prontos para custos_venda (2026-12-23, pedido do
   * Felipe). É cópia: mudar o custo no serviço depois não mexe em venda já
   * feita. O ID sai da venda + custo, então repetir o salvamento não duplica.
   * Venda do Cliente Teste 1 é gaveta de custo de escritório, não serviço vendido.
   */
  var ID_CLIENTE_ESCRITORIO='da6dbd89';
  function custosDoServico(p){
    if(!p.idServico||p.idCliente===ID_CLIENTE_ESCRITORIO)return Promise.resolve([]);
    return db().collection('servicos').doc(String(p.idServico)).get().then(function(snap){
      return ((snap.exists&&snap.data().CustosServico)||[]).map(function(c){
        return {IdCusto:p.idVenda+'_'+c.Id,IdVenda:p.idVenda,IdCustoServico:c.Id,Descricao:c.Descricao||'',Valor:paraNumero(c.Valor),
          Status:'Aguardando Pagamento',Data:isoParaBR(p.dataVenda),Categoria:c.Categoria||'',CategoriaOrigem:c.CategoriaOrigem||'manual',
          CriadoEm:new Date().toISOString()};
      });
    });
  }

  function salvarVenda(p){
    var id=p.idVenda;
    if(!id) return Promise.resolve({ok:false,erro:'idVenda é obrigatório.'});
    var doc={
      IdVenda:id, IdCliente:p.idCliente, IdServico:p.idServico, IdVendedor:p.idVendedor,
      DataVenda:p.dataVenda||'', Valor:parseFloat(p.valor)||0
    };
    // Só grava quando veio um array (mesmo vazio): campo ausente = venda ainda
    // não decidida, e continua elegível ao vínculo automático da Cobrança.
    if(Array.isArray(p.osVinculadas))doc.OsVinculadas=p.osVinculadas;
    var ref=db().collection('vendas').doc(id);
    var doPlano={},custosCriados=[];
    // Checa existência ANTES de gravar pra saber se é criação ou edição — a
    // automação de demandas administrativas só roda na criação (editar o
    // valor de uma venda antiga não pode gerar as mesmas demandas de novo).
    // Mesmo padrão do DataCriacao em salvarAgendamento.
    return Promise.all([ref.get(),extraNomeCliente(p.idCliente)]).then(function(r){
      var snap=r[0]; Object.assign(doc,r[1]);
      var ehNovo=!snap.exists;
      // Só quando a venda PASSA a ser de Plano Anual: corrigir uma venda antiga não
      // exige os dados da Equatorial nem mexe no plano que já existe.
      var idPlanoAnual=window.SGPlanoRegras.ID_SERVICO_PLANO_ANUAL;
      var virouPlano=p.idServico===idPlanoAnual&&(ehNovo||snap.data().IdServico!==idPlanoAnual);
      return Promise.all([virouPlano?planoParaVenda(p):{},ehNovo?custosDoServico(p):[]]).then(function(rr){
        var res=rr[0]; doPlano=res; custosCriados=rr[1];
        // Mesmo lote: ou grava a venda, o plano e os custos do serviço, ou nada.
        // merge: editar a venda pelo modal não pode apagar OsVinculadas, que o modal
        // só reenvia quando o bloco "Quitar OS" aparece.
        var lote=db().batch();
        lote.set(ref,doc,{merge:true});
        if(res.plano)lote.set(db().collection('planos').doc(res.plano.IdPlano),res.plano);
        custosCriados.forEach(function(c){ lote.set(db().collection('custos_venda').doc(c.IdCusto),c); });
        return lote.commit();
      }).then(function(){
        if(!ehNovo)return null;
        return gerarDemandasAdmDaVenda(p).catch(function(err){
          // A venda em si já está salva — uma falha na automação não pode
          // desfazer/derrubar o salvamento da venda.
          console.error('Automação de demandas administrativas falhou:',err);
          return null;
        });
      });
    }).then(function(){ return Object.assign({ok:true,idVenda:id,custosCriados:custosCriados.length},doPlano); })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  /**
   * Automação (2026-08-31, pedido do Felipe): toda venda NOVA gera, no
   * pipeline marcado como "AutomacaoVenda", um card por atividade
   * configurada no Serviço vendido (Servico.AtividadesAdm) — ex.: verificar
   * pagamento, verificar assinatura do contrato, monitoramento. Cada
   * atividade é um CARD SEPARADO (não um checklist dentro de um card),
   * confirmado com o Felipe — assim cada uma anda pelas etapas sozinha.
   * Silenciosa por design: sem pipeline de automação configurado, ou sem
   * atividades no Serviço, a venda salva normalmente e nada é criado.
   */
  function gerarDemandasAdmDaVenda(p){
    if(!p.idServico) return Promise.resolve(null);
    return Promise.all([
      db().collection('servicos').doc(String(p.idServico)).get(),
      db().collection('funil_pipelines').where('AutomacaoVenda','==',true).limit(1).get(),
      extraNomeCliente(p.idCliente)
    ]).then(function(r){
      var servico=r[0].exists?r[0].data():null;
      var extraCli=r[2]||{};
      var atividades=(servico&&servico.AtividadesAdm)||[];
      if(!atividades.length||r[1].empty)return null;
      var pipeline=r[1].docs[0].data();
      var idPipeline=r[1].docs[0].id;
      var etapas=(pipeline.Etapas||[]).slice().sort(function(a,b){return (a.Ordem||0)-(b.Ordem||0);});
      if(!etapas.length)return null;
      var primeiraEtapa=etapas[0].Nome;
      var agora=new Date();
      var dataCriacao=agora.getFullYear()+'-'+String(agora.getMonth()+1).padStart(2,'0')+'-'+String(agora.getDate()).padStart(2,'0');
      var lote=db().batch();
      atividades.forEach(function(atividade){
        var rotulo=String(atividade||'').trim();
        if(!rotulo)return;
        var idCard=window.SGId?window.SGId.gerar():String(Date.now())+Math.random().toString(16).slice(2,8);
        lote.set(db().collection('funil').doc(idCard),semUndefined({
          IdOportunidade:idCard, Pipeline:idPipeline, Etapa:primeiraEtapa,
          IdCliente:p.idCliente||'', IdVendedor:p.idVendedor||'', IdServico:p.idServico||'',
          NomeCliente:extraCli.NomeCliente, TelefoneCliente:extraCli.TelefoneCliente,
          AtividadeAdm:rotulo, IdVendaOrigem:p.idVenda||'', IdServicoOrigem:p.idServico||'',
          Observacoes:'', 'Valor Estimado':0, MotivoPerda:'',
          DataCriacao:dataCriacao, CriadoEm:firebase.firestore.FieldValue.serverTimestamp(), Prioridade:false,
          EtapasPassadas:[primeiraEtapa],
          Transicoes:[{Etapa:primeiraEtapa,Em:agora.toISOString()}],
          Atividades:[]
        }));
      });
      return lote.commit();
    });
  }

  // Leva junto os custos que vieram do serviço e ainda não foram pagos: sem a
  // venda, ficariam para sempre em "Aguardando Pagamento". Pago ou lançado à mão, fica.
  function excluirVenda(p){
    return db().collection('custos_venda').where('IdVenda','==',p.idVenda).get().then(function(snap){
      var lote=db().batch();
      lote.delete(db().collection('vendas').doc(p.idVenda));
      snap.forEach(function(d){
        var c=d.data();
        if(c.IdCustoServico&&String(c.Status||'').trim().toLowerCase()!=='pago')lote.delete(db().collection('custos_venda').doc(d.id));
      });
      return lote.commit();
    }).then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  /**
   * Flags de migração (2026-09-03) — doc único `config/migracao`. Hoje só
   * `criadoEmFunil`: fica `true` quando o backfill de _tools/backfill-criado-em.js
   * termina de preencher `CriadoEm` (timestamp) em todos os leads antigos. O
   * Funil só liga a escuta por janela de tempo DEPOIS disso — antes, um
   * `.where('CriadoEm','>=',...)` esconderia todo lead sem o campo (ou seja,
   * todos). Uma leitura por sessão do Funil, irrelevante.
   */
  function getConfigMigracao(){
    return db().collection('config').doc('migracao').get().then(function(snap){
      return {ok:true, migracao:(snap.exists?snap.data():{})||{}};
    }).catch(function(err){ return {ok:false, erro:err.message, migracao:{}}; });
  }

  function getFunilData(){
    // vendas entra só pra alimentar o widget "Taxas de conversão médias"
    // dentro do próprio Funil (2026-08-24) — mesmo widget que já existia
    // em Vendas, agora também na tela onde o vendedor passa o dia.
    return Promise.all([getColecao('vendedores'),getColecao('funil'),getColecao('clientes'),getColecao('servicos'),getColecao('vendas'),getColecao('funil_pipelines')]).then(function(r){
      // funilSLA: removido em 2026-09-03 — nunca foi ligado de verdade
      // (sempre vazio), o prazo por etapa agora mora dentro do próprio
      // funilPipelines[].Etapas[] (DiasAmarelo/DiasVermelho). funilLog
      // continua fixo vazio de propósito, ver comentário de
      // computeDataProcesso em js/funil.js.
      return {ok:true, vendedores:r[0], funil:r[1], clientes:r[2], servicos:r[3], vendas:r[4], funilPipelines:r[5], funilLog:[]};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }

  function salvarFunil(p){
    // O frontend SEMPRE manda idOportunidade (já gera o ID otimista mesmo pra
    // lead novo — mesmo padrão de clientes/vendas), então não dá pra usar
    // "veio idOportunidade?" pra saber se é criação. Em vez disso, confere se
    // o documento já existe de verdade no Firestore antes de decidir se grava
    // DataCriacao agora ou preserva a que já estava lá.
    var id=p.idOportunidade||(window.SGId?window.SGId.gerar():String(Date.now()));
    var ref=db().collection('funil').doc(id);
    return Promise.all([ref.get(),extraNomeCliente(p.idCliente)]).then(function(r){
      var snap=r[0], extraCli=r[1]||{};
      var agora=new Date();
      // Só registra uma transição de verdade se a etapa MUDOU (ou é a
      // primeira gravação) — sem essa checagem, editar só a observação/valor
      // de um lead (sem mudar de etapa) registraria uma transição falsa toda
      // vez, inflando "tempo médio" e "já passaram" sem o lead ter se
      // movido de verdade.
      var etapaMudou=!snap.exists||snap.data().Etapa!==p.etapa;
      var doc=semUndefined({
        IdOportunidade:id, IdCliente:p.idCliente, IdVendedor:p.idVendedor, IdServico:p.idServico||'',
        Etapa:p.etapa, Observacoes:p.observacoes||'', 'Valor Estimado':parseFloat(p.valorEstimado)||0,
        MotivoPerda:p.motivoPerda||'',
        // Tipo da perda (js/perda-categorias.js, 2026-11-03). Só grava se veio,
        // para uma gravação de outra tela não apagar o tipo já classificado.
        TipoPerda:p.tipoPerda, TipoPerdaOrigem:p.tipoPerdaOrigem,
        // Nome/telefone do cliente desnormalizados (2026-09-03) — ver
        // extraNomeCliente lá em cima. undefined quando o cliente não foi
        // achado, e semUndefined tira o campo (nunca grava nome vazio).
        NomeCliente:extraCli.NomeCliente, TelefoneCliente:extraCli.TelefoneCliente,
        // Timestamp de verdade da criação (2026-09-03) — o DataCriacao string
        // fica pra exibição/compatibilidade, mas está em dois formatos
        // misturados ("dd/mm/aaaa" da migração de 24/08, "aaaa-mm-dd" depois)
        // e não serve pra query de intervalo no servidor. Só grava na criação.
        // Ver assinarColecao(...,{construirQuery}) em js/sg-auth.js e o
        // backfill _tools/backfill-criado-em.js.
        CriadoEm: snap.exists?undefined:firebase.firestore.FieldValue.serverTimestamp(),
        // Pipeline (2026-08-31): qual funil esse card pertence — Comercial,
        // Administrativo, Expansão... Só grava se veio no payload, pra uma
        // gravação antiga (ou de outra tela) nunca zerar o pipeline de um
        // card que já existe.
        Pipeline: p.pipeline||undefined,
        AtividadeAdm: p.atividadeAdm||undefined,
        // Origem do lead (2026-09-29): 'Site' quando vem da antessala leads_site
        // (js/leads-site-motor.js). Só grava se veio no payload, pra nenhuma
        // outra tela zerar a origem de um lead que já tem.
        Origem: p.origem||undefined,
        // Nome de quem já cuidava do cliente antes deste lead do site (só informativo).
        VendedorAnterior: p.vendedorAnterior||undefined,
        // Resultado do lead do site, marcado na tela "Funil do site": 'comprou' ou
        // 'nao_comprou' ('' limpa, se o lead volta pra uma etapa aberta). É o dado que
        // um dia alimenta o Pixel/API de Conversões do Facebook (ver plano do site, fase 6).
        ConversaoSite: p.conversaoSite,
        ConversaoEm: p.conversaoEm,
        CopiadoDeOportunidade: p.copiadoDeOportunidade||undefined,
        DataCriacao: snap.exists?undefined:(agora.getFullYear()+'-'+String(agora.getMonth()+1).padStart(2,'0')+'-'+String(agora.getDate()).padStart(2,'0')),
        // Acumula toda etapa por onde o lead já passou (não sobrescreve —
        // arrayUnion só soma), pro "Relatório do funil" saber quantos leads
        // JÁ passaram por uma etapa, não só quantos estão nela agora. Leads
        // criados antes dessa mudança só começam a acumular a partir da
        // próxima vez que mudarem de etapa — não tem histórico retroativo.
        EtapasPassadas: etapaMudou?firebase.firestore.FieldValue.arrayUnion(p.etapa):undefined,
        // Histórico COM horário de cada transição — separado de
        // EtapasPassadas (que só marca presença, sem quando) porque
        // "tempo médio por etapa" precisa saber quando cada troca aconteceu,
        // não só que aconteceu.
        Transicoes: etapaMudou?firebase.firestore.FieldValue.arrayUnion({Etapa:p.etapa,Em:agora.toISOString()}):undefined,
        // Posição manual de drag-and-drop (millis) — preserva onde o card
        // foi solto no kanban; null limpa (nunca foi arrastado manualmente).
        OrdemKanban: (typeof p.ordemKanban==='number')?p.ordemKanban:undefined,
        // Supervisor de vendas (2026-11-05, js/supervisor-regras.js): data e hora
        // do próximo contato e a hora da pergunta "qual a próxima data?".
        ProximoContatoEm: campoSupervisor(p.proximoContatoEm),
        DatasMarcadas: snap.exists&&snap.data().ProximoContatoEm===p.proximoContatoEm?undefined:dataMarcada(p.proximoContatoEm),
        SupervisorPerguntaEm: campoSupervisor(p.supervisorPerguntaEm)
      });
      return ref.set(doc,{merge:true});
    }).then(function(){ resolverAvisoSupervisor(p.resolverAviso); return {ok:true,idOportunidade:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  function excluirFunil(p){
    return db().collection('funil').doc(p.idOportunidade).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  /**
   * Pipelines do Funil (2026-08-31) — Comercial/Administrativo/Expansão e
   * quaisquer outros que o Felipe criar pela tela. Cada pipeline guarda seu
   * próprio conjunto de Etapas ({Nome,Ordem,Papel}); "Papel" (''/'proposta'/
   * 'ganho'/'perdido') é o que substitui as comparações antes hardcoded
   * (etapa==='Ganho'/'Perdido') — assim qualquer pipeline ganha cor de
   * coluna, "Motivo da perda" e contagem de conversão sem código novo.
   */
  function salvarFunilPipeline(p){
    var id=p.idPipeline||(window.SGId?window.SGId.gerar():String(Date.now()));
    var doc=semUndefined({
      IdPipeline:id,
      Nome:p.nome||'',
      Ordem:parseInt(p.ordem,10)||0,
      Protegido:!!p.protegido,
      AutomacaoVenda:!!p.automacaoVenda,
      Etapas:p.etapas||[]
    });
    // Só um pipeline pode receber as demandas automáticas de venda — se esse
    // está assumindo o papel, tira dos outros na mesma gravação (senão a
    // automação teria que "escolher" entre dois e o resultado viraria sorteio).
    var pre=p.automacaoVenda
      ? db().collection('funil_pipelines').where('AutomacaoVenda','==',true).get().then(function(snap){
          var lote=db().batch(); var mexeu=false;
          snap.forEach(function(d){ if(d.id!==id){ lote.set(d.ref,{AutomacaoVenda:false},{merge:true}); mexeu=true; } });
          return mexeu?lote.commit():null;
        })
      : Promise.resolve();
    return pre.then(function(){ return db().collection('funil_pipelines').doc(id).set(doc,{merge:true}); })
      .then(function(){ return {ok:true,idPipeline:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  function excluirFunilPipeline(p){
    var id=p.idPipeline;
    if(!id) return Promise.resolve({ok:false,erro:'idPipeline é obrigatório.'});
    return db().collection('funil_pipelines').doc(id).get().then(function(snap){
      if(snap.exists&&snap.data().Protegido){
        return {ok:false,erro:'Esse pipeline é protegido e não pode ser excluído.'};
      }
      // Não deixa excluir um pipeline que ainda tem card dentro — senão os
      // cards ficariam órfãos, invisíveis em qualquer aba.
      return db().collection('funil').where('Pipeline','==',id).limit(1).get().then(function(usos){
        if(!usos.empty){
          return {ok:false,erro:'Esse pipeline ainda tem cards dentro. Mova ou exclua os cards antes de excluir o pipeline.'};
        }
        return db().collection('funil_pipelines').doc(id).delete().then(function(){ return {ok:true}; });
      });
    }).catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // Atividade do Funil (2026-08-26): mesmo padrão de Transicoes (arrayUnion
  // direto no doc, sem subcoleção) — Tipo/Em/Observacao por registro.
  // proximoContatoEm e supervisorPerguntaEm (opcionais) vão na mesma gravação da
  // tentativa: o celular pode suspender a página quando o WhatsApp abre. O mesmo
  // vale para moverAoEnviar ({de, para}): muda a etapa se o lead ainda está em `de`.
  function registrarAtividadeFunil(p){
    var ref=db().collection('funil').doc(p.idOportunidade);
    function campos(etapaAtual){
      var agora=new Date().toISOString(), m=p.moverAoEnviar, uniao=firebase.firestore.FieldValue.arrayUnion;
      var mover=!!m&&String(etapaAtual||'').trim()===m.de;
      return semUndefined({
        Etapa:mover?m.para:undefined,
        EtapasPassadas:mover?uniao(m.para):undefined,
        Transicoes:mover?uniao({Etapa:m.para,Em:agora}):undefined,
        ProximoContatoEm:campoSupervisor(p.proximoContatoEm),
        DatasMarcadas:dataMarcada(p.proximoContatoEm),
        SupervisorPerguntaEm:campoSupervisor(p.supervisorPerguntaEm),
        // Origem (2026-11-05): 'supervisor' na tentativa do Enviar do aviso, ver
        // TENTATIVA_ZERA_PRAZO em js/supervisor-regras.js. Sem origem, igual a antes.
        Atividades: uniao(semUndefined({Tipo:p.tipo,Em:agora,Observacao:p.observacao||'',Origem:p.origem||undefined}))
      });
    }
    // Uma tentativa por cliente por dia (2026-12-30): relê o lead na hora de
    // gravar, porque outra aba ou outro aparelho pode ter registrado antes.
    var M=window.SupervisorMensagens, repetida='';
    var gravar=(p.tipo==='Tentativa de Contato'&&M)
      ? db().runTransaction(function(t){
          return t.get(ref).then(function(snap){
            repetida=M.avisoTentativaDeHoje(snap.data(),Date.now());
            if(!repetida)t.update(ref,campos((snap.data()||{}).Etapa));
          });
        })
      : ref.update(campos());
    return gravar.then(function(){
      if(repetida)return {ok:false,jaRegistrada:true,erro:repetida};
      resolverAvisoSupervisor(p.resolverAviso); return {ok:true};
    }).catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // Supervisor de vendas (2026-11-05). Campo em ms: número grava, null apaga,
  // ausente não mexe (outra tela que salva o lead não zera a data).
  function campoSupervisor(v){
    if(v===null)return firebase.firestore.FieldValue.delete();
    return typeof v==='number'&&isFinite(v)?v:undefined;
  }
  // Histórico de quando cada próxima data foi marcada (30/12/2026), para a aba
  // Indicadores do Funil: ProximoContatoEm é sobrescrito e não guarda isso.
  function dataMarcada(v){
    return typeof v==='number'&&isFinite(v)?firebase.firestore.FieldValue.arrayUnion({Em:Date.now(),Para:v}):undefined;
  }
  // Marca o aviso do sininho como resolvido na hora, para sumir da contagem.
  // Se a escrita falhar, a varredura do Apps Script resolve na próxima volta
  // (ela confere o lead), então o erro não volta para a tela.
  function resolverAvisoSupervisor(idAviso){
    if(!idAviso)return;
    db().collection('notificacoes').doc(String(idAviso)).set({resolvidaEm:Date.now()},{merge:true}).catch(function(err){
      console.warn('Aviso '+idAviso+' fica para a varredura resolver: '+err.message);
    });
  }
  // Data do próximo contato sem mexer na etapa (pergunta do sininho e Enviar).
  function atualizarProximoContatoFunil(p){
    var campos=semUndefined({
      ProximoContatoEm:campoSupervisor(p.proximoContatoEm),
      DatasMarcadas:dataMarcada(p.proximoContatoEm),
      SupervisorPerguntaEm:campoSupervisor(p.supervisorPerguntaEm)
    });
    return db().collection('funil').doc(p.idOportunidade).update(campos)
      .then(function(){ resolverAvisoSupervisor(p.resolverAviso); return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // Chave "Prioridade" — separada de salvarFunil de propósito: não deve
  // gerar uma Transicao nem mexer em Etapa, só marcar/desmarcar.
  function atualizarPrioridadeFunil(p){
    return db().collection('funil').doc(p.idOportunidade).set({Prioridade:!!p.prioridade},{merge:true})
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // Tipo da perda que o Jev devolveu depois de o lead já ter sido movido:
  // só esses dois campos, sem Transicao nem Etapa (mesma ideia da prioridade).
  function atualizarTipoPerdaFunil(p){
    return db().collection('funil').doc(p.idOportunidade).set({TipoPerda:p.tipoPerda||'',TipoPerdaOrigem:p.tipoPerdaOrigem||''},{merge:true})
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  /**
   * Propostas (legado/proposta.html, 2026-08-25 — coleção nova, a aba
   * "Propostas" da planilha nunca tinha sido migrada porque não existia
   * tela nenhuma que a usasse de verdade até agora). `Blocos` é gravado
   * como STRING (JSON.stringify) porque é assim que o gerador de proposta
   * já lê de volta (JSON.parse(p.Blocos||'[]')) — manter esse formato em
   * vez de virar array de verdade evita ter que mexer na tela também.
   */
  function getPropostas(p){
    if(p&&p.id){
      return db().collection('propostas').doc(p.id).get().then(function(doc){
        return {ok:true, proposta:doc.exists?doc.data():null};
      }).catch(function(err){ return {ok:false, erro:err.message}; });
    }
    return getColecao('propostas').then(function(lista){
      return {ok:true, propostas:lista};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }

  function salvarProposta(p){
    var criando=!p.id;
    var id=p.id||(window.SGId?window.SGId.gerar():String(Date.now()));
    var ref=db().collection('propostas').doc(id);
    var doc=semUndefined({
      IdProposta:id, Numero:p.numero, Data:p.data, IdOportunidade:p.idOportunidade,
      NomeCliente:p.nomeCliente, IdVendedor:p.idVendedor, NomeVendedor:p.nomeVendedor,
      TotalServicos:p.totalServicos, TotalDeslocamento:p.totalDeslocamento, Total:p.total,
      Blocos:JSON.stringify(p.blocos||[]), Observacoes:p.observacoes, Status:p.status, Perda:p.perda,
      LinkProposta:(p.baseUrl||'')+'?propostaId='+id
    });
    return ref.set(doc,{merge:true})
      .then(function(){ return {ok:true, id:id, link:doc.LinkProposta, acao:criando?'criado':'atualizado'}; })
      .catch(function(err){ return {ok:false, erro:err.message}; });
  }

  // A equipe consulta o histórico. Só o autor altera a proposta.
  function autorPropostaExpansao(){
    var usuario=firebase.auth().currentUser;
    if(!usuario||usuario.isAnonymous)throw new Error('Entre no ERP para acessar as propostas de expansão.');
    return usuario.uid;
  }

  async function getPropostasExpansao(p){
    try{
      autorPropostaExpansao();
      var col=db().collection('propostas_expansao');
      if(p&&p.id){
        var doc=await col.doc(String(p.id)).get({source:'server'});
        return {ok:true, proposta:doc.exists?doc.data():null};
      }
      var lista=await col.get({source:'server'});
      return {ok:true, propostas:snapshotToArray(lista)};
    }catch(err){ return {ok:false, erro:err.message}; }
  }

  var CAMPOS_PROPOSTA_EXPANSAO=[
    'Numero','Data','Status','IdCliente','NomeCliente','IdVendedor','NomeVendedor',
    'Observacoes','Fatura','UsinaAtual','Expansao','Resumo','VersaoCalculo'
  ];
  var CAMPOS_CALCULO_EXPANSAO=['IdCliente','Fatura','UsinaAtual','Expansao','Resumo','VersaoCalculo'];
  var CAMPOS_GERACAO_EXPANSAO=[
    'AnoFioB','PercentualFioBGD2','FonteFioBPercentual','TarifaFioB','ResolucaoTarifaria',
    'VigenciaInicio','VigenciaFim','AliquotaICMS','AliquotaPIS','AliquotaCofins',
    'OrigemTributos','ParametrosTarifarios'
  ];
  var ESTADOS_PROPOSTA_EXPANSAO=['Rascunho','Enviada','Aceita','Recusada'];

  function camposExpansao(fonte,campos){
    var dados={};
    campos.forEach(function(campo){
      if(fonte[campo]!==undefined)dados[campo]=fonte[campo];
    });
    return dados;
  }

  function mesmoDadoExpansao(a,b){
    if(a===b)return true;
    if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
    var chaves=Object.keys(a);
    return chaves.length===Object.keys(b).length&&chaves.every(function(chave){
      return Object.prototype.hasOwnProperty.call(b,chave)&&mesmoDadoExpansao(a[chave],b[chave]);
    });
  }

  function anexosPropostaExpansao(anexos){
    var dados={};
    ['Documento','Fatura'].forEach(function(tipo){
      var anexo=anexos[tipo];
      if(anexo==null)return;
      var id=anexo.DriveFileId, mime=anexo.Mime;
      if(typeof id!=='string'||id.length>150||!/^[A-Za-z0-9_-]+$/.test(id)
        ||typeof anexo.Nome!=='string'||!anexo.Nome.trim()||anexo.Nome.length>255
        ||!(tipo==='Fatura'?mime==='application/pdf':['application/pdf','image/jpeg','image/png'].includes(mime))
        ||!Number.isInteger(anexo.Tamanho)||anexo.Tamanho<1||anexo.Tamanho>10*1024*1024){
        throw new Error('Revise os dados do anexo '+tipo.toLowerCase()+'.');
      }
      dados[tipo]={DriveFileId:id, DriveLink:'https://drive.google.com/file/d/'+id+'/view',
        Nome:anexo.Nome, Mime:mime, Tamanho:anexo.Tamanho};
    });
    return dados;
  }

  async function salvarPropostaExpansao(p){
    try{
      var uid=autorPropostaExpansao(), col=db().collection('propostas_expansao');
      var ref=p.id?col.doc(String(p.id)):col.doc();
      var entrada=camposExpansao(p.proposta||{},CAMPOS_PROPOSTA_EXPANSAO);
      if(p.proposta&&p.proposta.Anexos!==undefined)entrada.Anexos=anexosPropostaExpansao(p.proposta.Anexos||{});

      var resultado=await db().runTransaction(async function(tx){
        var snap=await tx.get(ref), anterior=snap.exists?snap.data():{};
        if(snap.exists&&anterior.OwnerUid!==uid)throw new Error('Esta proposta pertence a outro usuário.');
        if(snap.exists?anterior.VersaoRegistro!==p.versaoEsperada:p.versaoEsperada!=null){
          throw new Error('A proposta mudou em outra sessão. Reabra o registro antes de salvar.');
        }

        var status=entrada.Status||anterior.Status||'Rascunho';
        if(!ESTADOS_PROPOSTA_EXPANSAO.includes(status))throw new Error('Selecione um status válido.');
        var timestamp=firebase.firestore.FieldValue.serverTimestamp();
        var patch=Object.assign({},entrada,{
          IdPropostaExpansao:ref.id, OwnerUid:uid, Status:status, AtualizadoEm:timestamp,
          VersaoRegistro:(anterior.VersaoRegistro||0)+1
        });
        if(!snap.exists)patch.CriadoEm=timestamp;

        var possuiGeracao=!!anterior.Geracao;
        var novaGeracao=p.recalcular===true||(!possuiGeracao&&(p.gerar===true||status!=='Rascunho'));
        if(possuiGeracao&&!novaGeracao&&CAMPOS_CALCULO_EXPANSAO.some(function(campo){
          return Object.prototype.hasOwnProperty.call(entrada,campo)&&!mesmoDadoExpansao(entrada[campo],anterior[campo]);
        })){
          throw new Error('Use Recalcular para alterar os dados de uma proposta já gerada.');
        }
        if(novaGeracao){
          if(!p.geracao||!entrada.Resumo)throw new Error('Calcule o resultado e revise os parâmetros antes de gerar.');
          patch.Geracao=camposExpansao(p.geracao,CAMPOS_GERACAO_EXPANSAO);
          patch.Geracao.DataGeracao=timestamp;
          if(possuiGeracao){
            patch.GeracoesAnteriores=(anterior.GeracoesAnteriores||[]).concat([
              {Geracao:anterior.Geracao, Resumo:anterior.Resumo}
            ]);
          }
        }

        // Update substitui cada mapa entregue. Um anexo removido não reaparece pelo merge.
        if(snap.exists)tx.update(ref,patch);
        else tx.set(ref,patch);
        return {ok:true, id:ref.id, acao:snap.exists?'atualizado':'criado',
          versao:patch.VersaoRegistro, novaGeracao:novaGeracao};
      });

      if(resultado.novaGeracao){
        try{
          var salvo=await ref.get({source:'server'});
          var proposta=salvo.data();
          if(proposta&&proposta.VersaoRegistro===resultado.versao)resultado.proposta=proposta;
        }catch(err){
          // O salvamento terminou. Se a leitura falhar, o PDF pode reabrir o registro.
        }
      }
      return resultado;
    }catch(err){ return {ok:false, erro:err.message}; }
  }

  // Referência GD II usada quando a fatura do cliente não traz a parcela GD II.
  // Toda fatura lida com a parcela atualiza a referência (se for do mesmo mês ou mais nova);
  // a equipe também pode editar. Cada gravação deixa uma cópia no histórico.
  var CAMPOS_REFERENCIA_GD2=['Referencia','TarifaSemTributos','PrecoComTributos','PisCofinsPorKWh','IcmsPorKWh'];

  async function salvarReferenciaGD2(p){
    try{
      var uid=autorPropostaExpansao();
      var r=(p&&p.referencia)||{}, origem=p&&p.origem;
      var positivo=function(n){return typeof n==='number'&&isFinite(n)&&n>0&&n<=5;};
      var opcional=function(n){return n===null||n===undefined||positivo(n);};
      var texto=function(s,max){return typeof s==='string'&&s.trim()?s.trim().slice(0,max):null;};
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(r.referencia||'')||!positivo(r.tarifaSemTributos)
        ||!positivo(r.precoComTributos)||r.precoComTributos<=r.tarifaSemTributos
        ||!opcional(r.pisCofinsPorKWh)||!opcional(r.icmsPorKWh)
        ||['fatura','manual'].indexOf(origem)<0||!texto(r.fonte,200)){
        throw new Error('Revise o mês, as tarifas e a fonte da referência GD II.');
      }
      var dados={
        Referencia:r.referencia, TarifaSemTributos:r.tarifaSemTributos, PrecoComTributos:r.precoComTributos,
        PisCofinsPorKWh:positivo(r.pisCofinsPorKWh)?r.pisCofinsPorKWh:null,
        IcmsPorKWh:positivo(r.icmsPorKWh)?r.icmsPorKWh:null,
        Subclasse:texto(r.subclasse,60), Modalidade:texto(r.modalidade,60),
        Fonte:texto(r.fonte,200), Origem:origem
      };
      var ref=db().collection('expansao_referencias').doc('gd2');
      return await db().runTransaction(async function(tx){
        var snap=await tx.get(ref), atual=snap.exists?snap.data():null;
        if(atual&&origem==='fatura'&&(atual.Referencia>dados.Referencia||CAMPOS_REFERENCIA_GD2.every(function(c){
          return atual[c]===dados[c];
        }))){
          return {ok:true, alterada:false};
        }
        var registro=Object.assign({},dados,{
          AtualizadoEm:firebase.firestore.FieldValue.serverTimestamp(), AtualizadoPor:uid,
          AtualizadoPorNome:texto(p.nomeUsuario,120)||''
        });
        tx.set(ref,registro);
        tx.set(db().collection('expansao_referencias_historico').doc(),Object.assign({},registro,{
          Anterior:atual?camposExpansao(atual,CAMPOS_REFERENCIA_GD2.concat(['Fonte','Origem'])):null
        }));
        return {ok:true, alterada:true};
      });
    }catch(err){ return {ok:false, erro:err.message}; }
  }


  function paraNumero(v){
    if(v===''||v===null||v===undefined)return 0;
    if(typeof v==='number')return v;
    var n=parseFloat(String(v).replace(',','.'));
    return isNaN(n)?0:n;
  }

  // ── Usuários (tela "Usuários do Sistema") ──
  // vendedores já é 100% Firestore desde o piloto original (é a coleção que
  // sustenta o próprio login); essa tela só lista/edita o que já existe lá.
  // Criar um vendedor NOVO por aqui grava o documento, mas não cria conta no
  // Firebase Auth (isso exigiria Admin SDK/Cloud Function) — a pessoa só
  // consegue logar de verdade se alguém criar o Auth dela separadamente.
  function listVendedoresAdmin(){
    return getColecao('vendedores').then(function(vendedores){
      return {ok:true, vendedores:vendedores};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }
  // Lista liberada da notificação obrigatória (2026-11-06): a gestão decide na
  // tela Usuários quem pode usar o ERP e o app do técnico sem notificação
  // (ex.: o navegador do Claude, que não recebe push). Só esse campo.
  function atualizarLiberadoNotificacao(p){
    var id=p.idVendedor;
    if(!id) return Promise.resolve({ok:false,erro:'idVendedor é obrigatório.'});
    // Acha o cadastro pelo IdVendedor (não cria documento novo se não achar).
    return db().collection('vendedores').where('IdVendedor','==',String(id)).limit(1).get().then(function(snap){
      if(snap.empty)return {ok:false,erro:'Cadastro não encontrado.'};
      return snap.docs[0].ref.update({LiberadoNotificacao:!!p.liberado}).then(function(){ return {ok:true}; });
    }).catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function salvarVendedor(p){
    var id=p.idVendedor;
    if(!id) return Promise.resolve({ok:false,erro:'idVendedor é obrigatório.'});
    var doc={IdVendedor:id, Nome:p.nome||'', Email:p.email||'', Telefone:p.telefone||'', Tipo:p.tipo||'', Status:p.status||'Ativo'};
    if(p.fotoPerfil){
      if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.fotoPerfil)||p.fotoPerfil.length>=80000)
        return Promise.resolve({ok:false,erro:'Foto de perfil inválida ou muito grande.'});
      doc.FotoPerfil=p.fotoPerfil;
    }
    return db().collection('vendedores').doc(id).set(doc,{merge:true})
      .then(function(){ return {ok:true,idVendedor:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // ── Serviços (catálogo de serviços + checklist do técnico) ──
  // servicos/templates já são Firestore de verdade (usados por Vendas/Funil
  // e pelo checklist do app do técnico) — essa tela é quem cadastra/edita.
  function getServicosData(){
    return Promise.all([getColecao('servicos'),getColecao('templates')]).then(function(r){
      return {ok:true, servicos:r[0], templates:r[1]};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }
  function salvarServico(p){
    var id=p.idServico;
    if(!id) return Promise.resolve({ok:false,erro:'idServico é obrigatório.'});
    var doc={
      IdServico:id, 'Nome Servico':p.nomeServico||'', 'Tipo Cobranca':p.tipoCobranca||'',
      TipoServico:p.tipoServico||'', Descricao:p.descricao||'',
      Valor:paraNumero(p.valor), ValorPorModulo:paraNumero(p.valorPorModulo),
      // Atividades que uma venda desse serviço gera no pipeline
      // administrativo (2026-08-31) — ver gerarDemandasAdmDaVenda.
      AtividadesAdm:p.atividadesAdm||[]
    };
    var novas=p.categoriasNovas||[];
    // Custos do serviço (2026-12-23): espelho copiado para cada venda nova, ver
    // custosDoServico. Só entra quando veio, para tela antiga aberta não apagar.
    if(Array.isArray(p.custosServico)){
      var invalido=p.custosServico.some(function(c){
        return !c.Id||!c.Descricao||!(paraNumero(c.Valor)>0)||!(window.SGDre&&window.SGDre.ehCategoriaValida(c.Categoria)||novas.some(function(n){return n.id===c.Categoria;}));
      });
      if(invalido)return Promise.resolve({ok:false,erro:'Custo do serviço incompleto: confira observação, valor e categoria.'});
      doc.CustosServico=p.custosServico.map(function(c){
        return {Id:c.Id,Descricao:c.Descricao,Valor:paraNumero(c.Valor),Categoria:c.Categoria,CategoriaOrigem:c.CategoriaOrigem||'manual'};
      });
    }
    // Mesmo lote: o serviço nunca aponta para uma categoria que não foi criada.
    var lote=db().batch();
    lote.set(db().collection('servicos').doc(id),doc,{merge:true});
    if(novas.length){
      var mapa={};
      novas.forEach(function(n){ mapa[n.id]={Nome:n.nome,Grupo:n.grupo,CriadaEm:new Date().toISOString(),CriadaPor:(window.SG_SESSION&&window.SG_SESSION.idVendedor)||''}; });
      lote.set(db().collection('config').doc('dre_categorias'),{Categorias:mapa},{merge:true});
    }
    return lote.commit()
      .then(function(){ return {ok:true,idServico:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirServico(p){
    return db().collection('servicos').doc(p.idServico).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function salvarTemplate(p){
    var id=p.idTemplate;
    if(!id) return Promise.resolve({ok:false,erro:'idTemplate é obrigatório.'});
    var doc={
      IdTemplate:id, IdServico:p.idServico||'', Ordem:paraNumero(p.ordem),
      TextoPergunta:p.textoPergunta||'', TipoInput:p.tipoInput||'Texto',
      OpcoesEnum:p.opcoesEnum||'', Obrigatorio:!!p.obrigatorio
    };
    return db().collection('templates').doc(id).set(doc,{merge:true})
      .then(function(){ return {ok:true,idTemplate:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirTemplate(p){
    return db().collection('templates').doc(p.idTemplate).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // ── Catálogo Solar (módulos/inversores) ──
  // Mesmas coleções e mesmo mapeamento de campos já usados por
  // tecnico-router.js (getCatalogoProdutos/salvarModulo/salvarInversor) —
  // um módulo/inversor cadastrado por qualquer um dos dois apps aparece no
  // outro, porque é a mesma coleção do Firestore.
  function getCatalogoProdutos(){
    return Promise.all([getColecao('produtos_modulos'),getColecao('produtos_inversores')]).then(function(r){
      return {ok:true, modulos:r[0], inversores:r[1].map(function(inv){
        var out=Object.assign({},inv); out.mpptsConfig=inv.mpptsConfig||[]; return out;
      })};
    }).catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function salvarModulo(p){
    var modelo=String(p.modelo||'').trim();
    if(!modelo) return Promise.resolve({ok:false,erro:'Modelo do módulo é obrigatório.'});
    var id=p.idModulo||(window.SGId?window.SGId.gerar():String(Date.now()));
    var ref=db().collection('produtos_modulos').doc(id);
    return ref.get().then(function(snap){
      var agora=new Date().toISOString();
      var doc=semUndefined({
        IdModulo:id, Marca:p.marca||'', Modelo:modelo,
        AlturaM:paraNumero(p.alturaM), LarguraM:paraNumero(p.larguraM), PotenciaW:paraNumero(p.potenciaW),
        VocV:paraNumero(p.vocV), IscA:paraNumero(p.iscA), PesoKg:paraNumero(p.pesoKg),
        DataAtualizacao:agora, DataCriacao: snap.exists?undefined:agora
      });
      return ref.set(doc,{merge:true});
    }).then(function(){ return {ok:true,idModulo:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirModulo(p){
    return db().collection('produtos_modulos').doc(p.idModulo).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function salvarInversor(p){
    var modelo=String(p.modelo||'').trim();
    if(!modelo) return Promise.resolve({ok:false,erro:'Modelo do inversor é obrigatório.'});
    var id=p.idInversor||(window.SGId?window.SGId.gerar():String(Date.now()));
    var ref=db().collection('produtos_inversores').doc(id);
    return ref.get().then(function(snap){
      var agora=new Date().toISOString();
      var doc=semUndefined({
        IdInversor:id, Marca:p.marca||'', Modelo:modelo,
        PotenciaMaxCC_W:paraNumero(p.potenciaMaxCC_W), PotenciaNomCC_W:paraNumero(p.potenciaNomCC_W),
        TensaoEntradaMaxV:paraNumero(p.tensaoEntradaMaxV), MpptMinV:paraNumero(p.mpptMinV), MpptMaxV:paraNumero(p.mpptMaxV),
        StartupV:paraNumero(p.startupV), NumMppts:paraNumero(p.numMppts), mpptsConfig:p.mpptsConfig||[],
        PotenciaAtivaNomCA_W:paraNumero(p.potenciaAtivaNomCA_W), TensaoCANominalV:paraNumero(p.tensaoCANominalV),
        CorrenteMaxCA_A:paraNumero(p.correnteMaxCA_A), Fases:p.fases||'',
        DataAtualizacao:agora, DataCriacao: snap.exists?undefined:agora
      });
      return ref.set(doc,{merge:true});
    }).then(function(){ return {ok:true,idInversor:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirInversor(p){
    return db().collection('produtos_inversores').doc(p.idInversor).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // ── Agendamentos (visão do admin — todos os técnicos, não só 1) ──
  // Mesma coleção `agendamentos` que o app do técnico já usa de verdade
  // (tecnico-router.js) — um agendamento criado num app aparece no outro.
  function getAgendamentosData(){
    return Promise.all([
      getColecao('agendamentos'),getColecao('clientes'),getColecao('vendedores'),
      getColecao('servicos'),getColecao('templates')
    ]).then(function(r){
      return {ok:true, agendamentos:r[0], clientes:r[1], vendedores:r[2], servicos:r[3], templates:r[4], respostas:[]};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }
  function getRespostasAgendamentosVendedor(p){
    var ids=p.idsAgendamentos||[];
    if(!ids.length) return Promise.resolve({ok:true,respostas:[]});
    return db().collection('agendamentos_respostas').where('IdAgendamento','in',ids.slice(0,30)).get()
      .then(snapshotToArray)
      .then(function(respostas){ return {ok:true, respostas:respostas}; })
      .catch(function(err){ return {ok:false, erro:err.message}; });
  }
  // Respostas do técnico editadas pelo admin (2026-09-24): antes essas 3
  // actions caíam no Apps Script antigo, que já não acha o agendamento na
  // planilha depois da migração ("Sem permissão para essa ordem de serviço").
  // Mesmo doc/campos do app do técnico (tecnico-router.js): idAgendamento_idTemplate.
  // Diferente do app do técnico, NÃO recalcula o status automático — o admin
  // já tem o campo de status manual, e editar uma resposta não deve reabrir/
  // fechar a OS por conta própria.
  function salvarRespostasAgendamento(p){
    var idAg=p.idAgendamento, respostas=p.respostas||[];
    if(!idAg) return Promise.resolve({ok:false,erro:'idAgendamento é obrigatório.'});
    return getColecao('templates').then(function(templates){
      var tplById={}; templates.forEach(function(t){ if(t.IdTemplate)tplById[t.IdTemplate]=t; });
      var batch=db().batch();
      respostas.forEach(function(r){
        if(!r.idTemplate)return;
        var tpl=tplById[r.idTemplate];
        var tipo=tpl?String(tpl.TipoInput||'').trim():'Texto';
        var idDoc=idAg+'_'+r.idTemplate;
        var patch={IdResposta:idDoc,IdAgendamento:idAg,IdTemplate:r.idTemplate};
        patch[tipo==='Number'?'RespostaQuantidade':'RespostaTexto']=(r.resposta===undefined||r.resposta===null)?'':r.resposta;
        batch.set(db().collection('agendamentos_respostas').doc(idDoc),patch,{merge:true});
      });
      return batch.commit();
    }).then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function uploadFotoResposta(p){
    if(!p.idAgendamento||!p.idTemplate||!p.base64) return Promise.resolve({ok:false,erro:'Dados incompletos.'});
    var dataUri='data:'+(p.mimeType||'image/jpeg')+';base64,'+p.base64;
    // Limite de ~1MiB por documento do Firestore (mesma rede de segurança do app do técnico).
    if(dataUri.length>900000) return Promise.resolve({ok:false,erro:'Foto muito grande mesmo depois de comprimida — tente de novo com outra.'});
    var idDoc=p.idAgendamento+'_'+p.idTemplate;
    return db().collection('agendamentos_respostas').doc(idDoc).set({
      IdResposta:idDoc,IdAgendamento:p.idAgendamento,IdTemplate:p.idTemplate,RespostaFoto:dataUri
    },{merge:true}).then(function(){ return {ok:true,url:dataUri}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function removerFotoResposta(p){
    if(!p.idAgendamento||!p.idTemplate) return Promise.resolve({ok:false,erro:'Dados incompletos.'});
    return db().collection('agendamentos_respostas').doc(p.idAgendamento+'_'+p.idTemplate).set({RespostaFoto:''},{merge:true})
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function salvarAgendamento(p){
    var id=p.idAgendamento;
    if(!id) return Promise.resolve({ok:false,erro:'idAgendamento é obrigatório.'});
    var ref=db().collection('agendamentos').doc(id);
    var confirmar=false, anterior=null, mesclado=null;
    // Confere se o documento JÁ EXISTE antes de decidir se grava DataCriacao
    // (mesmo padrão de salvarFunil): o front sempre manda idAgendamento —
    // inclusive pra agendamento novo, que já nasce com id gerado no
    // navegador — então "veio id?" não serve pra saber se é criação.
    // semUndefined tira o campo quando é edição, então editar um agendamento
    // existente nunca sobrescreve a data de criação original.
    return Promise.all([ref.get(),extraNomeCliente(p.idCliente)]).then(function(r){
      var snap=r[0], extraCli=r[1]||{};
      var doc=semUndefined({
        IdAgendamento:id, IdCliente:p.idCliente||'', IdServico:p.idServico||'',
        NomeCliente:extraCli.NomeCliente, TelefoneCliente:extraCli.TelefoneCliente,
        TecnicoResponsavel:p.tecnicoResponsavel||'', Valor:paraNumero(p.valor),
        'Data Inicio':p.dataInicio||'', 'Hora inicio':p.horaInicio||'', 'Hora Fim':p.horaFim||'',
        // Serviço de vários dias (js/agenda-periodo.js). Vazio apaga: editar uma OS e
        // tirar a data fim volta ela a ser de um dia só.
        'Data Fim':p.dataFim||'', 'Hora Fim Servico':p.dataFim?(p.horaFimServico||''):'',
        'Status Agendamento':p.statusAgendamento||'Agendado', 'Motivo Cancelamento':p.motivoCancelamento||'',
        'Observacao Comercial':p.observacaoComercial||'',
        'Quantidade de Modulos':p.quantidadeModulos||'', 'Modelo Modulos':p.modeloModulos||'',
        'Quantidade Inversores':p.quantidadeInversores||'', 'Modelo Inversores':p.modeloInversores||'',
        // Timestamp completo (não só a data): numa promoção que vira no fim
        // de semana, saber se foi sábado 23h ou domingo 0h faz diferença.
        DataCriacao: snap.exists?undefined:new Date().toISOString()
      });
      // Confirmação por WhatsApp (js/confirmacao-os.js): só quando a OS nasce ou
      // muda dia/horário. O Apps Script lê ConfirmacaoPendente e manda o aviso.
      if(window.SGConfirmacaoOS){
        confirmar=window.SGConfirmacaoOS.precisaConfirmar(snap.exists?snap.data():null,doc,window.SGConfirmacaoOS.hojeBelem());
        if(confirmar) doc.ConfirmacaoPendente=true;
      }
      anterior=snap.exists?snap.data():null;
      mesclado=Object.assign({},anterior||{},doc);
      return ref.set(doc,{merge:true});
    }).then(function(){
      // Aviso ao técnico (sininho do app dele + push): não espera nem derruba o salvamento.
      if(window.SGNotifAgendamento) window.SGNotifAgendamento.avisar(anterior,mesclado,id);
      return {ok:true,idAgendamento:id,confirmar:confirmar};
    })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  // Cobrança (aba de Vendas): liga uma venda a uma ou mais OS. O array inteiro é
  // reescrito; quem chama calcula a lista nova a partir do que já está na tela.
  function vincularVendaOS(p){
    if(!p.idVenda||!Array.isArray(p.osVinculadas)) return Promise.resolve({ok:false,erro:'Dados incompletos.'});
    return db().collection('vendas').doc(p.idVenda).update({OsVinculadas:p.osVinculadas})
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  // ajuste null remove o campo (desfazer o ajuste de desconto/parcial).
  function salvarAjusteCobrancaOS(p){
    if(!p.idAgendamento) return Promise.resolve({ok:false,erro:'idAgendamento é obrigatório.'});
    var valor=p.ajuste?p.ajuste:firebase.firestore.FieldValue.delete();
    return db().collection('agendamentos').doc(p.idAgendamento).update({CobrancaAjuste:valor})
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  // Cobrança pelo WhatsApp: guarda cada mensagem aberta pelo ERP. O agradecimento
  // encerra o pedido de agradecer que o Apps Script deixou na OS.
  function registrarEnvioCobranca(p){
    if(!p.idAgendamento||!p.envio) return Promise.resolve({ok:false,erro:'Dados incompletos.'});
    var campos={CobrancaEnvios:firebase.firestore.FieldValue.arrayUnion(p.envio)};
    if(p.envio.Tipo==='obrigado'){ campos.CobrancaAgradecer=false; campos.CobrancaAgradecidoEm=p.envio.Em; }
    return db().collection('agendamentos').doc(p.idAgendamento).update(campos)
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  // Confirmação da OS enviada pelo WhatsApp do vendedor (botão do painel da OS).
  function registrarConfirmacaoOS(p){
    if(!p.idAgendamento||!p.envio) return Promise.resolve({ok:false,erro:'Dados incompletos.'});
    return db().collection('agendamentos').doc(p.idAgendamento).update({ConfirmacaoEnvios:firebase.firestore.FieldValue.arrayUnion(p.envio)})
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  // Prazo de perdão: sem lembrete automático até a véspera de p.ate (yyyy-MM-dd);
  // p.ate vazio retoma. O Apps Script lê CobrancaPausaAte em cobrancaLembretes.
  function pausarCobranca(p){
    if(!p.idAgendamento) return Promise.resolve({ok:false,erro:'Dados incompletos.'});
    var ate=String(p.ate||'');
    if(ate&&!/^\d{4}-\d{2}-\d{2}$/.test(ate)) return Promise.resolve({ok:false,erro:'Data inválida.'});
    var campos=ate?{CobrancaPausaAte:ate,CobrancaPausaPor:String(p.por||''),CobrancaPausaEm:new Date().toISOString()}:
      {CobrancaPausaAte:'',CobrancaPausaPor:'',CobrancaPausaEm:''};
    return db().collection('agendamentos').doc(p.idAgendamento).update(campos)
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function definirValorOS(p){
    var valor=parseFloat(p.valor);
    if(!p.idAgendamento||!(valor>0)) return Promise.resolve({ok:false,erro:'Dados incompletos.'});
    return db().collection('agendamentos').doc(p.idAgendamento).update({Valor:valor})
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function atualizarStatusAgendamento(p){
    var id=p.idAgendamento;
    if(!id||!p.status) return Promise.resolve({ok:false,erro:'Dados incompletos.'});
    var patch={'Status Agendamento':p.status,'Motivo Cancelamento':p.status==='Cancelado'?(p.motivoCancelamento||''):''};
    var ref=db().collection('agendamentos').doc(id), anterior=null;
    return ref.get().then(function(snap){
      anterior=snap.exists?snap.data():null;
      return ref.update(patch);
    }).then(function(){
      if(anterior&&window.SGNotifAgendamento) window.SGNotifAgendamento.avisar(anterior,Object.assign({},anterior,patch),id);
      return {ok:true};
    }).catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirAgendamento(p){
    var ref=db().collection('agendamentos').doc(p.idAgendamento), anterior=null;
    // Lê antes de apagar: depois não sobra o técnico para avisar.
    return ref.get().then(function(snap){
      anterior=snap.exists?snap.data():null;
      return ref.delete();
    }).then(function(){
      if(anterior&&window.SGNotifAgendamento) window.SGNotifAgendamento.avisar(anterior,null,p.idAgendamento);
      return {ok:true};
    }).catch(function(err){ return {ok:false,erro:err.message}; });
  }
  // PDF (gerarPdfOS) e assinatura digital (enviarOSParaAssinatura/
  // verificarStatusOS) continuam batendo no Apps Script antigo de propósito
  // (2026-08-24) — é ele quem tem o token da Autentique guardado com
  // segurança do lado do servidor (Script Properties); replicar isso aqui
  // exigiria expor o token direto no navegador ou Cloud Functions (exige
  // plano pago, não disponível nesse projeto). Como essas 3 ações não estão
  // em window.SGFireActions, apiCall() já cai sozinho no Apps Script (ver
  // js/sg-auth.js) — só o RESULTADO (link/status/docId) precisa ser
  // persistido aqui no Firestore, que é a função abaixo.
  function salvarAssinaturaOS(p){
    var id=p.idAgendamento;
    if(!id) return Promise.resolve({ok:false,erro:'idAgendamento é obrigatório.'});
    var patch=semUndefined({
      LinkAssinaturaOS:p.linkAssinaturaOS, StatusAssinaturaOS:p.statusAssinaturaOS,
      EnviadoAssinaturaOSEm:p.enviadoAssinaturaOSEm, AutentiqueDocId:p.autentiqueDocId
    });
    return db().collection('agendamentos').doc(id).set(patch,{merge:true})
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // Converte data ISO (yyyy-mm-dd, vinda de <input type="date">) pro formato
  // BR (dd/mm/yyyy) já usado nos campos de data desse projeto (DataVenda,
  // DataAssinatura etc.) — mesma conversão que cada tela já fazia local pro
  // registro otimista, replicada aqui pra gravar consistente.
  function isoParaBR(iso){
    if(!iso)return '';
    var p=String(iso).split('-');
    return p.length===3?(p[2]+'/'+p[1]+'/'+p[0]):iso;
  }

  // ── Telas que combinam dado JÁ real (clientes/vendedores/servicos/vendas)
  // com dado próprio que agora também é Firestore de verdade (custos da
  // venda, relatórios, planos, custo recorrente, metas, permissões, ponto).
  function getCustosVendaData(){
    // 2026-09-03: só os clientes citados pelas vendas, não a coleção inteira.
    return Promise.all([getColecao('vendas'),getColecao('servicos'),getColecao('custos_venda')]).then(function(r){
      var idsCli=(r[0]||[]).map(function(v){ return v.IdCliente; });
      return getClientesPorIds(idsCli).then(function(clientes){
        return {ok:true, custos:r[2], vendas:r[0], clientes:clientes, servicos:r[1]};
      });
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }
  function salvarCustoVenda(p){
    var id=p.idCusto||(window.SGId?window.SGId.gerar():String(Date.now()));
    var doc={IdCusto:id,IdVenda:p.idVenda||'',Descricao:p.descricao||'',Valor:paraNumero(p.valor),Status:p.status||'',Data:isoParaBR(p.data)};
    // Categoria da DRE (2026-10-13, ver js/dre-categorias.js): grava o ID da
    // categoria, nunca o nome. Só entra no doc quando vem no payload, então
    // quem ainda não manda categoria não apaga a que já existe (merge).
    if(p.categoria){
      if(!window.SGDre||!window.SGDre.ehCategoriaValida(p.categoria))return Promise.resolve({ok:false,erro:'Categoria inválida.'});
      doc.Categoria=p.categoria;
      doc.CategoriaOrigem=(p.categoriaOrigem==='regra'||p.categoriaOrigem==='backfill'||p.categoriaOrigem==='jev')?p.categoriaOrigem:'manual';
    }
    // CriadoEm (ISO, só na criação): desempata custos do mesmo dia na tela
    // Custos da Venda, do lançado mais tarde pro mais cedo. Custo antigo não tem.
    var ref=db().collection('custos_venda').doc(id);
    return ref.get().then(function(snap){
      if(!snap.exists)doc.CriadoEm=new Date().toISOString();
      return ref.set(doc,{merge:true});
    })
      .then(function(){ return {ok:true,idCusto:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirCustoVenda(p){
    return db().collection('custos_venda').doc(p.idCusto).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  function getRelatoriosData(){
    return Promise.all([getColecao('vendedores'),getColecao('relatorios')]).then(function(r){
      return {ok:true, relatorios:r[1], vendedores:r[0]};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }
  function salvarRelatorio(p){
    var id=p.idRelatorio||(window.SGId?window.SGId.gerar():String(Date.now()));
    var doc={
      IdRelatorio:id, IdVendedor:p.idVendedor||'', Data:isoParaBR(p.data),
      'Novos Contatos':paraNumero(p.novosContatos), Conversas:paraNumero(p.conversas),
      'Propostas Apresentadas':paraNumero(p.propostas), Vendas:paraNumero(p.vendas)
    };
    return db().collection('relatorios').doc(id).set(doc,{merge:true})
      .then(function(){ return {ok:true,idRelatorio:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirRelatorio(p){
    return db().collection('relatorios').doc(p.idRelatorio).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  function getPlanosData(){
    // 2026-09-03: só os clientes que já têm plano. O seletor de "novo plano"
    // carrega a lista completa sob demanda (js/planos.js).
    return Promise.all([getColecao('vendedores'),getColecao('planos')]).then(function(r){
      var idsCli=(r[1]||[]).map(function(p){ return p.IdCliente; });
      return getClientesPorIds(idsCli).then(function(clientes){
        return {ok:true, planos:r[1], clientes:clientes, vendedores:r[0]};
      });
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }
  function salvarPlano(p){
    var id=p.idPlano||(window.SGId?window.SGId.gerar():String(Date.now()));
    var doc={
      IdPlano:id, IdCliente:p.idCliente||'', TipoAssinatura:p.tipoAssinatura||'',
      Valor:paraNumero(p.valor), DataAssinatura:isoParaBR(p.dataAssinatura), DiaVencimento:isoParaBR(p.diaVencimento),
      Status:p.status||'', Monitoramento:!!p.monitoramento, VistoriaDiagnostica:!!p.vistoriaDiagnostica,
      Limpeza:!!p.limpeza, ManutencaoPreventiva:!!p.manutencaoPreventiva, CobrancaMensal:!!p.cobrancaMensal
    };
    return db().collection('planos').doc(id).set(doc,{merge:true})
      .then(function(){ return {ok:true,idPlano:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirPlano(p){
    return db().collection('planos').doc(p.idPlano).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  function getCustoRecorrenteData(){
    return getColecao('custo_recorrente').then(function(custos){
      return {ok:true, custos:custos};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }
  function salvarCustoRecorrente(p){
    var id=p.idCR||(window.SGId?window.SGId.gerar():String(Date.now()));
    var doc={IdCR:id,Descricao:p.descricao||'','Dia Vencimento':p.diaVencimento||'',Valor:paraNumero(p.valor),Categoria:p.categoria||'',Status:p.status||''};
    return db().collection('custo_recorrente').doc(id).set(doc,{merge:true})
      .then(function(){ return {ok:true,idCR:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirCustoRecorrente(p){
    return db().collection('custo_recorrente').doc(p.idCR).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  function getMetasData(){
    return getColecao('metas').then(function(metas){
      return {ok:true, metas:metas};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }
  function salvarMeta(p){
    var id=p.idMeta||(window.SGId?window.SGId.gerar():String(Date.now()));
    var doc={IdMeta:id,Ano:paraNumero(p.ano),Mes:paraNumero(p.mes),Valor:paraNumero(p.valor)};
    return db().collection('metas').doc(id).set(doc,{merge:true})
      .then(function(){ return {ok:true,idMeta:id}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirMeta(p){
    return db().collection('metas').doc(p.idMeta).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // Meta individual (sobreposição da meta padrão pra 1 vendedor num mês
  // específico, definida na própria tela Vendas) — chave composta
  // idVendedor_ano_mes, mesmo padrão de upsert-por-chave-natural já usado
  // em ponto_overrides (garante 1 doc só por vendedor+mês, salvar de novo
  // substitui em vez de duplicar).
  function chaveMetaIndividual(idVendedor,ano,mes){ return idVendedor+'_'+ano+'_'+mes; }
  function salvarMetaIndividual(p){
    var id=chaveMetaIndividual(p.idVendedor,p.ano,p.mes);
    var doc={IdMetaIndividual:id,IdVendedor:p.idVendedor,Ano:paraNumero(p.ano),Mes:paraNumero(p.mes),ValorMeta:paraNumero(p.valorMeta)};
    return db().collection('metas_individuais').doc(id).set(doc,{merge:true})
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }
  function excluirMetaIndividual(p){
    return db().collection('metas_individuais').doc(chaveMetaIndividual(p.idVendedor,p.ano,p.mes)).delete()
      .then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // Permissões: "telas" é a lista fixa de telas cobertas pelo controle de
  // acesso (mesma lista que window.SGPermissoes.aplicarNoMenu usa em
  // sg-auth.js — se uma tela nova entrar nesse controle, adicionar aqui
  // também). "tipos" vem dos Tipo de vendedor REAIS já cadastrados,
  // excluindo os papéis admin (que sempre veem tudo, nunca aparecem na
  // grade) — assim a tela sempre reflete quem existe de verdade, sem
  // precisar cadastrar tipo em duplicado.
  var PERMISSOES_TELAS=[
    {chave:'dashboard',label:'Dashboard'},{chave:'ponto',label:'Ponto Eletrônico'},
    {chave:'vendas',label:'Vendas'},{chave:'funil',label:'Funil'},
    {chave:'clientes',label:'Clientes'},{chave:'agendamentos',label:'Agendamentos'},
    {chave:'planos',label:'Planos'},{chave:'relatorios',label:'Relatórios'},
    {chave:'custosvenda',label:'Custos da Venda'},{chave:'servicos',label:'Serviços'}
  ];
  var PERMISSOES_ADMIN_ROLES=['admin','administrador','ceo','gestor','gerente'];
  function getPermissoesData(){
    return Promise.all([getColecao('vendedores'),getColecao('permissoes')]).then(function(r){
      var vendedores=r[0],permissoesDocs=r[1];
      var tiposSet={};
      vendedores.forEach(function(v){
        var t=(v.Tipo||'').trim();
        if(t&&PERMISSOES_ADMIN_ROLES.indexOf(t.toLowerCase())===-1)tiposSet[t]=true;
      });
      var permissoes=permissoesDocs.map(function(p){
        var permitido=p.Permitido;
        if(typeof permitido==='string')permitido=/^(verdadeiro|true|sim|1)$/i.test(permitido.trim());
        return {tipo:p.Tipo||'',tela:p.Tela||'',permitido:!!permitido};
      });
      return {ok:true, telas:PERMISSOES_TELAS, tipos:Object.keys(tiposSet), permissoes:permissoes};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }
  function salvarPermissoes(p){
    var lista=p.permissoes||[];
    var batch=db().batch();
    lista.forEach(function(item){
      var id=item.tipo+'_'+item.tela;
      batch.set(db().collection('permissoes').doc(id),{Tipo:item.tipo,Tela:item.tela,Permitido:!!item.permitido});
    });
    return batch.commit().then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // Ponto Eletrônico: "ponto" é o log de batidas em si (lido, não escrito
  // por essa tela — quem bate ponto é o app do técnico/página dedicada,
  // ainda no backend antigo, fora de escopo desse piloto); "overrides" é a
  // correção manual do admin por funcionário+dia, chave composta
  // `funcionario|dataKey` (mesmo formato que ponto.js já monta local).
  function getDataPonto(){
    return Promise.all([getColecao('vendedores'),getColecao('ponto'),getColecao('ponto_overrides')]).then(function(r){
      var overrides={};
      r[2].forEach(function(o){
        var chave=(o.Funcionario||'')+'|'+(o.Data||'');
        overrides[chave]={abonado:!!o.Abonado,entrada:o.Entrada||'',almoco:o.Almoco||'',retorno:o.RetornoAlmoco||'',saida:o.Saida||''};
      });
      return {ok:true, vendedores:r[0], ponto:r[1], overrides:overrides};
    }).catch(function(err){ return {ok:false, erro:err.message}; });
  }
  function setOverride(p){
    var id=p.funcionario+'_'+p.data;
    var semDado=!p.abonado&&!p.entrada&&!p.almoco&&!p.retorno&&!p.saida;
    var ref=db().collection('ponto_overrides').doc(id);
    if(semDado)return ref.delete().then(function(){ return {ok:true}; }).catch(function(err){ return {ok:false,erro:err.message}; });
    var doc={Funcionario:p.funcionario,Data:p.data,Abonado:!!p.abonado,Entrada:p.entrada||'',Almoco:p.almoco||'',RetornoAlmoco:p.retorno||'',Saida:p.saida||''};
    return ref.set(doc,{merge:true}).then(function(){ return {ok:true}; })
      .catch(function(err){ return {ok:false,erro:err.message}; });
  }

  // Espera o Firebase Auth confirmar a sessão restaurada antes de tocar no
  // Firestore — senão a primeira leitura logo após um F5 chega antes da
  // sessão terminar de restaurar e as rules recusam com "permission denied"
  // (ver window.SGFireReady em firebase-init.js).
  function comAuthPronto(fn){
    return function(payload){
      return window.SGFireReady.then(function(){ return fn(payload); });
    };
  }

  // Avisa o indicador global de sincronização (window.SGSync, em sg-auth.js)
  // enquanto uma escrita está em voo — só nas ações de escrita, nunca nas de
  // leitura (getXData). "resumoFn" descreve o registro pra aparecer no
  // painel de pendências (ex: nome do cliente, valor da venda).
  function comSync(colecao,resumoFn,fn){
    return function(payload){
      var idPendente=window.SGSync?window.SGSync.iniciar(colecao,resumoFn(payload)):null;
      function finalizar(){ if(window.SGSync&&idPendente!==null)window.SGSync.concluir(idPendente); }
      return fn(payload).then(function(resp){ finalizar(); return resp; }).catch(function(err){
        finalizar();
        // O bug "INTERNAL ASSERTION FAILED" do SDK chega aqui como rejeição e,
        // sem isso, viraria só um toast de "erro de conexão" — que não é
        // conexão, é a instância do Firestore morta (ver js/firebase-init.js).
        if(window.SGFirestoreFatal)window.SGFirestoreFatal.verificar(err);
        throw err;
      });
    };
  }

  window.SGFireActions={
    getClientesData:comAuthPronto(getClientesData),
    salvarCliente:comSync('clientes',function(p){return p.nome||p.idCliente;},comAuthPronto(salvarCliente)),
    updateCliente:comSync('clientes',function(p){return p.nome||p.idCliente;},comAuthPronto(updateCliente)),
    excluirCliente:comSync('clientes',function(p){return 'excluir '+p.idCliente;},comAuthPronto(excluirCliente)),
    getVendasData:comAuthPronto(getVendasData),
    salvarVenda:comSync('vendas',function(p){return 'venda de R$ '+(p.valor||0);},comAuthPronto(salvarVenda)),
    excluirVenda:comSync('vendas',function(p){return 'excluir '+p.idVenda;},comAuthPronto(excluirVenda)),
    getFunilData:comAuthPronto(getFunilData),
    getConfigMigracao:comAuthPronto(getConfigMigracao),
    salvarFunil:comSync('funil',function(p){return 'lead ('+(p.etapa||'')+')';},comAuthPronto(salvarFunil)),
    excluirFunil:comSync('funil',function(p){return 'excluir '+p.idOportunidade;},comAuthPronto(excluirFunil)),
    registrarAtividadeFunil:comSync('funil',function(p){return 'atividade ('+(p.tipo||'')+')';},comAuthPronto(registrarAtividadeFunil)),
    atualizarPrioridadeFunil:comSync('funil',function(p){return 'prioridade';},comAuthPronto(atualizarPrioridadeFunil)),
    atualizarProximoContatoFunil:comSync('funil',function(p){return 'próximo contato';},comAuthPronto(atualizarProximoContatoFunil)),
    atualizarTipoPerdaFunil:comSync('funil',function(p){return 'tipo da perda';},comAuthPronto(atualizarTipoPerdaFunil)),
    salvarFunilPipeline:comSync('funil_pipelines',function(p){return 'pipeline '+(p.nome||p.idPipeline||'');},comAuthPronto(salvarFunilPipeline)),
    excluirFunilPipeline:comSync('funil_pipelines',function(p){return 'excluir pipeline '+p.idPipeline;},comAuthPronto(excluirFunilPipeline)),
    getProposals:comAuthPronto(getPropostas),
    saveProposal:comSync('propostas',function(p){return p.nomeCliente||p.numero||'';},comAuthPronto(salvarProposta)),

    getPropostasExpansao:comAuthPronto(getPropostasExpansao),
    salvarPropostaExpansao:comSync('propostas_expansao',function(p){return p.proposta&&p.proposta.Numero||'proposta de expansão';},comAuthPronto(salvarPropostaExpansao)),
    salvarReferenciaGD2:comAuthPronto(salvarReferenciaGD2),

    listVendedoresAdmin:comAuthPronto(listVendedoresAdmin),
    salvarVendedor:comSync('vendedores',function(p){return p.nome||p.idVendedor;},comAuthPronto(salvarVendedor)),
    atualizarLiberadoNotificacao:comSync('vendedores',function(p){return 'notificação ('+(p.liberado?'liberado':'obrigatória')+')';},comAuthPronto(atualizarLiberadoNotificacao)),

    getServicosData:comAuthPronto(getServicosData),
    salvarServico:comSync('servicos',function(p){return p.nomeServico||p.idServico;},comAuthPronto(salvarServico)),
    excluirServico:comSync('servicos',function(p){return 'excluir '+p.idServico;},comAuthPronto(excluirServico)),
    salvarTemplate:comSync('templates',function(p){return p.textoPergunta||p.idTemplate;},comAuthPronto(salvarTemplate)),
    excluirTemplate:comSync('templates',function(p){return 'excluir '+p.idTemplate;},comAuthPronto(excluirTemplate)),

    getCatalogoProdutos:comAuthPronto(getCatalogoProdutos),
    salvarModulo:comSync('produtos_modulos',function(p){return p.modelo||p.idModulo;},comAuthPronto(salvarModulo)),
    excluirModulo:comSync('produtos_modulos',function(p){return 'excluir '+p.idModulo;},comAuthPronto(excluirModulo)),
    salvarInversor:comSync('produtos_inversores',function(p){return p.modelo||p.idInversor;},comAuthPronto(salvarInversor)),
    excluirInversor:comSync('produtos_inversores',function(p){return 'excluir '+p.idInversor;},comAuthPronto(excluirInversor)),

    getAgendamentosData:comAuthPronto(getAgendamentosData),
    getRespostasAgendamentosVendedor:comAuthPronto(getRespostasAgendamentosVendedor),
    salvarRespostasAgendamento:comSync('agendamentos_respostas',function(p){return 'resposta da OS '+p.idAgendamento;},comAuthPronto(salvarRespostasAgendamento)),
    uploadFotoResposta:comSync('agendamentos_respostas',function(p){return 'foto da OS '+p.idAgendamento;},comAuthPronto(uploadFotoResposta)),
    removerFotoResposta:comSync('agendamentos_respostas',function(p){return 'remover foto da OS '+p.idAgendamento;},comAuthPronto(removerFotoResposta)),
    salvarAgendamento:comSync('agendamentos',function(p){return 'agendamento de '+(p.idCliente||'');},comAuthPronto(salvarAgendamento)),
    atualizarStatusAgendamento:comSync('agendamentos',function(p){return 'status → '+(p.status||'');},comAuthPronto(atualizarStatusAgendamento)),
    excluirAgendamento:comSync('agendamentos',function(p){return 'excluir '+p.idAgendamento;},comAuthPronto(excluirAgendamento)),
    vincularVendaOS:comSync('vendas',function(p){return 'vincular venda '+p.idVenda;},comAuthPronto(vincularVendaOS)),
    salvarAjusteCobrancaOS:comSync('agendamentos',function(p){return 'ajuste da OS '+p.idAgendamento;},comAuthPronto(salvarAjusteCobrancaOS)),
    definirValorOS:comSync('agendamentos',function(p){return 'valor da OS '+p.idAgendamento;},comAuthPronto(definirValorOS)),
    registrarEnvioCobranca:comSync('agendamentos',function(p){return 'envio de cobrança da OS '+p.idAgendamento;},comAuthPronto(registrarEnvioCobranca)),
    registrarConfirmacaoOS:comSync('agendamentos',function(p){return 'confirmação da OS '+p.idAgendamento;},comAuthPronto(registrarConfirmacaoOS)),
    pausarCobranca:comSync('agendamentos',function(p){return 'pausa da cobrança da OS '+p.idAgendamento;},comAuthPronto(pausarCobranca)),
    // gerarPdfOS/enviarOSParaAssinatura/verificarStatusOS NÃO entram aqui de
    // propósito — apiCall() cai sozinho no Apps Script antigo pra essas 3
    // (é lá que mora o token da Autentique, ver comentário acima de
    // salvarAssinaturaOS). Só o resultado é persistido no Firestore:
    salvarAssinaturaOS:comAuthPronto(salvarAssinaturaOS),

    getCustosVendaData:comAuthPronto(getCustosVendaData),
    salvarCustoVenda:comSync('custos_venda',function(p){return p.descricao||p.idCusto;},comAuthPronto(salvarCustoVenda)),
    excluirCustoVenda:comSync('custos_venda',function(p){return 'excluir '+p.idCusto;},comAuthPronto(excluirCustoVenda)),

    getRelatoriosData:comAuthPronto(getRelatoriosData),
    salvarRelatorio:comSync('relatorios',function(p){return 'relatório de '+(p.data||'');},comAuthPronto(salvarRelatorio)),
    excluirRelatorio:comSync('relatorios',function(p){return 'excluir '+p.idRelatorio;},comAuthPronto(excluirRelatorio)),

    getPlanosData:comAuthPronto(getPlanosData),
    salvarPlano:comSync('planos',function(p){return 'plano de '+(p.idCliente||'');},comAuthPronto(salvarPlano)),
    excluirPlano:comSync('planos',function(p){return 'excluir '+p.idPlano;},comAuthPronto(excluirPlano)),

    getCustoRecorrenteData:comAuthPronto(getCustoRecorrenteData),
    salvarCustoRecorrente:comSync('custo_recorrente',function(p){return p.descricao||p.idCR;},comAuthPronto(salvarCustoRecorrente)),
    excluirCustoRecorrente:comSync('custo_recorrente',function(p){return 'excluir '+p.idCR;},comAuthPronto(excluirCustoRecorrente)),

    getMetasData:comAuthPronto(getMetasData),
    salvarMeta:comSync('metas',function(p){return (p.mes||'')+'/'+(p.ano||'');},comAuthPronto(salvarMeta)),
    excluirMeta:comSync('metas',function(p){return 'excluir '+p.idMeta;},comAuthPronto(excluirMeta)),

    salvarMetaIndividual:comSync('metas_individuais',function(p){return 'meta individual '+(p.mes||'')+'/'+(p.ano||'');},comAuthPronto(salvarMetaIndividual)),
    excluirMetaIndividual:comSync('metas_individuais',function(p){return 'remover meta individual '+(p.mes||'')+'/'+(p.ano||'');},comAuthPronto(excluirMetaIndividual)),

    getPermissoesData:comAuthPronto(getPermissoesData),
    salvarPermissoes:comSync('permissoes',function(){return 'atualização de permissões';},comAuthPronto(salvarPermissoes)),

    getData:comAuthPronto(getDataPonto),
    setOverride:comSync('ponto_overrides',function(p){return (p.funcionario||'')+' em '+(p.data||'');},comAuthPronto(setOverride))
  };
})();
