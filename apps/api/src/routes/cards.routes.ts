/**
 * Recebíveis de cartão (01/12/2026) — ver services/cartoes.service.ts.
 * Tudo atrás da capacidade GERENCIAR_CARTOES (dado financeiro da loja).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, requireCap } from '../lib/auth.js';
import * as cartoes from '../services/cartoes.service.js';

const dataIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data no formato AAAA-MM-DD');
const mesIso = z.string().regex(/^\d{4}-\d{2}$/, 'Mês no formato AAAA-MM');
const idParam = z.object({ id: z.string().uuid() });
const taxaSchema = z.object({
  type: z.string().min(1).max(40),
  feePercent: z.coerce.number().min(0).max(100),
  settlementDays: z.coerce.number().int().min(0).max(365),
});
const lancamentoSchema = z.object({
  saleDate: dataIso,
  amount: z.coerce.number().positive().max(99_999_999),
  brandId: z.string().uuid(),
  type: z.string().min(1).max(40),
  installments: z.coerce.number().int().min(1).max(48).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});
const filtroSchema = z.object({ brandId: z.string().uuid().optional(), from: dataIso.optional(), to: dataIso.optional() });

export default async function cardsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', requireCap('GERENCIAR_CARTOES'));

  // ───── Cadastro de cartões (bandeiras e tipos) ─────
  app.get('/cards/brands', async (req) => cartoes.listarBandeiras(req.user!.companyId));
  app.post('/cards/brands', async (req) => {
    const body = z.object({ name: z.string().min(2).max(60), rates: z.array(taxaSchema).min(1).max(12) }).parse(req.body);
    return cartoes.criarBandeira(req.user!.companyId, body);
  });
  app.post('/cards/brands/carregar-padrao', async (req) => cartoes.carregarBandeirasPadrao(req.user!.companyId));
  app.put('/cards/brands/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const body = z.object({ name: z.string().min(2).max(60).optional(), active: z.boolean().optional(), rates: z.array(taxaSchema).min(1).max(12).optional() }).parse(req.body);
    return cartoes.atualizarBandeira(req.user!.companyId, id, body);
  });
  app.delete('/cards/brands/:id', async (req) => cartoes.excluirBandeira(req.user!.companyId, idParam.parse(req.params).id));

  // ───── Lançamentos ─────
  app.get('/cards/sales', async (req) => {
    const q = filtroSchema.extend({ take: z.coerce.number().min(1).max(500).default(100), skip: z.coerce.number().min(0).default(0) }).parse(req.query);
    return cartoes.listarLancamentos(req.user!.companyId, q);
  });
  app.post('/cards/sales', async (req) => cartoes.criarLancamento(req.user!.companyId, req.user!.id, lancamentoSchema.parse(req.body)));
  app.post('/cards/sales/importar', async (req) => {
    const body = z.object({
      linhas: z.array(z.object({
        saleDate: dataIso, amount: z.coerce.number(), brand: z.string().min(1), type: z.string().min(1),
        installments: z.coerce.number().int().min(1).max(48).nullable().optional(), notes: z.string().max(500).nullable().optional(),
      })).min(1).max(5000),
    }).parse(req.body);
    return cartoes.importarLancamentos(req.user!.companyId, req.user!.id, body.linhas);
  });
  app.put('/cards/sales/:id', async (req) =>
    cartoes.atualizarLancamento(req.user!.companyId, idParam.parse(req.params).id, lancamentoSchema.parse(req.body)));
  // Lançamento não é excluído (01/12/2026): compra desfeita vira "compra cancelada"; devolução parcial vira estorno.
  app.post('/cards/sales/:id/cancelar', async (req) => {
    const body = z.object({ motivo: z.string().max(300).nullable().optional() }).parse(req.body ?? {});
    return cartoes.cancelarLancamento(req.user!.companyId, idParam.parse(req.params).id, body.motivo);
  });
  app.post('/cards/sales/:id/reativar', async (req) => cartoes.reativarLancamento(req.user!.companyId, idParam.parse(req.params).id));
  app.post('/cards/sales/:id/estorno', async (req) => {
    const body = z.object({ valor: z.coerce.number().min(0).max(99_999_999), observacao: z.string().max(300).nullable().optional() }).parse(req.body);
    return cartoes.estornarLancamento(req.user!.companyId, idParam.parse(req.params).id, body.valor, body.observacao);
  });

  // ───── Conferência de pagamentos ─────
  app.get('/cards/conferencia', async (req) => {
    const q = filtroSchema.extend({
      situacao: z.enum(['PENDENTES', 'ATRASADAS', 'QUITADAS', 'TODAS']).default('PENDENTES'),
      take: z.coerce.number().min(1).max(200).default(60), skip: z.coerce.number().min(0).default(0),
    }).parse(req.query);
    return cartoes.conferencia(req.user!.companyId, q);
  });
  app.get('/cards/sales/:id/parcelas', async (req) => cartoes.parcelasDoLancamento(req.user!.companyId, idParam.parse(req.params).id));
  app.post('/cards/sales/:id/parcelas/:numero', async (req) => {
    const { id, numero } = z.object({ id: z.string().uuid(), numero: z.coerce.number().int().min(1).max(48) }).parse(req.params);
    const body = z.object({ paga: z.boolean(), pagoEm: dataIso.nullable().optional() }).parse(req.body);
    return cartoes.marcarParcela(req.user!.companyId, req.user!.id, id, numero, body);
  });
  app.post('/cards/conferencia/marcar-vencidas', async (req) => {
    const body = z.object({ ate: dataIso, brandId: z.string().uuid().optional() }).parse(req.body);
    return cartoes.marcarVencidasAte(req.user!.companyId, req.user!.id, body);
  });

  // ───── Previsão, relatórios, dashboards, simulação ─────
  app.get('/cards/previsao', async (req) => {
    const q = filtroSchema.extend({
      take: z.coerce.number().min(1).max(500).default(100), skip: z.coerce.number().min(0).default(0),
      mesInicial: mesIso.optional(), meses: z.coerce.number().int().min(1).max(36).default(12),
    }).parse(req.query);
    return cartoes.previsao(req.user!.companyId, q);
  });
  app.get('/cards/resumo', async (req) => cartoes.resumo(req.user!.companyId, filtroSchema.parse(req.query)));
  app.get('/cards/recebimentos', async (req) => {
    const q = z.object({ brandId: z.string().uuid().optional(), from: dataIso, to: dataIso }).parse(req.query);
    return cartoes.recebimentos(req.user!.companyId, q);
  });
  app.get('/cards/simulacao', async (req) => {
    const q = z.object({ data: dataIso, ate: dataIso, taxaMensal: z.coerce.number().min(0).max(30), brandId: z.string().uuid().optional() }).parse(req.query);
    return cartoes.simularAdiantamento(req.user!.companyId, q);
  });
}
