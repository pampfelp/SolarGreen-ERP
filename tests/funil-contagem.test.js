const assert=require('node:assert/strict');
const C=require('../js/funil-contagem.js');
const lead=(id,tr,at)=>({id,transicoes:tr||[],atividades:at||[]});
// 22h de Belém em 02/12 = 01h UTC de 03/12
let r=C.calcularConversasPropostas([lead('L1',[],[{Tipo:'Ligação',Em:'2026-12-03T01:00:00.000Z'}])],'2026-12-02','2026-12-02',C.ETAPAS_PROPOSTA_PADRAO);
assert.equal(r.conversas,1);
// transição e atividade no mesmo dia contam 1
r=C.calcularConversasPropostas([lead('L2',[{Etapa:'Negociação',Em:'2026-12-02T15:00:00Z'}],[{Tipo:'Conversa no WhatsApp',Em:'2026-12-02T16:00:00Z'}])],'2026-12-02','2026-12-02',C.ETAPAS_PROPOSTA_PADRAO);
assert.deepEqual([r.conversas,r.propostas],[1,1]);
// Tentativa, Novo Lead, Perdido e Interação com disparo não contam
r=C.calcularConversasPropostas([lead('L3',[{Etapa:'Tentativa de Contato',Em:'2026-12-02T15:00:00Z'},{Etapa:'Perdido',Em:'2026-12-02T15:10:00Z'}],[{Tipo:'Interação com disparo',Em:'2026-12-02T15:20:00Z'}])],'2026-12-02','2026-12-02',C.ETAPAS_PROPOSTA_PADRAO);
assert.equal(r.conversas,0);
// 23:59:59 de Belém em 02/12 = 02:59:59 UTC de 03/12 -> ontem; 00:00:00 de Belém -> hoje
assert.equal(C.diaBelem(Date.UTC(2026,11,3,2,59,59)),'2026-12-02');
assert.equal(C.diaBelem(Date.UTC(2026,11,3,3,0,0)),'2026-12-03');
r=C.calcularConversasPropostas([lead('L4',[],[{Tipo:'Conversa no WhatsApp',Em:'2026-12-03T02:59:59.000Z'},{Tipo:'Ligação',Em:'2026-12-03T03:00:00.000Z'}])],'2026-12-02','2026-12-02',C.ETAPAS_PROPOSTA_PADRAO);
assert.equal(r.conversas,1);
// Ação do sistema (Origem: 'sistema') não é movimentação de vendedor, em etapa nenhuma.
r=C.calcularConversasPropostas([lead('L5',[{Etapa:'Negociação',Em:'2026-12-02T15:00:00Z',Origem:'sistema'},{Etapa:'Novo Lead',Em:'2026-12-02T15:00:00Z',Origem:'sistema'}])],'2026-12-02','2026-12-02',C.ETAPAS_PROPOSTA_PADRAO);
assert.equal(r.conversas,0); assert.equal(r.propostas,0);
console.log('funil-contagem: ok');
