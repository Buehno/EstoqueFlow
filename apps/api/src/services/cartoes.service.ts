/**
 * Recebíveis de cartão (01/12/2026) — a planilha "gestão de pagamentos do
 * cartão" dentro do sistema: bandeiras e taxas, lançamentos, previsão de
 * pagamentos, relatórios, simulação de adiantamento e dashboards.
 *
 * Regras (as mesmas da planilha):
 *   valor líquido      = valor da venda × (1 − taxa)
 *   valor parcelado    = valor líquido ÷ nº de parcelas
 *   1ª parcela         = data da venda + prazo de recebimento (dias corridos)
 *   parcelas seguintes = de mês em mês a partir da 1ª
 *
 * As datas são DIAS de calendário (sem fuso): tudo em UTC meia-noite.
 */
import { prisma } from '../lib/prisma.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const dia = (d: Date) => d.toISOString().slice(0, 10);
const mesDe = (d: Date) => d.toISOString().slice(0, 7);
export const paraData = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
const somaDias = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
/** Soma meses mantendo o dia; dia 31 em mês de 30 cai no último dia do mês. */
export function somaMeses(d: Date, n: number): Date {
  const alvo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d.getUTCDate(), ultimo));
  return alvo;
}

/** Bandeiras e taxas da planilha da loja (aba "Cadastro de cartões"). */
export const BANDEIRAS_PADRAO: { name: string; rates: { type: string; feePercent: number; settlementDays: number }[] }[] = [
  { name: 'REDE MASTER', rates: [
    { type: 'DÉBITO', feePercent: 0.85, settlementDays: 1 }, { type: 'CREDITO', feePercent: 1.63, settlementDays: 2 },
    { type: '2 A 6', feePercent: 2.18, settlementDays: 30 }, { type: '7 A 12', feePercent: 2.4, settlementDays: 30 } ] },
  { name: 'REDE VISA', rates: [
    { type: 'DÉBITO', feePercent: 0.9, settlementDays: 1 }, { type: 'CREDITO', feePercent: 1.89, settlementDays: 2 },
    { type: '2 A 6', feePercent: 2.29, settlementDays: 30 }, { type: '7 A 12', feePercent: 2.59, settlementDays: 30 } ] },
  { name: 'REDE ELO', rates: [
    { type: 'DÉBITO', feePercent: 1.01, settlementDays: 1 }, { type: 'CREDITO', feePercent: 1.9, settlementDays: 2 },
    { type: '2 A 6', feePercent: 2.47, settlementDays: 30 }, { type: '7 A 12', feePercent: 2.88, settlementDays: 30 } ] },
  { name: 'REDE AMEX', rates: [
    { type: 'CREDITO', feePercent: 3.01, settlementDays: 30 },
    { type: '2 A 6', feePercent: 3.41, settlementDays: 30 }, { type: '7 A 12', feePercent: 3.8, settlementDays: 30 } ] },
  { name: 'PIX', rates: [{ type: 'PIX', feePercent: 0, settlementDays: 0 }] },
];

// ─────────────────────────── bandeiras ───────────────────────────
const formatarBandeira = (b: { id: string; name: string; active: boolean; sortOrder: number; rates: { id: string; type: string; feePercent: unknown; settlementDays: number; sortOrder: number }[]; _count?: { sales: number } }) => ({
  id: b.id, name: b.name, active: b.active, sortOrder: b.sortOrder, lancamentos: b._count?.sales ?? 0,
  rates: [...b.rates].sort((a, c) => a.sortOrder - c.sortOrder).map((r) => ({ id: r.id, type: r.type, feePercent: Number(r.feePercent), settlementDays: r.settlementDays })),
});

