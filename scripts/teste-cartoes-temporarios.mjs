// Suite de 01/12/2026: (1) item temporário em estoque, (2) editar/excluir
// produto só para quem tem EDITAR_PRODUTOS, (3) recebíveis de cartão.
// Roda contra a API local num banco limpo.
const BASE = process.env.BASE || 'http://localhost:8080/api';
let passou = 0, falhou = 0;
const falhas = [];
async function req(method, path, body, token) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}
function check(nome, cond, extra) {
  if (cond) { passou++; console.log(`OK   ${nome}`); }
  else { falhou++; falhas.push(nome); console.log(`FALHOU ${nome}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); }
}
async function pessoa(ownerTk, nome, role, overrides) {
  const email = `${nome.toLowerCase()}@cart.local`;
  const r = await req('POST', '/auth/users', { name: nome, email, password: 'provisoria123', role, permissionOverrides: overrides }, ownerTk);
  if (r.status !== 200) throw new Error(`criar ${nome}: ${r.status} ${JSON.stringify(r.data)}`);
  const t0 = (await req('POST', '/auth/login', { email, password: 'provisoria123' })).data.token;
  const troca = await req('PATCH', '/auth/me/password', { current: 'provisoria123', next: 'senha12345' }, t0);
  return { id: r.data.id, token: troca.data.token };
}
const perto = (a, b) => Math.abs(a - b) < 0.006;

async function main() {
  const reg = await req('POST', '/auth/register', { companyName: 'Cartoes Teste', name: 'Owner', email: 'owner@cart.local', password: 'senha12345' });
  const owner = reg.data.token;
  check('register', reg.status === 200 && owner, reg);
  const deps = (await req('GET', '/warehouses', undefined, owner)).data;
  const dep = deps[0].id;

  // ───────────── 1. item temporário ─────────────
  const efetivo = (await req('POST', '/products', { name: 'Tubo efetivo 22', minStock: 10 }, owner)).data;
  const temp = (await req('POST', '/products', { name: 'Boiler temporario cliente', minStock: 10, temporary: true }, owner)).data;
  check('produto nasce temporário quando marcado', temp.temporary === true && efetivo.temporary === false, temp);
  await req('POST', '/movements/entrada', { productId: efetivo.id, warehouseId: dep, quantity: 2, unitCost: 5 }, owner);
  await req('POST', '/movements/entrada', { productId: temp.id, warehouseId: dep, quantity: 3, unitCost: 100 }, owner);

  const lista = (await req('GET', '/products?active=true', undefined, owner)).data;
  check('lista devolve as duas contagens', lista.contagem?.efetivos === 1 && lista.contagem?.temporarios === 1, lista.contagem);
  check('filtro temporary=true só traz temporários', (await req('GET', '/products?active=true&temporary=true', undefined, owner)).data.items.every((p) => p.temporary) );
  check('filtro temporary=false só traz efetivos', (await req('GET', '/products?active=true&temporary=false', undefined, owner)).data.items.every((p) => !p.temporary));

  const dash = (await req('GET', '/reports/dashboard', undefined, owner)).data;
  check('painel: itens efetivos não contam o temporário', dash.produtosAtivos === 1, dash.produtosAtivos);
  check('painel: contagem de temporários à parte', dash.temporarios?.produtos === 1 && dash.temporarios?.unidades === 3 && perto(dash.temporarios?.valor, 300), dash.temporarios);
  check('painel: unidades e valor efetivos sem o temporário', dash.unidadesTotais === 2 && perto(dash.valorTotalEstoque, 10), { u: dash.unidadesTotais, v: dash.valorTotalEstoque });
  check('painel: depósito mostra temporários separados', dash.depositos.find((d) => d.id === dep)?.temporarios === 1 && dash.depositos.find((d) => d.id === dep)?.skus === 1, dash.depositos);
  check('painel: alerta de compra ignora o temporário', dash.alertas.alertaCompra === 1 && dash.alertas.lista.every((i) => i.productId !== temp.id), dash.alertas);

  const compras = (await req('GET', '/reports/compras', undefined, owner));
  const txt = JSON.stringify(compras.data);
  check('relatório de compras: efetivo em alerta entra, temporário não', compras.status === 200 && txt.includes(efetivo.id) && !txt.includes(temp.id), compras.status);

  const virou = await req('PATCH', `/products/${temp.id}`, { temporary: false }, owner);
  check('desmarcar temporário devolve o item ao alerta', virou.status === 200 && JSON.stringify((await req('GET', '/reports/compras', undefined, owner)).data).includes(temp.id), virou.status);
  await req('PATCH', `/products/${temp.id}`, { temporary: true }, owner);

  // ───────────── 2. editar/excluir produto só com EDITAR_PRODUTOS ─────────────
  const gestora = await pessoa(owner, 'Edneia', 'GESTOR');
  const daniele = await pessoa(owner, 'Daniele', 'ADMINISTRADOR', { EDITAR_PRODUTOS: true });
  const operadora = await pessoa(owner, 'Driele', 'OPERADOR');
  const caps = async (t) => (await req('GET', '/auth/me', undefined, t)).data.user.caps;
  check('gestora NÃO tem EDITAR_PRODUTOS de fábrica', !(await caps(gestora.token)).includes('EDITAR_PRODUTOS'));
  check('Daniele tem EDITAR_PRODUTOS', (await caps(daniele.token)).includes('EDITAR_PRODUTOS'));
  check('gestora não edita produto (403)', (await req('PATCH', `/products/${efetivo.id}`, { name: 'Outro nome' }, gestora.token)).status === 403);
  check('gestora não exclui produto (403)', (await req('DELETE', `/products/${efetivo.id}`, undefined, gestora.token)).status === 403);
  check('gestora não desativa produto (403)', (await req('POST', `/products/${efetivo.id}/remover`, {}, gestora.token)).status === 403);
  check('operadora não edita produto (403)', (await req('PATCH', `/products/${efetivo.id}`, { name: 'X y z' }, operadora.token)).status === 403);
  check('gestora continua CADASTRANDO produto novo', (await req('POST', '/products', { name: 'Produto da gestora' }, gestora.token)).status === 200);
  check('gestora não liga EDITAR_PRODUTOS para outra pessoa', (await req('PATCH', `/auth/users/${operadora.id}`, { permissionOverrides: { EDITAR_PRODUTOS: true } }, gestora.token)).status === 409);
  const ed = await req('PATCH', `/products/${efetivo.id}`, { name: 'Tubo efetivo 22 mm' }, daniele.token);
  check('Daniele edita produto', ed.status === 200 && ed.data.name === 'Tubo efetivo 22 mm', ed);
  const descartavel = (await req('POST', '/products', { name: 'Para excluir' }, owner)).data;
  check('Daniele exclui produto', (await req('DELETE', `/products/${descartavel.id}`, undefined, daniele.token)).status === 200);
  const bulk = await req('POST', '/products/bulk', { items: [{ sku: efetivo.sku, name: 'Nome trocado por importacao' }, { sku: 'NOVO-IMP-1', name: 'Novo por importacao' }] }, gestora.token);
  check('importação de quem não edita: cria o novo, não altera o existente', bulk.status === 200 && bulk.data.criados === 1 && bulk.data.atualizados === 0 && bulk.data.ignorados === 1, bulk.data);

  // ───────────── 2b. foto do produto e /peça ─────────────
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const boiler = (await req('POST', '/products', { name: 'Reservatorio boiler 400 L teste', salePrice: 7600, onDemand: true, imageUrl: PNG, description: 'Reservatório solar tipo boiler Alta Pressão – 400 Litros' }, owner)).data;
  check('produto aceita foto e descrição no cadastro', boiler.imageUrl === PNG && boiler.description.startsWith('Reservatório'), { img: !!boiler.imageUrl });
  const naLista = (await req('GET', '/products?active=true&search=boiler', undefined, owner)).data.items.find((p) => p.id === boiler.id);
  check('lista não carrega a foto, só o indicador', naLista.temImagem === true && naLista.imageUrl === undefined, { tem: naLista.temImagem, img: typeof naLista.imageUrl });
  check('foto vem em /products/:id/imagem', (await req('GET', `/products/${boiler.id}/imagem`, undefined, gestora.token)).data.imageUrl === PNG);
  const busca = (await req('GET', '/products/search?q=reservatorio&comSaldo=true&take=8', undefined, gestora.token)).data.items.find((p) => p.id === boiler.id);
  check('busca do /peça traz o item sob encomenda COM a foto e a descrição', busca?.imageUrl === PNG && busca.description.startsWith('Reservatório'), busca && { img: !!busca.imageUrl });
  check('foto que não é imagem é recusada', [400, 422].includes((await req('PATCH', `/products/${boiler.id}`, { imageUrl: 'javascript:alert(1)' }, owner)).status));
  check('quem não edita produto não troca a foto (403)', (await req('PATCH', `/products/${boiler.id}`, { imageUrl: null }, gestora.token)).status === 403);
  const semFoto = await req('PATCH', `/products/${boiler.id}`, { imageUrl: null }, daniele.token);
  check('Daniele remove a foto', semFoto.status === 200 && (await req('GET', `/products/${boiler.id}/imagem`, undefined, owner)).data.imageUrl === null, semFoto.status);
  await req('PATCH', `/products/${boiler.id}`, { imageUrl: PNG }, daniele.token);

  // fotos dos equipamentos enviadas pela loja
  for (const n of ['SYLLENT PISCINA 1/2 CV', 'SYLLENT PISCINA 1 CV', 'SYLLENT CINZA - 1 CV']) await req('POST', '/products', { name: n }, owner);
  check('gestora não carrega as fotos (403)', (await req('POST', '/products/carregar-fotos-equipamentos', {}, gestora.token)).status === 403);
  const cf = (await req('POST', '/products/carregar-fotos-equipamentos', {}, daniele.token)).data;
  check('carregar fotos: 14 equipamentos novos + foto nas 2 Syllent Piscina existentes', cf.criados.length === 14 && cf.comFotoNova.length === 2 && cf.total === 15, { c: cf.criados?.length, f: cf.comFotoNova });
  const reserv = (await req('GET', '/products/search?q=reservatorio%20solis&comSaldo=true&take=8', undefined, gestora.token)).data.items;
  check('carga traz a descrição técnica do boiler Solis (texto das propostas da loja)', reserv.find((p) => p.name === 'RESERVATÓRIO TIPO BOILER - SOLIS')?.description?.startsWith('Reservatório solar tipo boiler Alta Pressão – 400 Litros'), reserv.map((p) => p.description));
  check('carga: 9 com descrição (7 dos modelos + 2 Syllent Piscina), 7 sem', cf.comDescricaoNova.length === 9 && cf.semDescricao.length === 7, { com: cf.comDescricaoNova?.length, sem: cf.semDescricao });
  const syl = (await req('GET', '/products/search?q=syllent%20piscina%201%2F2&take=5', undefined, owner)).data.items.find((p) => p.name === 'SYLLENT PISCINA 1/2 CV');
  check('Syllent Piscina 1/2 CV ganha "Bomba com pré filtro de 1/2 CV – Syllent"', syl?.description === 'Bomba com pré filtro de 1/2 CV – Syllent', syl?.description);
  // quem já tinha clicado antes das descrições: clicar de novo só completa o que falta
  const inova = (await req('GET', '/products?active=true&search=INOVA%2015', undefined, owner)).data.items[0];
  await req('PATCH', `/products/${inova.id}`, { description: 'texto digitado pela loja' }, daniele.token);
  check('/peça "reservatório solis" acha o boiler Solis com foto, sob encomenda', reserv.some((p) => p.name === 'RESERVATÓRIO TIPO BOILER - SOLIS' && p.imageUrl?.startsWith('data:image/jpeg') && p.onDemand), reserv.map((p) => p.name));
  const cf2 = (await req('POST', '/products/carregar-fotos-equipamentos', {}, daniele.token)).data;
  check('carregar de novo não duplica, não troca foto nem descrição', cf2.criados.length === 0 && cf2.comFotoNova.length === 0 && cf2.comDescricaoNova.length === 0 && cf2.jaTinham.length === 16, { c: cf2.criados?.length, j: cf2.jaTinham?.length, d: cf2.comDescricaoNova });
  check('descrição digitada pela loja não é sobrescrita', (await req('GET', '/products/search?q=inova%2015&comSaldo=true&take=5', undefined, owner)).data.items.find((p) => p.id === inova.id)?.description === 'texto digitado pela loja');
  // descrição completa (linha por linha, como nas propostas) e troca do resumo antigo
  const boilerSolis = reserv.find((p) => p.name === 'RESERVATÓRIO TIPO BOILER - SOLIS')?.description ?? '';
  check('boiler Solis vem com o texto completo da proposta (tópicos e garantia)', boilerSolis.split('\n').length >= 10 && boilerSolis.includes('- Pressão de Trabalho: 60 m.c.a.') && boilerSolis.includes('Garantia de fábrica de 05 anos, conforme os termos da fabricante'), boilerSolis.split('\n').length);
  const coletor = (await req('GET', '/products?active=true&search=COLETOR%20SOLAR', undefined, owner)).data.items.find((p) => /BANHO/.test(p.name));
  const RESUMO_ANTIGO = 'Coletor solar de 2,00 x 1,00m – vidro temperado, silicone neutro resistente a UV, placa absorvedora patenteada com 8 tubos. Classificação A no INMETRO – PME: 171,4 kWh/mês, Eficiência Energética Média: 61,64%. Garantia de fábrica de 10 anos.';
  await req('PATCH', `/products/${coletor.id}`, { description: RESUMO_ANTIGO }, daniele.token);
  const cf3 = (await req('POST', '/products/carregar-fotos-equipamentos', {}, daniele.token)).data;
  const coletorDepois = (await req('GET', '/products/search?q=coletor%20solar%20banho&comSaldo=true&take=5', undefined, owner)).data.items.find((p) => p.id === coletor.id)?.description ?? '';
  check('quem estava com o resumo antigo da carga recebe o texto completo (e só ele)', cf3.comDescricaoNova.length === 1 && coletorDepois.startsWith('Coletor solar de 2.00 x 1.00:') && coletorDepois.includes('- Placa absorvedora patenteada, dotada de 8 tubos'), { d: cf3.comDescricaoNova, t: coletorDepois.slice(0, 60) });
  const cinza = (await req('GET', '/products?active=true&search=SYLLENT%20CINZA', undefined, owner)).data.items[0];
  check('Syllent Cinza (outra bomba) fica sem foto', cinza.temImagem === false, cinza.name);
  const depoisFotos = (await req('GET', '/reports/dashboard', undefined, owner)).data;
  check('equipamentos novos não entram no alerta de compra', depoisFotos.alertas.alertaCompra === dash.alertas.alertaCompra, depoisFotos.alertas.alertaCompra);

  // ───────────── 3. recebíveis de cartão ─────────────
  check('operadora não acessa cartões (403)', (await req('GET', '/cards/brands', undefined, operadora.token)).status === 403);
  const pad = await req('POST', '/cards/brands/carregar-padrao', {}, owner);
  check('carrega as 5 bandeiras da planilha', pad.status === 200 && pad.data.criadas === 5, pad.data);
  check('carregar de novo não duplica', (await req('POST', '/cards/brands/carregar-padrao', {}, owner)).data.criadas === 0);
  const bandeiras = (await req('GET', '/cards/brands', undefined, gestora.token)).data;
  const master = bandeiras.find((b) => b.name === 'REDE MASTER');
  const visa = bandeiras.find((b) => b.name === 'REDE VISA');
  check('gestora lê bandeiras com taxas', master?.rates.length === 4 && master.rates.find((r) => r.type === '2 A 6').feePercent === 2.18, master);

  // os exemplos da planilha (aba Lançamentos → Registro)
  const lanca = (b) => req('POST', '/cards/sales', b, owner);
  const deb = (await lanca({ saleDate: '2024-11-21', amount: 11, brandId: master.id, type: 'DÉBITO' })).data;
  check('débito 21/11 R$ 11,00 → líquido 10,91, 1ª parcela 22/11', perto(deb.netAmount, 10.91) && deb.firstDueDate === '2024-11-22' && deb.installments === 1, deb);
  const cred = (await lanca({ saleDate: '2024-11-19', amount: 230, brandId: master.id, type: 'CREDITO' })).data;
  check('crédito 19/11 R$ 230,00 → líquido 226,25, 1ª parcela 21/11', perto(cred.netAmount, 226.25) && cred.firstDueDate === '2024-11-21', cred);
  const parc = (await lanca({ saleDate: '2024-11-22', amount: 220, brandId: master.id, type: '2 A 6', installments: 2 })).data;
  check('2 A 6 22/11 R$ 220,00 em 2× → líquido 215,20, parcela 107,60, 1ª em 22/12', perto(parc.netAmount, 215.2) && perto(parc.installmentAmount, 107.6) && parc.firstDueDate === '2024-12-22' && parc.feePercent === 2.18, parc);
  const visa2 = (await lanca({ saleDate: '2024-11-23', amount: 250, brandId: visa.id, type: '2 A 6', installments: 2 })).data;
  check('Visa 2 A 6 23/11 R$ 250,00 → líquido 244,28, parcela 122,14, 1ª em 23/12', perto(visa2.netAmount, 244.28) && perto(visa2.installmentAmount, 122.14) && visa2.firstDueDate === '2024-12-23', visa2);
  const dez = (await lanca({ saleDate: '2024-03-05', amount: 10600, brandId: master.id, type: '7 A 12', installments: 10 })).data;
  check('7 A 12 em 10× → 1ª parcela 30 dias depois', dez.firstDueDate === '2024-04-04' && dez.installments === 10, dez);
  check('parcelas fora da faixa do tipo são recusadas', (await lanca({ saleDate: '2024-11-22', amount: 100, brandId: master.id, type: '2 A 6', installments: 9 })).status === 400);
  check('tipo que a bandeira não tem é recusado', (await lanca({ saleDate: '2024-11-22', amount: 100, brandId: master.id, type: 'PIX' })).status === 400);
  check('valor zero é recusado', [400, 422].includes((await lanca({ saleDate: '2024-11-22', amount: 0, brandId: master.id, type: 'DÉBITO' })).status));

  // reajuste de taxa não muda o que já foi lançado
  await req('PUT', `/cards/brands/${master.id}`, { rates: master.rates.map((r) => (r.type === 'DÉBITO' ? { ...r, feePercent: 5 } : r)) }, owner);
  const reg2 = (await req('GET', `/cards/sales?brandId=${master.id}`, undefined, owner)).data;
  check('reajuste não altera lançamento antigo', perto(reg2.items.find((l) => l.id === deb.id).netAmount, 10.91) && reg2.items.find((l) => l.id === deb.id).feePercent === 0.85, reg2.items.find((l) => l.id === deb.id));
  check('registro soma vendas e líquido', reg2.total === 4 && perto(reg2.somaVendas, 11 + 230 + 220 + 10600), reg2);

  // previsão: a venda em 10× de 05/03/2024 cai de abr/24 a jan/25
  const prev = (await req('GET', '/cards/previsao?mesInicial=2024-04&meses=12', undefined, owner)).data;
  const linhaDez = prev.linhas.find((l) => l.id === dez.id);
  const mesesDez = Object.keys(linhaDez?.porMes ?? {}).sort();
  check('previsão: 10 parcelas de abr/24 a jan/25', mesesDez.length === 10 && mesesDez[0] === '2024-04' && mesesDez[9] === '2025-01', mesesDez);
  check('previsão: soma das parcelas = líquido da venda', perto(Object.values(linhaDez.porMes).reduce((a, v) => a + v, 0), dez.netAmount), linhaDez);
  check('previsão: total de dez/24 = parcela 10× + 2 A 6 Master + 2 A 6 Visa', perto(prev.colunas.find((c) => c.mes === '2024-12').total, linhaDez.porMes['2024-12'] + 107.6 + 122.14), prev.colunas.find((c) => c.mes === '2024-12'));
  check('previsão: rótulo do mês como na planilha', prev.colunas[0].rotulo === 'abr-24', prev.colunas[0]);

  // resumo (relatórios e dashboards)
  const res = (await req('GET', '/cards/resumo', undefined, owner)).data;
  check('resumo: totais batem', res.totais.quantidade === 5 && perto(res.totais.bruto, 11311) && perto(res.totais.taxas, res.totais.bruto - res.totais.liquido), res.totais);
  check('resumo: 1 parcela × 2+ parcelas', res.totais.umaParcela === 2 && res.totais.duasOuMais === 3, res.totais);
  check('resumo: recebimentos por mês somam o líquido', perto(res.meses.reduce((a, m) => a + m.recebimentos, 0), res.totais.liquido), res.meses.length);
  check('resumo: faixas de parcelas', perto(res.faixas.find((f) => f.rotulo === '2 a 3 Parcelas').bruto, 470) && perto(res.faixas.find((f) => f.rotulo === '7 a 12 parcelas').bruto, 10600), res.faixas);
  check('resumo: por bandeira com % do total', res.bandeiras.length === 2 && perto(res.bandeiras.reduce((a, b) => a + b.pctBruto, 0), 100) , res.bandeiras.map((b) => [b.name, b.pctBruto]));
  const soVisa = (await req('GET', `/cards/resumo?brandId=${visa.id}`, undefined, owner)).data;
  check('resumo filtrado por bandeira', soVisa.totais.quantidade === 1 && perto(soVisa.totais.bruto, 250), soVisa.totais);

  // detalhamento de recebimentos e simulação
  const rec = (await req('GET', '/cards/recebimentos?from=2024-12-01&to=2024-12-31', undefined, owner)).data;
  check('recebimentos de dez/24: 3 parcelas', rec.items.length === 3 && rec.items.some((p) => p.parcela === '9/10'), rec.items.map((p) => [p.data, p.parcela, p.valor]));
  const sim = (await req('GET', '/cards/simulacao?data=2024-12-01&ate=2025-01-31&taxaMensal=3', undefined, owner)).data;
  const esperado = rec.items.reduce((a, p) => a + p.valor * (0.03 / 30) * ((new Date(p.data) - new Date('2024-12-01')) / 86400000), 0);
  check('simulação: valor − custo = líquido', sim.parcelas === 6 && perto(sim.valor - sim.desconto, sim.liquido) && sim.desconto > esperado, sim);
  check('simulação: data limite antes da data é recusada', (await req('GET', '/cards/simulacao?data=2024-12-01&ate=2024-11-01&taxaMensal=3', undefined, owner)).status === 400);

  // importação da planilha
  const imp = await req('POST', '/cards/sales/importar', { linhas: [
    { saleDate: '2024-11-22', amount: 74, brand: 'rede visa', type: 'débito' },
    { saleDate: '2024-11-22', amount: 160, brand: 'PIX', type: 'PIX' },
    { saleDate: '2024-11-22', amount: 50, brand: 'BANDEIRA QUE NAO EXISTE', type: 'CREDITO' },
  ] }, owner);
  check('importação: 2 entram, 1 recusada com motivo', imp.data.importadas === 2 && imp.data.recusadas.length === 1 && imp.data.recusadas[0].linha === 3, imp.data);
  const pix = (await req('GET', '/cards/sales?from=2024-11-22&to=2024-11-22', undefined, owner)).data.items.find((l) => l.brandName === 'PIX');
  check('PIX: taxa 0, líquido = valor, recebe no dia', pix && perto(pix.netAmount, 160) && pix.firstDueDate === '2024-11-22', pix);

  // editar / excluir lançamento e bandeira
  const edit = await req('PUT', `/cards/sales/${cred.id}`, { saleDate: '2024-11-19', amount: 300, brandId: visa.id, type: 'CREDITO' }, owner);
  check('editar lançamento recalcula com a taxa da nova bandeira', edit.status === 200 && edit.data.brandName === 'REDE VISA' && perto(edit.data.netAmount, 300 * (1 - 0.0189)), edit.data);
  // ───── 01/12 (2ª leva): sem exclusão; compra cancelada, estorno, taxa congelada, conferência ─────
  check('lançamento NÃO pode ser excluído (rota não existe)', (await req('DELETE', `/cards/sales/${deb.id}`, undefined, owner)).status === 404);

  // taxa congelada: reajuste no cadastro + edição do lançamento NÃO puxam a taxa nova
  const visaAgora = (await req('GET', '/cards/brands', undefined, owner)).data.find((b) => b.id === visa.id);
  await req('PUT', `/cards/brands/${visa.id}`, { rates: visaAgora.rates.map((r) => (r.type === '2 A 6' ? { ...r, feePercent: 9, settlementDays: 45 } : r)) }, owner);
  const semTocar = (await req('GET', `/cards/sales?brandId=${visa.id}`, undefined, owner)).data.items.find((l) => l.id === visa2.id);
  check('reajuste da taxa não muda lançamento já feito', semTocar.feePercent === 2.29 && perto(semTocar.netAmount, 244.28) && semTocar.firstDueDate === '2024-12-23', semTocar);
  const editado = (await req('PUT', `/cards/sales/${visa2.id}`, { saleDate: '2024-11-23', amount: 300, brandId: visa.id, type: '2 A 6', installments: 3, notes: 'valor corrigido' }, owner)).data;
  check('editar valor/parcelas mantém a taxa e o prazo de quando foi lançado', editado.feePercent === 2.29 && perto(editado.netAmount, 300 * (1 - 0.0229)) && editado.firstDueDate === '2024-12-23' && editado.installments === 3, editado);
  const novo = (await lanca({ saleDate: '2024-11-23', amount: 100, brandId: visa.id, type: '2 A 6', installments: 2 })).data;
  check('lançamento NOVO usa a taxa nova', novo.feePercent === 9 && perto(novo.netAmount, 91) && novo.firstDueDate === '2025-01-07', novo);
  const trocou = (await req('PUT', `/cards/sales/${novo.id}`, { saleDate: '2024-11-23', amount: 100, brandId: visa.id, type: 'DÉBITO' }, owner)).data;
  check('trocar o tipo na edição usa a taxa atual do novo tipo', trocou.type === 'DÉBITO' && trocou.feePercent === 0.9 && trocou.installments === 1, trocou);

  // estorno (cancelamento parcial)
  const antesEst = (await req('GET', '/cards/resumo', undefined, owner)).data.totais;
  const est = await req('POST', `/cards/sales/${visa2.id}/estorno`, { valor: 100, observacao: 'devolveu 1 item' }, owner);
  check('estorno parcial: líquido e parcela sobre o que sobrou, mesma taxa', est.status === 200 && est.data.refundAmount === 100 && est.data.effectiveAmount === 200 && perto(est.data.netAmount, 200 * (1 - 0.0229)) && perto(est.data.installmentAmount, est.data.netAmount / 3) && est.data.amount === 300, est.data);
  const depoisEst = (await req('GET', '/cards/resumo', undefined, owner)).data;
  check('estorno sai do total de vendas e aparece à parte', perto(antesEst.bruto - depoisEst.totais.bruto, 100) && depoisEst.estornos.quantidade === 1 && perto(depoisEst.estornos.valor, 100), depoisEst.estornos);
  check('estorno do valor inteiro é recusado (é compra cancelada)', (await req('POST', `/cards/sales/${visa2.id}/estorno`, { valor: 300 }, owner)).status === 400);
  check('editar para valor menor que o estorno é recusado', (await req('PUT', `/cards/sales/${visa2.id}`, { saleDate: '2024-11-23', amount: 90, brandId: visa.id, type: '2 A 6', installments: 3 }, owner)).status === 400);
  const desfez = (await req('POST', `/cards/sales/${visa2.id}/estorno`, { valor: 0 }, owner)).data;
  check('estorno zero desfaz o estorno', desfez.refundAmount === 0 && perto(desfez.netAmount, 300 * (1 - 0.0229)), desfez);

  // compra cancelada
  const antesCanc = (await req('GET', '/cards/resumo', undefined, owner)).data;
  const canc = await req('POST', `/cards/sales/${deb.id}/cancelar`, { motivo: 'cliente desistiu' }, owner);
  check('compra cancelada', canc.status === 200 && canc.data.status === 'CANCELADA' && canc.data.cancelReason === 'cliente desistiu', canc.data);
  const depoisCanc = (await req('GET', '/cards/resumo', undefined, owner)).data;
  check('cancelada sai dos totais e aparece à parte', depoisCanc.totais.quantidade === antesCanc.totais.quantidade - 1 && perto(antesCanc.totais.bruto - depoisCanc.totais.bruto, 11) && depoisCanc.canceladas.quantidade === 1, depoisCanc.canceladas);
  const noReg = (await req('GET', `/cards/sales?brandId=${master.id}`, undefined, owner)).data;
  check('cancelada continua no registro, marcada', noReg.items.some((l) => l.id === deb.id && l.status === 'CANCELADA') && noReg.canceladas === 1, noReg.canceladas);
  check('cancelada não pode ser editada nem estornada (409)', (await req('PUT', `/cards/sales/${deb.id}`, { saleDate: '2024-11-21', amount: 12, brandId: master.id, type: 'DÉBITO' }, owner)).status === 409 && (await req('POST', `/cards/sales/${deb.id}/estorno`, { valor: 1 }, owner)).status === 409);
  check('reativar desfaz o cancelamento', (await req('POST', `/cards/sales/${deb.id}/reativar`, {}, owner)).data.status === 'ATIVA' && (await req('GET', '/cards/resumo', undefined, owner)).data.totais.quantidade === antesCanc.totais.quantidade);
  await req('POST', `/cards/sales/${deb.id}/cancelar`, {}, owner);

  // conferência de pagamentos
  const cal = (await req('GET', `/cards/sales/${dez.id}/parcelas`, undefined, owner)).data;
  check('calendário do lançamento: 10 parcelas com data e valor', cal.parcelas.length === 10 && cal.parcelas[0].data === '2024-04-04' && cal.parcelas[9].data === '2025-01-04' && cal.parcelas.every((p) => !p.paga && p.atrasada), cal.parcelas[0]);
  const m1 = (await req('POST', `/cards/sales/${dez.id}/parcelas/1`, { paga: true, pagoEm: '2024-04-05' }, owner)).data;
  check('marcar parcela como recebida', m1.parcelas[0].paga && m1.parcelas[0].pagoEm === '2024-04-05' && !m1.parcelas[1].paga, m1.parcelas[0]);
  const conf = (await req('GET', '/cards/conferencia?situacao=TODAS', undefined, owner)).data;
  const cDez = conf.items.find((c) => c.id === dez.id);
  check('conferência: cartão com 1/10 recebida, próxima = parcela 2, atrasada', cDez.parcelasPagas === 1 && cDez.proxima.numero === 2 && cDez.situacao === 'ATRASADA' && perto(cDez.recebido + cDez.aReceber, dez.netAmount), cDez);
  check('conferência não lista compra cancelada', !conf.items.some((c) => c.id === deb.id));
  check('desmarcar parcela', (await req('POST', `/cards/sales/${dez.id}/parcelas/1`, { paga: false }, owner)).data.parcelas[0].paga === false);
  check('parcela que não existe é recusada', (await req('POST', `/cards/sales/${dez.id}/parcelas/11`, { paga: true }, owner)).status === 400);
  const lote = (await req('POST', '/cards/conferencia/marcar-vencidas', { ate: '2024-12-31' }, owner)).data;
  const conf2 = (await req('GET', '/cards/conferencia?situacao=TODAS', undefined, owner)).data;
  check('marcar vencidas até uma data: 9 das 10 parcelas da venda em 10×', lote.marcadas > 0 && conf2.items.find((c) => c.id === dez.id).parcelasPagas === 9, { lote, p: conf2.items.find((c) => c.id === dez.id).parcelasPagas });
  check('conferência: contagem por situação fecha', conf2.contagem.pendentes + conf2.contagem.quitadas === conf2.contagem.todas && (await req('GET', '/cards/conferencia?situacao=QUITADAS', undefined, owner)).data.items.every((c) => c.situacao === 'QUITADA'), conf2.contagem);
  check('operadora não acessa a conferência (403)', (await req('GET', '/cards/conferencia', undefined, operadora.token)).status === 403);
  const exMaster = (await req('DELETE', `/cards/brands/${master.id}`, undefined, owner)).data;
  check('bandeira com lançamentos é só desativada', exMaster.desativada === true && (await req('GET', '/cards/brands', undefined, owner)).data.find((b) => b.id === master.id).active === false, exMaster);
  const elo = bandeiras.find((b) => b.name === 'REDE ELO');
  check('bandeira sem lançamentos é excluída', (await req('DELETE', `/cards/brands/${elo.id}`, undefined, owner)).data.desativada === false && !(await req('GET', '/cards/brands', undefined, owner)).data.some((b) => b.id === elo.id));
  check('bandeira com nome repetido é recusada (409)', (await req('POST', '/cards/brands', { name: 'rede visa', rates: [{ type: 'DÉBITO', feePercent: 1, settlementDays: 1 }] }, owner)).status === 409);

  console.log(`\n${passou} passaram, ${falhou} falharam`);
  if (falhas.length) { console.log('Falhas:', falhas); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
