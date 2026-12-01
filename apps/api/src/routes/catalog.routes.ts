import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { authenticate, requireRole, requireCap, temCap, CAN_MANAGE } from '../lib/auth.js';
import { FOTOS_EQUIPAMENTOS } from '../assets/fotos-equipamentos.js';
import { conflict, notFound } from '../lib/errors.js';
import { enqueueProduct } from '../services/sync.service.js';
import { TABELAS_FORNECEDORES } from '../assets/tabelas-fornecedores.js';
import { FAMILIAS_PADRAO, resumo as resumoEmbalagem } from '../services/embalagem.js';
import { gerarIdsUnicos, proximoIdUnico } from '../services/master-data.service.js';
import { ajuste } from '../services/stock.service.js';
import { classificarPorNome } from '../services/compras.service.js';

/**
 * O estoque desta operação não tem etiqueta nem código impresso: o produto é
 * achado pela descrição. O SKU continua existindo como código interno, mas é
 * OPCIONAL — quando não vem preenchido, o sistema gera o ID único no formato
 * master data (PREFIXO-DA-CATEGORIA + sequencial, ex.: TUB-00012).
 */
async function gerarSku(companyId: string, categoryId: string | null): Promise<string> {
  return prisma.$transaction((tx) => proximoIdUnico(tx, companyId, categoryId));
}

/** Minúsculo e sem acento — "Abraçadeira 3/4" vira "abracadeira 3/4". */
export const normalizar = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Texto único contra o qual a busca do balcão roda. */
export const montarSearchText = (p: {
  name?: string | null; description?: string | null; size?: string | null;
  unit?: string | null; sku?: string | null; barcode?: string | null;
}) =>
  normalizar([p.name, p.description, p.size, p.unit, p.sku, p.barcode].filter(Boolean).join(' '));

/**
 * Busca por PALAVRA — é assim que o operador acha o item, já que o estoque não
 * tem etiqueta nem código impresso. Cada palavra digitada precisa aparecer no
 * texto normalizado do produto, em qualquer ordem e sem depender de acento:
 * "tubo 20 marrom", "marrom 20 tubo" e "tubo 20 marrom" dão o mesmo resultado.
 */
function filtroBusca(termo?: string) {
  const palavras = normalizar(termo ?? '').split(/\s+/).filter(Boolean).slice(0, 8);
  if (!palavras.length) return {};
  return {
    AND: palavras.map((palavra) => ({
      OR: [
        { searchText: { contains: palavra } },
        // fallback para registros antigos ainda sem o texto normalizado
        { name: { contains: palavra, mode: 'insensitive' as const } },
      ],
    })),
  };
}

/** Barra × metro: embalagem por comprimento. */
const camposEmbalagem = {
  packType: z.enum(['BARRA', 'ROLO']).nullable().optional(),
  packLength: z.coerce.number().positive().nullable().optional(),
};

/** Campos de preço de tabela (fornecedor) aceitos no cadastro de produto. */
const camposPrecoTabela = {
  /** Preço à vista próprio; vazio/nulo = não tem (vale só o preço de venda). */
  cashPrice: z.coerce.number().min(0).nullable().optional(),
  installmentTerms: z.string().max(120).nullable().optional(),
  priceTable: z.string().max(160).nullable().optional(),
  supplierCode: z.string().max(80).nullable().optional(),
  /** Venda sob encomenda: entra na proposta sem exigir saldo. */
  onDemand: z.boolean().optional(),
  /** Item temporário: fora da contagem de itens efetivos e do alerta de compra. */
  temporary: z.boolean().optional(),
  /**
   * Foto do produto (01/12/2026), como data URI já comprimida no navegador.
   * É a foto que o /peça mostra ao lado do item e leva para a proposta.
   */
  imageUrl: z.string().max(700_000).regex(/^data:image\/(png|jpe?g|webp);base64,/).nullable().optional(),
};

/** Campos de medida aceitos no cadastro de produto. */
const camposMedida = {
  size: z.string().max(60).optional().or(z.literal('')),
  measure: z.coerce.number().min(0).optional(),
  measureUnit: z.string().max(10).optional().or(z.literal('')),
};