export async function listarBandeiras(companyId: string) {
  const lista = await prisma.cardBrand.findMany({
    where: { companyId }, include: { rates: true, _count: { select: { sales: true } } },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
  return lista.map(formatarBandeira);
}

export interface TaxaEntrada { id?: string; type: string; feePercent: number; settlementDays: number }

function validarTaxas(rates: TaxaEntrada[]) {
  const vistos = new Set<string>();
  for (const r of rates) {
    const chave = r.type.trim().toUpperCase();
    if (!chave) throw badRequest('Todo tipo precisa de um nome (DÉBITO, CREDITO, 2 A 6…).');
    if (vistos.has(chave)) throw conflict(`O tipo "${r.type}" está repetido nesta bandeira.`);
    vistos.add(chave);
  }
}

export async function criarBandeira(companyId: string, dados: { name: string; rates: TaxaEntrada[] }) {
  const name = dados.name.trim();
  validarTaxas(dados.rates);
  if (await prisma.cardBrand.findFirst({ where: { companyId, name: { equals: name, mode: 'insensitive' } } })) {
    throw conflict(`Já existe a bandeira "${name}".`);
  }
  const ordem = await prisma.cardBrand.count({ where: { companyId } });
  const b = await prisma.cardBrand.create({
    data: {
      companyId, name, sortOrder: ordem,
      rates: { create: dados.rates.map((r, i) => ({ type: r.type.trim(), feePercent: r.feePercent, settlementDays: r.settlementDays, sortOrder: i })) },
    },
    include: { rates: true },
  });
  return formatarBandeira(b);
}

/** Atualiza nome/ativa e SUBSTITUI a tabela de taxas. Lançamentos já feitos guardam a taxa da época. */
export async function atualizarBandeira(companyId: string, id: string, dados: { name?: string; active?: boolean; rates?: TaxaEntrada[] }) {
  const atual = await prisma.cardBrand.findFirst({ where: { id, companyId } });
  if (!atual) throw notFound('Bandeira não encontrada.');
  if (dados.rates) validarTaxas(dados.rates);
  const name = dados.name?.trim();
  if (name && name.toLowerCase() !== atual.name.toLowerCase()) {
    if (await prisma.cardBrand.findFirst({ where: { companyId, id: { not: id }, name: { equals: name, mode: 'insensitive' } } })) {
      throw conflict(`Já existe a bandeira "${name}".`);
    }
  }
  await prisma.$transaction(async (tx) => {
    await tx.cardBrand.update({ where: { id }, data: { ...(name ? { name } : {}), ...(dados.active !== undefined ? { active: dados.active } : {}) } });
    if (dados.rates) {
      await tx.cardRate.deleteMany({ where: { brandId: id } });
      await tx.cardRate.createMany({ data: dados.rates.map((r, i) => ({ brandId: id, type: r.type.trim(), feePercent: r.feePercent, settlementDays: r.settlementDays, sortOrder: i })) });
    }
  });
  const b = await prisma.cardBrand.findUniqueOrThrow({ where: { id }, include: { rates: true, _count: { select: { sales: true } } } });
  return formatarBandeira(b);
}

/** Exclui a bandeira; com lançamentos, só desativa (some das listas de escolha, o histórico fica). */
export async function excluirBandeira(companyId: string, id: string) {
  const atual = await prisma.cardBrand.findFirst({ where: { id, companyId }, include: { _count: { select: { sales: true } } } });
  if (!atual) throw notFound('Bandeira não encontrada.');
  if (atual._count.sales > 0) {
    await prisma.cardBrand.update({ where: { id }, data: { active: false } });
    return { ok: true, desativada: true, lancamentos: atual._count.sales };
  }
  await prisma.cardBrand.delete({ where: { id } });
  return { ok: true, desativada: false, lancamentos: 0 };
}

/** Carrega as bandeiras da planilha que ainda não existem. Idempotente; não mexe nas que já existem. */
export async function carregarBandeirasPadrao(companyId: string) {
  let criadas = 0;
  for (const b of BANDEIRAS_PADRAO) {
    if (await prisma.cardBrand.findFirst({ where: { companyId, name: { equals: b.name, mode: 'insensitive' } } })) continue;
    await criarBandeira(companyId, b);
    criadas++;
  }
  return { criadas, total: BANDEIRAS_PADRAO.length };
}

// ─────────────────────────── lançamentos ───────────────────────────
export interface LancamentoEntrada {
  saleDate: string; amount: number; brandId: string; type: string;
  installments?: number | null; notes?: string | null;
}

/** Faixa de parcelas que o nome do tipo impõe: "2 A 6" → 2..6; os demais, 1. */
function faixaDoTipo(type: string): { min: number; max: number } {
  const m = /(\d+)\s*(?:A|a|-|–)\s*(\d+)/.exec(type);
  if (m) return { min: Number(m[1]), max: Number(m[2]) };
  return { min: 1, max: 1 };
}

async function montarLancamento(companyId: string, e: LancamentoEntrada) {
  const bandeira = await prisma.cardBrand.findFirst({ where: { id: e.brandId, companyId }, include: { rates: true } });
  if (!bandeira) throw notFound('Bandeira não encontrada.');
  const taxa = bandeira.rates.find((r) => r.type.trim().toUpperCase() === e.type.trim().toUpperCase());
  if (!taxa) throw badRequest(`A bandeira ${bandeira.name} não tem o tipo "${e.type}". Cadastre em Cadastro de cartões.`);
  const faixa = faixaDoTipo(taxa.type);
  const parcelas = e.installments && e.installments > 0 ? Math.trunc(e.installments) : faixa.min;
  if (parcelas < faixa.min || parcelas > faixa.max) {
    throw badRequest(faixa.max === 1
      ? `O tipo ${taxa.type} é em 1 parcela.`
      : `No tipo ${taxa.type} o número de parcelas vai de ${faixa.min} a ${faixa.max}.`);
  }
  const fee = Number(taxa.feePercent);
  const saleDate = paraData(e.saleDate);
  if (Number.isNaN(saleDate.getTime())) throw badRequest('Data da venda inválida.');
  return {
    saleDate, amount: r2(e.amount), brandId: bandeira.id, brandName: bandeira.name, type: taxa.type,
    feePercent: fee, settlementDays: taxa.settlementDays, installments: parcelas,
    netAmount: r2(e.amount * (1 - fee / 100)),
    firstDueDate: somaDias(saleDate, taxa.settlementDays),
    notes: e.notes?.trim() || null,
  };
}

type Venda = { id: string; saleDate: Date; amount: unknown; brandId: string | null; brandName: string; type: string; feePercent: unknown; settlementDays: number; installments: number; netAmount: unknown; firstDueDate: Date; notes: string | null; status?: string; canceledAt?: Date | null; cancelReason?: string | null; refundAmount?: unknown; refundedAt?: Date | null; refundNote?: string | null };

export const formatarLancamento = (v: Venda) => {
  const liquido = Number(v.netAmount);
  return {
    id: v.id, saleDate: dia(v.saleDate), amount: Number(v.amount), brandId: v.brandId, brandName: v.brandName, type: v.type,
    feePercent: Number(v.feePercent), installments: v.installments, netAmount: liquido,
    installmentAmount: r2(liquido / v.installments), feeAmount: r2(Number(v.amount) - Number(v.refundAmount ?? 0) - liquido),
    firstDueDate: dia(v.firstDueDate), notes: v.notes,
    status: v.status ?? 'ATIVA', canceledAt: v.canceledAt ? v.canceledAt.toISOString() : null, cancelReason: v.cancelReason ?? null,
    /** Estorno (cancelamento parcial): valor bruto devolvido; `effectiveAmount` é o que sobrou da venda. */
    refundAmount: Number(v.refundAmount ?? 0), refundedAt: v.refundedAt ? v.refundedAt.toISOString() : null, refundNote: v.refundNote ?? null,
    effectiveAmount: r2(Number(v.amount) - Number(v.refundAmount ?? 0)),
  };
};

export async function criarLancamento(companyId: string, userId: string, e: LancamentoEntrada) {
  const data = await montarLancamento(companyId, e);
  return formatarLancamento(await prisma.cardSale.create({ data: { ...data, companyId, createdById: userId } }));
}

/**
 * Edita um lançamento. REGRA DA TAXA: o lançamento é calculado para sempre
 * com a taxa e o prazo de quando foi cadastrado. Editar data, valor, parcelas
 * ou observação NÃO puxa a taxa atual do cadastro. A taxa só é relida quando
 * a pessoa troca a bandeira ou o tipo — aí vale a taxa atual do novo par.
 */
export async function atualizarLancamento(companyId: string, id: string, e: LancamentoEntrada) {
  const atual = await prisma.cardSale.findFirst({ where: { id, companyId } });
  if (!atual) throw notFound('Lançamento não encontrado.');
  if (atual.status === 'CANCELADA') throw conflict('Compra cancelada não pode ser editada. Reative antes.');
  const data = await montarLancamento(companyId, e);
  const mesmoPar = atual.brandId === data.brandId && atual.type.trim().toUpperCase() === data.type.trim().toUpperCase();
  const fee = mesmoPar ? Number(atual.feePercent) : data.feePercent;
  const prazo = mesmoPar ? atual.settlementDays : data.settlementDays;
  const estorno = Number(atual.refundAmount);
  if (estorno >= data.amount) throw badRequest(`Este lançamento tem ${estorno.toFixed(2).replace('.', ',')} de estorno: o valor da venda precisa ser maior que isso.`);
  return formatarLancamento(await prisma.cardSale.update({
    where: { id },
    data: {
      ...data, feePercent: fee, settlementDays: prazo,
      netAmount: r2((data.amount - estorno) * (1 - fee / 100)),
      firstDueDate: somaDias(data.saleDate, prazo),
      // diminuiu o nº de parcelas: as marcas de recebida das que deixaram de existir saem junto
      payments: { deleteMany: { number: { gt: data.installments } } },
    },
  }));
}

/** Compra cancelada: sai das contas (totais, previsão, parcelas), mas fica no registro. Não há exclusão. */
export async function cancelarLancamento(companyId: string, id: string, motivo?: string | null) {
  const atual = await prisma.cardSale.findFirst({ where: { id, companyId } });
  if (!atual) throw notFound('Lançamento não encontrado.');
  if (atual.status === 'CANCELADA') throw conflict('Esta compra já está cancelada.');
  return formatarLancamento(await prisma.cardSale.update({ where: { id }, data: { status: 'CANCELADA', canceledAt: new Date(), cancelReason: motivo?.trim() || null } }));
}

/** Desfaz um cancelamento marcado por engano. */
export async function reativarLancamento(companyId: string, id: string) {
  const atual = await prisma.cardSale.findFirst({ where: { id, companyId } });
  if (!atual) throw notFound('Lançamento não encontrado.');
  if (atual.status !== 'CANCELADA') throw conflict('Esta compra não está cancelada.');
  return formatarLancamento(await prisma.cardSale.update({ where: { id }, data: { status: 'ATIVA', canceledAt: null, cancelReason: null } }));
}

/**
 * Estorno = cancelamento PARCIAL: tira só um valor da venda (um dos itens foi
 * devolvido, por exemplo). `valor` é o total estornado do lançamento; 0 desfaz
 * o estorno. O líquido e as parcelas passam a valer sobre o que sobrou, com a
 * mesma taxa do cadastro original.
 */
export async function estornarLancamento(companyId: string, id: string, valor: number, obs?: string | null) {
  const atual = await prisma.cardSale.findFirst({ where: { id, companyId } });
  if (!atual) throw notFound('Lançamento não encontrado.');
  if (atual.status === 'CANCELADA') throw conflict('Compra cancelada não recebe estorno.');
  const bruto = Number(atual.amount);
  const v = r2(valor);
  if (v < 0) throw badRequest('O valor do estorno não pode ser negativo.');
  if (v >= bruto) throw badRequest('Estorno é parcial: para devolver a venda inteira, use "Compra cancelada".');
  return formatarLancamento(await prisma.cardSale.update({
    where: { id },
    data: {
      refundAmount: v, refundedAt: v > 0 ? new Date() : null, refundNote: v > 0 ? obs?.trim() || null : null,
      netAmount: r2((bruto - v) * (1 - Number(atual.feePercent) / 100)),
    },
  }));
}

export interface Filtro { brandId?: string; from?: string; to?: string }
const ondeVendas = (companyId: string, f: Filtro) => ({
  companyId,
  ...(f.brandId ? { brandId: f.brandId } : {}),
  ...(f.from || f.to ? { saleDate: { ...(f.from ? { gte: paraData(f.from) } : {}), ...(f.to ? { lte: paraData(f.to) } : {}) } } : {}),
});

export async function listarLancamentos(companyId: string, f: Filtro & { take: number; skip: number }) {
  const where = ondeVendas(companyId, f);
  const ativas = { ...where, status: 'ATIVA' };
  const [itens, total, soma, canceladas] = await Promise.all([
    prisma.cardSale.findMany({ where, orderBy: [{ saleDate: 'desc' }, { createdAt: 'desc' }], take: f.take, skip: f.skip }),
    prisma.cardSale.count({ where }),
    prisma.cardSale.aggregate({ where: ativas, _sum: { amount: true, netAmount: true, refundAmount: true } }),
    prisma.cardSale.count({ where: { ...where, status: 'CANCELADA' } }),
  ]);
  const estornos = Number(soma._sum.refundAmount ?? 0);
  return {
    total, canceladas, somaEstornos: estornos,
    /** Vendas ativas, já sem os estornos. */
    somaVendas: r2(Number(soma._sum.amount ?? 0) - estornos), somaLiquido: Number(soma._sum.netAmount ?? 0),
    items: itens.map(formatarLancamento),
  };
}

/**
 * Importação em lote — para trazer o histórico da planilha. Cada linha:
 * data, valor, bandeira (nome), tipo, parcelas, observação. Linha com erro
 * não entra e volta na lista de recusadas com o motivo; as boas entram.
 */
export async function importarLancamentos(companyId: string, userId: string, linhas: { saleDate: string; amount: number; brand: string; type: string; installments?: number | null; notes?: string | null }[]) {
  const bandeiras = await prisma.cardBrand.findMany({ where: { companyId } });
  const porNome = new Map(bandeiras.map((b) => [b.name.trim().toUpperCase(), b.id]));
  const recusadas: { linha: number; motivo: string }[] = [];
  const prontos: Awaited<ReturnType<typeof montarLancamento>>[] = [];
  for (const [i, l] of linhas.entries()) {
    try {
      const brandId = porNome.get(l.brand.trim().toUpperCase());
      if (!brandId) throw badRequest(`Bandeira "${l.brand}" não cadastrada.`);
      if (!(l.amount > 0)) throw badRequest('Valor da venda precisa ser maior que zero.');
      prontos.push(await montarLancamento(companyId, { ...l, brandId }));
    } catch (err) {
      recusadas.push({ linha: i + 1, motivo: err instanceof Error ? err.message : 'Linha inválida' });
    }
  }
  if (prontos.length) await prisma.cardSale.createMany({ data: prontos.map((p) => ({ ...p, companyId, createdById: userId })) });
  return { importadas: prontos.length, recusadas };
}

// ─────────────────────────── parcelas ───────────────────────────
/** As vendas que entram nas contas: só as ativas, com o valor bruto já descontado do estorno. */
function queContam<T extends Venda>(vendas: T[]): T[] {
  return vendas.filter((v) => (v.status ?? 'ATIVA') === 'ATIVA').map((v) => ({ ...v, amount: Number(v.amount) - Number(v.refundAmount ?? 0) }));
}

interface Parcela { vendaId: string; numero: number; de: number; data: Date; valor: number; brandId: string | null; brandName: string; type: string }

function parcelasDe(v: Venda): Parcela[] {
  const liquido = Number(v.netAmount);
  const cada = r2(liquido / v.installments);
  const out: Parcela[] = [];
  for (let k = 0; k < v.installments; k++) {
    out.push({
      vendaId: v.id, numero: k + 1, de: v.installments, data: somaMeses(v.firstDueDate, k),
      // a última parcela leva o centavo do arredondamento, para a soma fechar com o líquido
      valor: k === v.installments - 1 ? r2(liquido - cada * (v.installments - 1)) : cada,
      brandId: v.brandId, brandName: v.brandName, type: v.type,
    });
  }
  return out;
}

const NOME_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const rotuloMes = (ym: string) => `${NOME_MES[Number(ym.slice(5, 7)) - 1]}-${ym.slice(2, 4)}`;

/** Lista contínua de meses AAAA-MM entre dois meses (inclusive). */
function mesesEntre(de: string, ate: string): string[] {
  const out: string[] = [];
  let [a, m] = [Number(de.slice(0, 4)), Number(de.slice(5, 7))];
  while (`${a}-${String(m).padStart(2, '0')}` <= ate && out.length < 240) {
    out.push(`${a}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; a++; }
  }
  return out;
}

const FAIXAS = [
  { rotulo: '1 Parcela', min: 1, max: 1 }, { rotulo: '2 a 3 Parcelas', min: 2, max: 3 }, { rotulo: '4 a 6 Parcelas', min: 4, max: 6 },
  { rotulo: '7 a 12 parcelas', min: 7, max: 12 }, { rotulo: 'Mais do que 12 Parcelas', min: 13, max: 9999 },
];

function totais(vendas: Venda[]) {
  const bruto = vendas.reduce((a, v) => a + Number(v.amount), 0);
  const liquido = vendas.reduce((a, v) => a + Number(v.netAmount), 0);
  return {
    quantidade: vendas.length, bruto: r2(bruto), liquido: r2(liquido), taxas: r2(bruto - liquido),
    umaParcela: vendas.filter((v) => v.installments === 1).length,
    duasOuMais: vendas.filter((v) => v.installments > 1).length,
    taxaMedia: bruto > 0 ? Number((((bruto - liquido) / bruto) * 100).toFixed(2)) : 0,
  };
}

/**
 * Tudo que os Relatórios e os Dashboards mostram, numa chamada só. `brandId`
 * filtra o detalhe (mensal, por tipo, por faixa); o comparativo por bandeira
 * vem sempre de todas.
 */
export async function resumo(companyId: string, f: Filtro) {
  const brutas = await prisma.cardSale.findMany({ where: ondeVendas(companyId, { from: f.from, to: f.to }), orderBy: { saleDate: 'asc' } });
  const todas = queContam(brutas);
  const doFiltro = f.brandId ? brutas.filter((v) => v.brandId === f.brandId) : brutas;
  const vendas = f.brandId ? todas.filter((v) => v.brandId === f.brandId) : todas;
  const parcelas = vendas.flatMap(parcelasDe);
  const hoje = dia(new Date());

  const vendasMes = new Map<string, { bruto: number; liquido: number; qtd: number }>();
  for (const v of vendas) {
    const k = mesDe(v.saleDate);
    const c = vendasMes.get(k) ?? { bruto: 0, liquido: 0, qtd: 0 };
    c.bruto += Number(v.amount); c.liquido += Number(v.netAmount); c.qtd++;
    vendasMes.set(k, c);
  }
  const recebMes = new Map<string, { valor: number; qtd: number; aReceber: number }>();
  for (const p of parcelas) {
    const k = mesDe(p.data);
    const c = recebMes.get(k) ?? { valor: 0, qtd: 0, aReceber: 0 };
    c.valor += p.valor; c.qtd++;
    if (dia(p.data) >= hoje) c.aReceber += p.valor;
    recebMes.set(k, c);
  }
  const chaves = [...vendasMes.keys(), ...recebMes.keys()].sort();
  const meses = chaves.length ? mesesEntre(chaves[0]!, chaves[chaves.length - 1]!) : [];

  const porBandeira = new Map<string, Venda[]>();
  for (const v of todas) {
    const k = v.brandId ?? `nome:${v.brandName}`;
    porBandeira.set(k, [...(porBandeira.get(k) ?? []), v]);
  }
  const geral = totais(todas);
  const bandeiras = [...porBandeira.entries()].map(([chave, lista]) => {
    const t = totais(lista);
    const porTipo = new Map<string, Venda[]>();
    for (const v of lista) porTipo.set(v.type, [...(porTipo.get(v.type) ?? []), v]);
    return {
      brandId: lista[0]!.brandId, chave, name: lista[0]!.brandName, ...t,
      pctBruto: geral.bruto > 0 ? Number(((t.bruto / geral.bruto) * 100).toFixed(1)) : 0,
      pctLiquido: geral.liquido > 0 ? Number(((t.liquido / geral.liquido) * 100).toFixed(1)) : 0,
      pctTaxas: geral.taxas > 0 ? Number(((t.taxas / geral.taxas) * 100).toFixed(1)) : 0,
      tipos: [...porTipo.entries()].map(([type, l]) => ({ type, ...totais(l) })),
      faixas: FAIXAS.map((fx) => ({ rotulo: fx.rotulo, bruto: r2(l2(lista, fx)) })),
    };
  }).sort((a, b) => b.liquido - a.liquido);

  const porTipo = new Map<string, Venda[]>();
  for (const v of vendas) porTipo.set(v.type, [...(porTipo.get(v.type) ?? []), v]);

  return {
    /** Compras canceladas e estornos do filtro — fora dos totais, mostrados à parte. */
    canceladas: { quantidade: doFiltro.filter((v) => v.status === 'CANCELADA').length, valor: r2(doFiltro.filter((v) => v.status === 'CANCELADA').reduce((a, v) => a + Number(v.amount), 0)) },
    estornos: { quantidade: doFiltro.filter((v) => v.status === 'ATIVA' && Number(v.refundAmount) > 0).length, valor: r2(doFiltro.filter((v) => v.status === 'ATIVA').reduce((a, v) => a + Number(v.refundAmount), 0)) },
    totais: totais(vendas),
    aReceber: r2(parcelas.filter((p) => dia(p.data) >= hoje).reduce((a, p) => a + p.valor, 0)),
    meses: meses.map((ym) => ({
      mes: ym, rotulo: rotuloMes(ym),
      vendas: r2(vendasMes.get(ym)?.bruto ?? 0), liquido: r2(vendasMes.get(ym)?.liquido ?? 0), qtdVendas: vendasMes.get(ym)?.qtd ?? 0,
      recebimentos: r2(recebMes.get(ym)?.valor ?? 0), qtdParcelas: recebMes.get(ym)?.qtd ?? 0, aReceber: r2(recebMes.get(ym)?.aReceber ?? 0),
    })),
    tipos: [...porTipo.entries()].map(([type, l]) => ({ type, ...totais(l) })),
    faixas: FAIXAS.map((fx) => ({ rotulo: fx.rotulo, bruto: r2(l2(vendas, fx)), qtd: vendas.filter((v) => v.installments >= fx.min && v.installments <= fx.max).length })),
    bandeiras,
  };
}
const l2 = (lista: Venda[], fx: { min: number; max: number }) =>
  lista.filter((v) => v.installments >= fx.min && v.installments <= fx.max).reduce((a, v) => a + Number(v.amount), 0);

/**
 * Previsão de pagamentos — a matriz da planilha: uma linha por venda, uma
 * coluna por mês, o valor da parcela em cada mês. Paginada nas linhas; o
 * total por mês é sempre de TODAS as vendas do filtro.
 */
export async function previsao(companyId: string, f: Filtro & { take: number; skip: number; mesInicial?: string; meses: number }) {
  const where = ondeVendas(companyId, f);
  const todas = queContam(await prisma.cardSale.findMany({ where, orderBy: [{ saleDate: 'asc' }, { createdAt: 'asc' }] }));
  const todasParcelas = todas.flatMap(parcelasDe);
  const inicio = f.mesInicial ?? mesDe(new Date());
  const colunas = mesesEntre(inicio, mesDe(somaMeses(paraData(`${inicio}-01`), f.meses - 1)));
  const totalMes = new Map<string, number>();
  for (const p of todasParcelas) totalMes.set(mesDe(p.data), (totalMes.get(mesDe(p.data)) ?? 0) + p.valor);
  // só interessam, na página, as vendas com parcela dentro da janela de meses
  const naJanela = todas.filter((v) => parcelasDe(v).some((p) => colunas.includes(mesDe(p.data))));
  const pagina = naJanela.slice(f.skip, f.skip + f.take);
  return {
    total: naJanela.length,
    colunas: colunas.map((ym) => ({ mes: ym, rotulo: rotuloMes(ym), total: r2(totalMes.get(ym) ?? 0) })),
    linhas: pagina.map((v) => {
      const ps = parcelasDe(v);
      const porMes: Record<string, number> = {};
      for (const p of ps) if (colunas.includes(mesDe(p.data))) porMes[mesDe(p.data)] = r2((porMes[mesDe(p.data)] ?? 0) + p.valor);
      return { ...formatarLancamento(v), porMes };
    }),
  };
}

/** Detalhamento de recebimentos: parcela a parcela, num período de vencimento. */
export async function recebimentos(companyId: string, f: { brandId?: string; from: string; to: string }) {
  // uma parcela pode vencer até 12+ meses depois da venda: busca com folga de 3 anos para trás
  const vendas = queContam(await prisma.cardSale.findMany({
    where: { companyId, status: 'ATIVA', ...(f.brandId ? { brandId: f.brandId } : {}), saleDate: { gte: somaMeses(paraData(f.from), -36), lte: paraData(f.to) } },
  }));
  const itens = vendas.flatMap((v) => parcelasDe(v).map((p) => ({ ...p, saleDate: dia(v.saleDate), amount: Number(v.amount) })))
    .filter((p) => dia(p.data) >= f.from && dia(p.data) <= f.to)
    .sort((a, b) => a.data.getTime() - b.data.getTime());
  return {
    total: r2(itens.reduce((a, p) => a + p.valor, 0)),
    items: itens.map((p) => ({ vendaId: p.vendaId, data: dia(p.data), parcela: `${p.numero}/${p.de}`, valor: p.valor, brandName: p.brandName, type: p.type, saleDate: p.saleDate, amount: p.amount })),
  };
}

/**
 * Simulação de adiantamento (antecipação de recebíveis): quanto entra hoje se
 * as parcelas que vencem até `ate` forem antecipadas em `data`, com a taxa
 * mensal cobrada pela adquirente. Desconto simples pro rata dia:
 *   desconto = valor × (taxa mensal ÷ 30) × dias até o vencimento
 */
export async function simularAdiantamento(companyId: string, f: { data: string; ate: string; taxaMensal: number; brandId?: string }) {
  if (f.ate < f.data) throw badRequest('O limite de vencimento precisa ser depois da data do adiantamento.');
  const base = paraData(f.data);
  const { items } = await recebimentos(companyId, { brandId: f.brandId, from: f.data, to: f.ate });
  const porMes = new Map<string, { parcelas: number; valor: number; desconto: number }>();
  let valor = 0; let desconto = 0;
  for (const p of items) {
    const dias = Math.max(0, Math.round((paraData(p.data).getTime() - base.getTime()) / 86_400_000));
    const d = p.valor * (f.taxaMensal / 100 / 30) * dias;
    valor += p.valor; desconto += d;
    const k = p.data.slice(0, 7);
    const c = porMes.get(k) ?? { parcelas: 0, valor: 0, desconto: 0 };
    c.parcelas++; c.valor += p.valor; c.desconto += d;
    porMes.set(k, c);
  }
  return {
    data: f.data, ate: f.ate, taxaMensal: f.taxaMensal, parcelas: items.length,
    valor: r2(valor), desconto: r2(desconto), liquido: r2(valor - desconto),
    custoEfetivo: valor > 0 ? Number(((desconto / valor) * 100).toFixed(2)) : 0,
    meses: [...porMes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([ym, c]) => ({
      mes: ym, rotulo: rotuloMes(ym), parcelas: c.parcelas, valor: r2(c.valor), desconto: r2(c.desconto), liquido: r2(c.valor - c.desconto),
    })),
  };
}

// ─────────────────────────── conferência de pagamentos ───────────────────────────
type Situacao = 'QUITADA' | 'ATRASADA' | 'EM_DIA';

/** Parcelas de um lançamento com a marca de recebida (ou não) de cada uma. */
function parcelasConferidas(v: Venda, pagos: Map<number, Date>, hoje: string) {
  return parcelasDe(v).map((p) => {
    const pagoEm = pagos.get(p.numero);
    return {
      numero: p.numero, de: p.de, data: dia(p.data), valor: p.valor,
      paga: !!pagoEm, pagoEm: pagoEm ? dia(pagoEm) : null,
      atrasada: !pagoEm && dia(p.data) < hoje,
    };
  });
}

/**
 * Aba "Pagamentos": um cartão por lançamento ativo, com quantas parcelas já
 * foram conferidas como recebidas, a próxima a receber e se há atraso.
 */
export async function conferencia(companyId: string, f: Filtro & { situacao?: 'PENDENTES' | 'ATRASADAS' | 'QUITADAS' | 'TODAS'; take: number; skip: number }) {
  const hoje = dia(new Date());
  const vendas = queContam(await prisma.cardSale.findMany({ where: { ...ondeVendas(companyId, f), status: 'ATIVA' }, orderBy: [{ saleDate: 'desc' }, { createdAt: 'desc' }] }));
  const pagos = await prisma.cardInstallmentPaid.findMany({ where: { sale: { companyId } }, select: { saleId: true, number: true, paidAt: true } });
  const porVenda = new Map<string, Map<number, Date>>();
  for (const p of pagos) { if (!porVenda.has(p.saleId)) porVenda.set(p.saleId, new Map()); porVenda.get(p.saleId)!.set(p.number, p.paidAt); }

  const cartoes = vendas.map((v) => {
    const ps = parcelasConferidas(v, porVenda.get(v.id) ?? new Map(), hoje);
    const abertas = ps.filter((p) => !p.paga);
    const situacao: Situacao = abertas.length === 0 ? 'QUITADA' : abertas.some((p) => p.atrasada) ? 'ATRASADA' : 'EM_DIA';
    return {
      ...formatarLancamento(v), situacao,
      parcelasPagas: ps.length - abertas.length, parcelasAtrasadas: abertas.filter((p) => p.atrasada).length,
      recebido: r2(ps.filter((p) => p.paga).reduce((a, p) => a + p.valor, 0)),
      aReceber: r2(abertas.reduce((a, p) => a + p.valor, 0)),
      proxima: abertas[0] ? { numero: abertas[0].numero, data: abertas[0].data, valor: abertas[0].valor } : null,
    };
  });
  const contagem = {
    pendentes: cartoes.filter((c) => c.situacao !== 'QUITADA').length,
    atrasadas: cartoes.filter((c) => c.situacao === 'ATRASADA').length,
    quitadas: cartoes.filter((c) => c.situacao === 'QUITADA').length,
    todas: cartoes.length,
  };
  const sit = f.situacao ?? 'PENDENTES';
  const filtrados = cartoes.filter((c) => sit === 'TODAS' || (sit === 'PENDENTES' && c.situacao !== 'QUITADA') || (sit === 'ATRASADAS' && c.situacao === 'ATRASADA') || (sit === 'QUITADAS' && c.situacao === 'QUITADA'));
  // quem está atrasado aparece primeiro; depois, pela próxima parcela
  if (sit !== 'QUITADAS') filtrados.sort((a, b) => (a.proxima?.data ?? '9999').localeCompare(b.proxima?.data ?? '9999'));
  return {
    contagem, total: filtrados.length,
    aReceber: r2(filtrados.reduce((a, c) => a + c.aReceber, 0)),
    atrasado: r2(cartoes.reduce((a, c) => a + (c.situacao === 'ATRASADA' ? c.aReceber : 0), 0)),
    items: filtrados.slice(f.skip, f.skip + f.take),
  };
}

/** O calendário de um lançamento: todas as parcelas, com data, valor e se já foi conferida como recebida. */
export async function parcelasDoLancamento(companyId: string, id: string) {
  const v = await prisma.cardSale.findFirst({ where: { id, companyId }, include: { payments: true } });
  if (!v) throw notFound('Lançamento não encontrado.');
  const [efetiva] = queContam([{ ...v, status: 'ATIVA' }]);
  const pagos = new Map(v.payments.map((p) => [p.number, p.paidAt]));
  return { lancamento: formatarLancamento(v), parcelas: parcelasConferidas(efetiva!, pagos, dia(new Date())) };
}

/** Marca (ou desmarca) uma parcela como recebida. */
export async function marcarParcela(companyId: string, userId: string, id: string, numero: number, dados: { paga: boolean; pagoEm?: string | null }) {
  const v = await prisma.cardSale.findFirst({ where: { id, companyId } });
  if (!v) throw notFound('Lançamento não encontrado.');
  if (v.status === 'CANCELADA') throw conflict('Compra cancelada não tem parcelas a conferir.');
  if (numero < 1 || numero > v.installments) throw badRequest(`Este lançamento tem ${v.installments} parcela(s).`);
  if (dados.paga) {
    const paidAt = paraData(dados.pagoEm ?? dia(new Date()));
    await prisma.cardInstallmentPaid.upsert({
      where: { saleId_number: { saleId: id, number: numero } },
      create: { saleId: id, number: numero, paidAt, createdById: userId },
      update: { paidAt },
    });
  } else {
    await prisma.cardInstallmentPaid.deleteMany({ where: { saleId: id, number: numero } });
  }
  return parcelasDoLancamento(companyId, id);
}

/**
 * Marca como recebidas, de uma vez, todas as parcelas vencidas até `ate` que
 * ainda não foram conferidas — para pôr em dia o histórico importado da planilha.
 */
export async function marcarVencidasAte(companyId: string, userId: string, f: { ate: string; brandId?: string }) {
  const vendas = queContam(await prisma.cardSale.findMany({ where: { companyId, status: 'ATIVA', ...(f.brandId ? { brandId: f.brandId } : {}) } }));
  const ja = new Set((await prisma.cardInstallmentPaid.findMany({ where: { sale: { companyId } }, select: { saleId: true, number: true } })).map((p) => `${p.saleId}:${p.number}`));
  const novos = vendas.flatMap((v) => parcelasDe(v)
    .filter((p) => dia(p.data) <= f.ate && !ja.has(`${v.id}:${p.numero}`))
    .map((p) => ({ saleId: v.id, number: p.numero, paidAt: p.data, createdById: userId })));
  if (novos.length) await prisma.cardInstallmentPaid.createMany({ data: novos, skipDuplicates: true });
  return { marcadas: novos.length };
}