export default async function catalogRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);

  // ─────────────────────── DEPÓSITOS ───────────────────────
  app.get('/warehouses', async (req) =>
    prisma.warehouse.findMany({
      where: { companyId: req.user!.companyId },
      orderBy: { code: 'asc' },
    }),
  );

  app.post('/warehouses', { preHandler: requireRole(...CAN_MANAGE) }, async (req) => {
    const body = z
      .object({
        code: z.string().min(1),
        name: z.string().min(2),
        address: z.string().optional(),
        city: z.string().optional(),
        state: z.string().optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(req.body);

    const dup = await prisma.warehouse.findFirst({
      where: { companyId: req.user!.companyId, code: body.code },
    });
    if (dup) throw conflict(`Já existe um depósito com o código ${body.code}.`);

    if (body.isDefault) {
      await prisma.warehouse.updateMany({
        where: { companyId: req.user!.companyId },
        data: { isDefault: false },
      });
    }
    return prisma.warehouse.create({ data: { ...body, companyId: req.user!.companyId } });
  });

  app.patch('/warehouses/:id', { preHandler: requireRole(...CAN_MANAGE) }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z
      .object({
        code: z.string().min(1).optional(),
        name: z.string().min(2).optional(),
        address: z.string().optional(),
        city: z.string().optional(),
        state: z.string().optional(),
        active: z.boolean().optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(req.body);

    const w = await prisma.warehouse.findFirst({ where: { id, companyId: req.user!.companyId } });
    if (!w) throw notFound('Depósito não encontrado.');

    if (body.code && body.code !== w.code) {
      const dup = await prisma.warehouse.findFirst({
        where: { companyId: req.user!.companyId, code: body.code, id: { not: id } },
      });
      if (dup) throw conflict(`Já existe um depósito com o código ${body.code}.`);
    }
    if (body.isDefault) {
      await prisma.warehouse.updateMany({
        where: { companyId: req.user!.companyId },
        data: { isDefault: false },
      });
    }
    return prisma.warehouse.update({ where: { id }, data: body });
  });

  // ─────────────────────── CATEGORIAS ───────────────────────
  /** Categorias com a contagem de produtos ativos — a tela Produtos → Categorias usa. */
  app.get('/categories', async (req) => {
    const lista = await prisma.category.findMany({
      where: { companyId: req.user!.companyId },
      orderBy: { name: 'asc' },
      include: { _count: { select: { products: { where: { active: true } } } } },
    });
    return lista.map(({ _count, ...c }) => ({ ...c, produtos: _count.products }));
  });

  /** Nova categoria: `kind` (PECA | EQUIPAMENTO) vem do nome se não for informado. */
  app.post('/categories', { preHandler: requireCap('GERENCIAR_CADASTROS') }, async (req) => {
    const body = z.object({ name: z.string().min(1), color: z.string().optional(), kind: z.enum(['PECA', 'EQUIPAMENTO']).optional() }).parse(req.body);
    return prisma.category.create({ data: { ...body, kind: body.kind ?? classificarPorNome(body.name), companyId: req.user!.companyId } });
  });

  /** Edita nome, cor, prefixo do ID único (3 letras, único na empresa) e peça/equipamento. */
  app.patch('/categories/:id', { preHandler: requireCap('GERENCIAR_CADASTROS') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z
      .object({
        name: z.string().min(1).optional(),
        color: z.string().optional(),
        codePrefix: z.string().regex(/^[A-Za-z]{3}$/, 'O prefixo tem exatamente 3 letras').transform((v) => v.toUpperCase()).optional(),
        kind: z.enum(['PECA', 'EQUIPAMENTO']).optional(),
      })
      .parse(req.body);
    const companyId = req.user!.companyId;
    const atual = await prisma.category.findFirst({ where: { id, companyId } });
    if (!atual) throw notFound('Categoria não encontrada.');
    if (body.codePrefix) {
      const ocupado = await prisma.category.findFirst({ where: { companyId, codePrefix: body.codePrefix, id: { not: id } } });
      if (ocupado) throw conflict(`O prefixo ${body.codePrefix} já é usado pela categoria "${ocupado.name}".`);
      if (body.codePrefix === 'GER' && normalizar(atual.name) !== 'geral') throw conflict('GER é reservado para produtos sem categoria (e para a categoria "Geral").');
    }
    return prisma.category.update({ where: { id }, data: body });
  });

  // ─────────────────────── FORNECEDORES ───────────────────────
  app.get('/suppliers', async (req) =>
    prisma.supplier.findMany({
      where: { companyId: req.user!.companyId },
      orderBy: { name: 'asc' },
    }),
  );

  app.post('/suppliers', { preHandler: requireCap('GERENCIAR_CADASTROS') }, async (req) => {
    const body = z
      .object({
        name: z.string().min(2),
        cnpj: z.string().optional(),
        email: z.string().email().optional().or(z.literal('')),
        phone: z.string().optional(),
        notes: z.string().optional(),
      })
      .parse(req.body);
    return prisma.supplier.create({ data: { ...body, companyId: req.user!.companyId } });
  });

  // ─────────────────────── CLIENTES ───────────────────────
  app.get('/customers', async (req) => {
    const q = z.object({ search: z.string().optional() }).parse(req.query);
    return prisma.customer.findMany({
      where: {
        companyId: req.user!.companyId,
        ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
      },
      orderBy: { name: 'asc' },
      take: 50,
    });
  });

  app.post('/customers', async (req) => {
    const body = z
      .object({
        name: z.string().min(2),
        document: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().email().optional().or(z.literal('')),
      })
      .parse(req.body);
    return prisma.customer.create({ data: { ...body, companyId: req.user!.companyId } });
  });

  // ─────────────────────── PRODUTOS ───────────────────────
  app.get('/products', async (req) => {
    const q = z
      .object({
        search: z.string().optional(),
        categoryId: z.string().uuid().optional(),
        active: z.enum(['true', 'false']).optional(),
        temporary: z.enum(['true', 'false']).optional(),
        take: z.coerce.number().min(1).max(500).default(100),
        skip: z.coerce.number().min(0).default(0),
      })
      .parse(req.query);

    const where = {
      companyId: req.user!.companyId,
      ...(q.active ? { active: q.active === 'true' } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.temporary ? { temporary: q.temporary === 'true' } : {}),
      ...filtroBusca(q.search),
    };

    const [items, total, efetivos, temporarios] = await Promise.all([
      prisma.product.findMany({
        where,
        include: { category: true, supplier: true, stockItems: { include: { warehouse: true } } },
        orderBy: { name: 'asc' },
        take: q.take,
        skip: q.skip,
      }),
      prisma.product.count({ where }),
      prisma.product.count({ where: { companyId: req.user!.companyId, active: true, temporary: false } }),
      prisma.product.count({ where: { companyId: req.user!.companyId, active: true, temporary: true } }),
    ]);

    return {
      total,
      /** Contagens do catálogo ativo: itens efetivos × temporários. */
      contagem: { efetivos, temporarios },
      items: items.map((p) => ({
        ...p,
        // A foto não vai na lista (pesaria megabytes): só o indicador. Ela vem em GET /products/:id/imagem e na busca.
        imageUrl: undefined,
        temImagem: !!p.imageUrl,
        costPrice: Number(p.costPrice),
        salePrice: Number(p.salePrice),
        cashPrice: p.cashPrice == null ? null : Number(p.cashPrice),
        measure: p.measure == null ? null : Number(p.measure),
        packLength: p.packLength == null ? null : Number(p.packLength),
        embalagem: p.packType && p.packLength && Number(p.packLength) > 0
          ? resumoEmbalagem(
              { pecas: p.stockItems.reduce((a, s) => a + Number(s.quantity), 0), sobraM: p.stockItems.reduce((a, s) => a + Number(s.remnant), 0) },
              Number(p.packLength), p.packType)
          : null,
        minStock: Number(p.minStock),
        maxStock: p.maxStock == null ? null : Number(p.maxStock),
        totalStock: p.stockItems.reduce((a, s) => a + Number(s.quantity), 0),
        stockByWarehouse: p.stockItems.map((s) => ({
          warehouseId: s.warehouseId,
          warehouse: s.warehouse.name,
          code: s.warehouse.code,
          quantity: Number(s.quantity),
        })),
      })),
    };
  });

  /**
   * ID único / master data: gera PREFIXO-DA-CATEGORIA + sequencial para todo
   * produto que ainda não tem um ID nesse formato. O código anterior fica em
   * `legacySku` e continua achável na busca. Idempotente.
   */
  app.post('/products/gerar-ids-unicos', { preHandler: requireCap('EDITAR_PRODUTOS') }, async (req) =>
    gerarIdsUnicos(req.user!.companyId, montarSearchText),
  );

  /**
   * Barra × metro — aplica as famílias padrão (tubo de cobre 5 m, aquatherm
   * 3 m, marrom 6 m, condulete 3 m, PPR 3 m, Elumaflex rolo 2 m) nos
   * produtos cujo nome bate com a família e que ainda não têm embalagem
   * cadastrada. Idempotente; nunca sobrescreve uma embalagem já definida.
   */
  app.post('/products/aplicar-embalagens-padrao', { preHandler: requireCap('EDITAR_PRODUTOS') }, async (req) => {
    const companyId = req.user!.companyId;
    const produtos = await prisma.product.findMany({ where: { companyId, active: true, packType: null }, select: { id: true, name: true } });
    const aplicados: Record<string, number> = {};
    let total = 0;
    for (const p of produtos) {
      const nome = normalizar(p.name);
      const fam = FAMILIAS_PADRAO.find((f) => f.palavras.some((w) => nome.includes(normalizar(w))));
      if (!fam) continue;
      // Só tubos/rolos: "cobre" sozinho pegaria "cotovelo de cobre"; exige a palavra tubo (ou a marca do rolo).
      if (fam.tipo === 'BARRA' && !/\btubo/.test(nome)) continue;
      await prisma.product.update({ where: { id: p.id }, data: { packType: fam.tipo, packLength: fam.metros } });
      aplicados[fam.familia] = (aplicados[fam.familia] ?? 0) + 1;
      total++;
    }
    return { total, aplicados, familias: FAMILIAS_PADRAO };
  });

  /**
   * Carrega as tabelas de preço dos fornecedores (SOLIS, SYLLENT, INOVA, THOLZ
   * e a SODRAMAR 2015/2016 marcada como desatualizada) como produtos do
   * catálogo, com preço parcelado e à vista, vendidos SOB ENCOMENDA (entram na
   * proposta mesmo sem saldo). Idempotente pelo SKU: rodar de novo atualiza
   * preços/descrições e não duplica; estoque e saldo nunca são tocados.
   */
  app.post('/products/seed-tabelas-fornecedores', { preHandler: requireCap('EDITAR_PRODUTOS') }, async (req) => {
    const companyId = req.user!.companyId;

    const categorias = new Map<string, string>();
    for (const nome of new Set(TABELAS_FORNECEDORES.map((t) => t.categoria))) {
      const c = await prisma.category.upsert({
        where: { companyId_name: { companyId, name: nome } },
        update: {},
        create: { companyId, name: nome, kind: classificarPorNome(nome) },
      });
      categorias.set(nome, c.id);
    }
    const fornecedores = new Map<string, string>();
    for (const nome of new Set(TABELAS_FORNECEDORES.map((t) => t.fornecedor))) {
      const f = await prisma.supplier.upsert({
        where: { companyId_name: { companyId, name: nome } },
        update: {},
        create: { companyId, name: nome, notes: 'Cadastrado a partir da tabela de preços do fabricante.' },
      });
      fornecedores.set(nome, f.id);
    }

    let criados = 0, atualizados = 0;
    const ids: string[] = [];
    for (const t of TABELAS_FORNECEDORES) {
      const campos = {
        name: t.nome,
        description: t.descricao,
        unit: t.unidade,
        size: t.tamanho,
        salePrice: t.precoParcelado,
        cashPrice: t.precoAVista,
        installmentTerms: t.condicaoParcelado,
        priceTable: t.tabela,
        priceTableDate: new Date(`${t.vigencia}T00:00:00Z`),
        supplierCode: t.codigoFornecedor,
        onDemand: true,
        categoryId: categorias.get(t.categoria)!,
        supplierId: fornecedores.get(t.fornecedor)!,
        active: true,
      };
      // Depois de "Gerar IDs únicos" o SKU da tabela vira legacySku — acha pelos dois.
      const existente = await prisma.product.findFirst({ where: { companyId, OR: [{ sku: t.sku }, { legacySku: t.sku }] } });
      const searchText = montarSearchText({ ...campos, sku: t.sku, description: `${t.descricao ?? ''} ${t.fornecedor} ${t.codigoFornecedor ?? ''}` });
      if (existente) {
        await prisma.product.update({ where: { id: existente.id }, data: { ...campos, searchText } });
        ids.push(existente.id);
        atualizados++;
      } else {
        const novo = await prisma.product.create({ data: { companyId, sku: t.sku, ...campos, searchText } });
        ids.push(novo.id);
        criados++;
      }
    }
    await prisma.$transaction(async (tx) => { for (const id of ids) await enqueueProduct(tx, companyId, id); });

    const tabelas = [...new Set(TABELAS_FORNECEDORES.map((t) => t.tabela))];
    return { criados, atualizados, total: TABELAS_FORNECEDORES.length, tabelas };
  });

  /**
   * BUSCA DE BALCÃO — é o campo que o operador usa o dia inteiro.
   * Aceita palavras soltas ("tubo 20 marrom"), o código interno ou uma leitura
   * de código de barras. Devolve o item já com o saldo de cada depósito, para o
   * operador escolher sem precisar de etiqueta.
   */
  app.get('/products/search', async (req) => {
    const q = z
      .object({
        q: z.string().default(''),
        warehouseId: z.string().uuid().optional(),
        take: z.coerce.number().min(1).max(50).default(12),
        comSaldo: z.enum(['true', 'false']).optional(),
      })
      .parse(req.query);

    const companyId = req.user!.companyId;
    const termo = q.q.trim();

    // Leitura de código de barras / código interno exato entra na frente.
    const exato = termo
      ? await prisma.product.findFirst({
          where: { companyId, active: true, OR: [{ barcode: termo }, { sku: termo }, { legacySku: termo }] },
          include: { category: true, supplier: true, stockItems: { include: { warehouse: true } } },
        })
      : null;

    const encontrados = await prisma.product.findMany({
      where: {
        companyId,
        active: true,
        ...(exato ? { id: { not: exato.id } } : {}),
        ...filtroBusca(termo),
      },
      include: { category: true, supplier: true, stockItems: { include: { warehouse: true } } },
      orderBy: { name: 'asc' },
      take: q.take,
    });

    const lista = exato ? [exato, ...encontrados] : encontrados;

    const mapeado = lista.map((p) => {
      const porDeposito = p.stockItems.map((s) => ({
        warehouseId: s.warehouseId,
        warehouse: s.warehouse.name,
        code: s.warehouse.code,
        quantity: Number(s.quantity),
        remnant: Number(s.remnant),
      }));
      const medida =
        p.measure != null
          ? `${Number(p.measure).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${p.measureUnit ?? ''}`.trim()
          : null;
      return {
        id: p.id,
        sku: p.sku,
        barcode: p.barcode,
        name: p.name,
        description: p.description,
        imageUrl: p.imageUrl,
        unit: p.unit,
        size: p.size,
        measure: p.measure == null ? null : Number(p.measure),
        measureUnit: p.measureUnit,
        medidaFormatada: medida,
        category: p.category?.name ?? null,
        costPrice: Number(p.costPrice),
        salePrice: Number(p.salePrice),
        cashPrice: p.cashPrice == null ? null : Number(p.cashPrice),
        installmentTerms: p.installmentTerms,
        priceTable: p.priceTable,
        supplierCode: p.supplierCode,
        supplier: p.supplier?.name ?? null,
        onDemand: p.onDemand,
        temporary: p.temporary,
        legacySku: p.legacySku,
        packType: p.packType,
        packLength: p.packLength == null ? null : Number(p.packLength),
        // Barra × metro: peças inteiras + sobra, em m e cm, somando os depósitos.
        embalagem: p.packType && p.packLength && Number(p.packLength) > 0
          ? resumoEmbalagem(
              { pecas: p.stockItems.reduce((a, s) => a + Number(s.quantity), 0), sobraM: p.stockItems.reduce((a, s) => a + Number(s.remnant), 0) },
              Number(p.packLength), p.packType)
          : null,
        minStock: Number(p.minStock),
        exato: exato ? p.id === exato.id : false,
        totalStock: porDeposito.reduce((a, s) => a + s.quantity, 0),
        saldoNoDeposito: q.warehouseId
          ? (porDeposito.find((s) => s.warehouseId === q.warehouseId)?.quantity ?? 0)
          : null,
        stockByWarehouse: porDeposito,
      };
    });

    return {
      termo,
      total: mapeado.length,
      // Sob encomenda entra mesmo sem saldo: é vendido pela tabela do fornecedor.
      items: q.comSaldo === 'true' ? mapeado.filter((p) => p.totalStock > 0 || p.onDemand) : mapeado,
    };
  });

  /** Busca por código de barras — atalho opcional, para quem tiver leitor. */
  app.get('/products/barcode/:code', async (req) => {
    const { code } = z.object({ code: z.string().min(1) }).parse(req.params);
    const product = await prisma.product.findFirst({
      where: {
        companyId: req.user!.companyId,
        active: true,
        OR: [{ barcode: code }, { sku: code }],
      },
      include: { stockItems: { include: { warehouse: true } }, category: true },
    });
    if (!product) throw notFound(`Nenhum produto com o código "${code}".`);
    return {
      ...product,
      costPrice: Number(product.costPrice),
      salePrice: Number(product.salePrice),
      minStock: Number(product.minStock),
      stockByWarehouse: product.stockItems.map((s) => ({
        warehouseId: s.warehouseId,
        warehouse: s.warehouse.name,
        quantity: Number(s.quantity),
        avgCost: Number(s.avgCost),
      })),
    };
  });

  app.post('/products', { preHandler: requireCap('GERENCIAR_CADASTROS') }, async (req) => {
    const body = z
      .object({
        sku: z.string().optional().or(z.literal('')),
        barcode: z.string().optional().or(z.literal('')),
        name: z.string().min(2),
        description: z.string().optional(),
        unit: z.string().default('UN'),
        ...camposMedida,
        ...camposPrecoTabela,
        ...camposEmbalagem,
        costPrice: z.coerce.number().min(0).default(0),
        salePrice: z.coerce.number().min(0).default(0),
        minStock: z.coerce.number().min(0).default(0),
        maxStock: z.coerce.number().min(0).optional(),
        categoryId: z.string().uuid().optional().or(z.literal('')),
        supplierId: z.string().uuid().optional().or(z.literal('')),
      })
      .parse(req.body);

    const companyId = req.user!.companyId;
    const sku = body.sku?.trim() || (await gerarSku(companyId, body.categoryId || null));

    const dup = await prisma.product.findFirst({ where: { companyId, sku } });
    if (dup) throw conflict(`Já existe um produto com o código interno ${sku}.`);

    const product = await prisma.product.create({
      data: {
        companyId,
        sku,
        barcode: body.barcode || null,
        name: body.name,
        description: body.description,
        unit: body.unit,
        size: body.size || null,
        measure: body.measure ?? null,
        measureUnit: body.measureUnit || null,
        costPrice: body.costPrice,
        salePrice: body.salePrice,
        cashPrice: body.cashPrice ?? null,
        installmentTerms: body.installmentTerms || null,
        priceTable: body.priceTable || null,
        supplierCode: body.supplierCode || null,
        onDemand: body.onDemand ?? false,
        temporary: body.temporary ?? false,
        imageUrl: body.imageUrl ?? null,
        packType: body.packType ?? null,
        packLength: body.packType ? body.packLength ?? null : null,
        minStock: body.minStock,
        maxStock: body.maxStock,
        categoryId: body.categoryId || null,
        supplierId: body.supplierId || null,
      },
    });

    await prisma.$transaction(async (tx) => enqueueProduct(tx, req.user!.companyId, product.id));
    return product;
  });

  /**
   * REMOVER do sistema (cadastro duplicado, item que não se vende mais).
   * Não apaga nada do banco: zera o saldo de cada depósito com um AJUSTE
   * rastreável (motivo + quem fez) e desativa o cadastro. O produto some da
   * busca, do balcão, do /peça, das propostas novas e da lista de compra; o
   * histórico e as propostas antigas continuam intactos. Reativável.
   */
  app.post('/products/:id/remover', { preHandler: requireCap('EDITAR_PRODUTOS') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { motivo } = z.object({ motivo: z.string().optional() }).parse(req.body ?? {});
    const companyId = req.user!.companyId;
    const produto = await prisma.product.findFirst({ where: { id, companyId }, include: { stockItems: true } });
    if (!produto) throw notFound('Produto não encontrado.');

    let zerados = 0;
    for (const s of produto.stockItems) {
      if (Number(s.quantity) === 0 && Number(s.remnant) === 0) continue;
      await ajuste({
        companyId, userId: req.user!.id, productId: id, warehouseId: s.warehouseId,
        newQuantity: 0, ...(produto.packType ? { newRemnantMeters: 0 } : {}),
        reason: motivo?.trim() || 'Remoção de cadastro',
      });
      zerados++;
    }
    await prisma.product.update({ where: { id }, data: { active: false } });
    return { ok: true, depositosZerados: zerados };
  });

  /**
   * EXCLUIR de vez. Apaga o produto, o saldo e o histórico de movimentos e
   * contagens dele; nas propostas e modelos antigos o item fica como texto
   * livre (a descrição continua lá, só perde o vínculo). Produto que já foi
   * VENDIDO no balcão não é apagado — a venda ficaria sem o item — e volta
   * 409 explicando; esse continua só desativado.
   */
  app.delete('/products/:id', { preHandler: requireCap('EDITAR_PRODUTOS') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const companyId = req.user!.companyId;
    const produto = await prisma.product.findFirst({ where: { id, companyId } });
    if (!produto) throw notFound('Produto não encontrado.');
    const vendas = await prisma.saleItem.count({ where: { productId: id } });
    if (vendas > 0) {
      await prisma.product.update({ where: { id }, data: { active: false } });
      throw conflict(`"${produto.name}" já aparece em ${vendas} venda(s) do balcão e não pode ser apagado sem estragar essas vendas. Ele foi desativado: não aparece mais em busca, balcão, propostas nem lista de compra.`);
    }
    const r = await prisma.$transaction(async (tx) => {
      const movimentos = await tx.movement.deleteMany({ where: { productId: id, companyId } });
      await tx.inventoryCountItem.deleteMany({ where: { productId: id } });
      await tx.product.delete({ where: { id } }); // saldo (stock_items) vai junto; propostas ficam com o texto
      return { movimentos: movimentos.count };
    });
    return { ok: true, movimentosApagados: r.movimentos };
  });

  /**
   * Carrega as fotos dos equipamentos que a loja enviou (assets/fotos-equipamentos.ts).
   * Produto que já existe com o mesmo nome (ou que casa com o padrão da foto) e
   * ainda está SEM foto recebe a foto; equipamento que não está no catálogo é
   * criado como "sob encomenda", sem preço e sem estoque sugerido, para aparecer
   * no /peça. Idempotente: nunca troca foto já cadastrada nem duplica produto.
   */
  app.post('/products/carregar-fotos-equipamentos', { preHandler: requireCap('EDITAR_PRODUTOS') }, async (req) => {
    const companyId = req.user!.companyId;
    const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const ativos = await prisma.product.findMany({ where: { companyId, active: true }, select: { id: true, name: true, sku: true, imageUrl: true, description: true } });
    const criados: string[] = [];
    const comFotoNova: string[] = [];
    const jaTinham: string[] = [];
    const comDescricaoNova: string[] = [];
    const semDescricao: string[] = [];
    /** "SYLLENT PISCINA 3/4 CV" → "Bomba com pré filtro de 3/4 CV – Syllent" (o texto das propostas da loja). */
    const descricaoDe = (foto: (typeof FOTOS_EQUIPAMENTOS)[number], nomeProduto: string): string | null => {
      if (foto.descricao) return foto.descricao;
      const cv = /([\d.,/]+)\s*CV/i.exec(nomeProduto);
      return foto.existentes && cv ? `Bomba com pré filtro de ${cv[1]} CV – Syllent` : null;
    };
    for (const foto of FOTOS_EQUIPAMENTOS) {
      const alvos = foto.existentes
        ? ativos.filter((p) => foto.existentes!.test(p.name))
        : ativos.filter((p) => norm(p.name) === norm(foto.nome));
      if (alvos.length) {
        for (const p of alvos) {
          // Nunca troca o que alguém já cadastrou: só preenche foto e descrição que estão vazias —
          // ou troca o resumo que a própria carga gravava antes pelo texto completo da proposta.
          const atual = p.description?.trim() ?? '';
          const eResumoDaCarga = !!foto.descricaoAntiga && atual === foto.descricaoAntiga.trim();
          const descricao = !atual || eResumoDaCarga ? descricaoDe(foto, p.name) : null;
          if (p.imageUrl) jaTinham.push(p.name); else comFotoNova.push(p.name);
          if (descricao) comDescricaoNova.push(p.name);
          else if (!p.description?.trim()) semDescricao.push(p.name);
          if (!p.imageUrl || descricao) {
            await prisma.product.update({ where: { id: p.id }, data: { ...(p.imageUrl ? {} : { imageUrl: foto.imageUrl }), ...(descricao ? { description: descricao } : {}) } });
          }
        }
        continue;
      }
      if (foto.existentes) continue; // foto só para produtos existentes: não cria nada
      const sku = await gerarSku(companyId, null);
      const descricao = descricaoDe(foto, foto.nome);
      const campos = { name: foto.nome, sku, unit: 'UN', onDemand: true, imageUrl: foto.imageUrl, ...(descricao ? { description: descricao } : {}) };
      await prisma.product.create({ data: { ...campos, companyId, searchText: montarSearchText(campos) } });
      criados.push(foto.nome);
      if (descricao) comDescricaoNova.push(foto.nome); else semDescricao.push(foto.nome);
    }
    return { criados, comFotoNova, jaTinham, comDescricaoNova, semDescricao, total: FOTOS_EQUIPAMENTOS.length };
  });

  /** A foto de um produto (fora da lista, que não a carrega). */
  app.get('/products/:id/imagem', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const p = await prisma.product.findFirst({ where: { id, companyId: req.user!.companyId }, select: { imageUrl: true } });
    if (!p) throw notFound('Produto não encontrado.');
    return { imageUrl: p.imageUrl };
  });

  app.patch('/products/:id', { preHandler: requireCap('EDITAR_PRODUTOS') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z
      .object({
        sku: z.string().min(1).optional(),
        barcode: z.string().optional().or(z.literal('')),
        name: z.string().min(2).optional(),
        description: z.string().optional(),
        unit: z.string().optional(),
        ...camposMedida,
        ...camposPrecoTabela,
        ...camposEmbalagem,
        costPrice: z.coerce.number().min(0).optional(),
        salePrice: z.coerce.number().min(0).optional(),
        minStock: z.coerce.number().min(0).optional(),
        maxStock: z.coerce.number().min(0).optional(),
        categoryId: z.string().uuid().optional().or(z.literal('')),
        supplierId: z.string().uuid().optional().or(z.literal('')),
        active: z.boolean().optional(),
      })
      .parse(req.body);

    const exists = await prisma.product.findFirst({ where: { id, companyId: req.user!.companyId } });
    if (!exists) throw notFound('Produto não encontrado.');

    const mesclado = { ...exists, ...body };
    if (mesclado.packType && !(mesclado.packLength && Number(mesclado.packLength) > 0)) {
      throw conflict('Produto em barra/rolo precisa do comprimento da peça em metros.');
    }
    const product = await prisma.product.update({
      where: { id },
      data: {
        ...body,
        ...(body.packType === null ? { packLength: null } : {}),
        barcode: body.barcode === '' ? null : body.barcode,
        size: body.size === '' ? null : body.size,
        measureUnit: body.measureUnit === '' ? null : body.measureUnit,
        categoryId: body.categoryId === '' ? null : body.categoryId,
        supplierId: body.supplierId === '' ? null : body.supplierId,
        searchText: montarSearchText(mesclado as never),
      },
    });
    await prisma.$transaction(async (tx) => enqueueProduct(tx, req.user!.companyId, product.id));
    return product;
  });

  /** Importação em lote (CSV colado no front). */
  app.post('/products/bulk', { preHandler: requireCap('GERENCIAR_CADASTROS') }, async (req) => {
    const body = z
      .object({
        items: z
          .array(
            z.object({
              sku: z.string().min(1),
              name: z.string().min(1),
              barcode: z.string().optional(),
              unit: z.string().default('UN'),
              size: z.string().optional(),
              measure: z.coerce.number().optional(),
              measureUnit: z.string().optional(),
              categoria: z.string().optional(),
              costPrice: z.coerce.number().default(0),
              salePrice: z.coerce.number().default(0),
              minStock: z.coerce.number().default(0),
            }),
          )
          .min(1)
          .max(1000),
      })
      .parse(req.body);

    const companyId = req.user!.companyId;
    let criados = 0;
    let atualizados = 0;
    let ignorados = 0;

    // resolve as categorias informadas por nome, criando as que faltarem
    const nomesCategoria = [...new Set(body.items.map((i) => i.categoria).filter(Boolean) as string[])];
    const categorias = new Map<string, string>();
    for (const nome of nomesCategoria) {
      const existente = await prisma.category.findFirst({ where: { companyId, name: nome } });
      const cat = existente ?? (await prisma.category.create({ data: { companyId, name: nome, kind: classificarPorNome(nome) } }));
      categorias.set(nome, cat.id);
    }

    for (const item of body.items) {
      const { categoria, ...campos } = item;
      const dados = {
        ...campos,
        size: campos.size || null,
        measure: campos.measure ?? null,
        measureUnit: campos.measureUnit || null,
        barcode: campos.barcode || null,
        categoryId: categoria ? (categorias.get(categoria) ?? null) : undefined,
        searchText: montarSearchText(campos),
      };
      const existing = await prisma.product.findFirst({ where: { companyId, sku: item.sku } });
      // Importação cria à vontade; ALTERAR produto existente é só de quem pode editar.
      if (existing && !temCap(req.user, 'EDITAR_PRODUTOS')) { ignorados++; continue; }
      const saved = existing
        ? await prisma.product.update({ where: { id: existing.id }, data: dados })
        : await prisma.product.create({ data: { ...dados, companyId } });
      existing ? atualizados++ : criados++;
      await prisma.$transaction(async (tx) => enqueueProduct(tx, companyId, saved.id));
    }
    return { criados, atualizados, ignorados, total: body.items.length };
  });
}
