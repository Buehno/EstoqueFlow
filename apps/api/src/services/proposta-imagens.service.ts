/**
 * Fotos das propostas (01/12/2026).
 *
 * A proposta padrão da loja traz as fotos dos produtos (boiler, coletor…)
 * depois da validade. As fotos ficam em cada item (`imageUrl`), mas modelos
 * e propostas criados ANTES de as fotos existirem ficaram sem elas — e aí a
 * exportação sai sem imagem. Esta rotina completa o que falta, a partir das
 * fotos dos modelos reais (`assets/modelos-reais.ts`):
 *
 *   • itens de MODELO cujo modelo tem o mesmo escopo de um modelo real;
 *   • itens de PROPOSTA ainda em andamento (rascunho → negociação) com o
 *     mesmo escopo.
 *
 * Só preenche item SEM foto e cuja descrição começa igual à do modelo real;
 * nunca troca uma foto que alguém já colocou. Idempotente — roda no boot.
 */
import { prisma } from '../lib/prisma.js';
import { MODELOS_REAIS } from '../assets/modelos-reais.js';

const primeiraLinha = (s: string) => (s.split('\n')[0] ?? '').trim().slice(0, 60);

export async function completarImagensDosModelos(companyId?: string): Promise<{ modelos: number; propostas: number }> {
  let modelos = 0;
  let propostas = 0;
  for (const modelo of MODELOS_REAIS) {
    for (const item of modelo.items) {
      if (!item.imageUrl) continue;
      const inicio = primeiraLinha(item.description);
      if (inicio.length < 8) continue;
      const m = await prisma.proposalTemplateItem.updateMany({
        where: {
          imageUrl: null,
          description: { startsWith: inicio },
          template: { ...(companyId ? { companyId } : {}), OR: [{ name: modelo.name }, { scopeTitle: modelo.scopeTitle }] },
        },
        data: { imageUrl: item.imageUrl },
      });
      const p = await prisma.proposalItem.updateMany({
        where: {
          imageUrl: null,
          description: { startsWith: inicio },
          proposal: {
            ...(companyId ? { companyId } : {}),
            scopeTitle: modelo.scopeTitle,
            status: { in: ['RASCUNHO', 'ENVIADA', 'AGUARDANDO_RETORNO', 'EM_NEGOCIACAO'] },
          },
        },
        data: { imageUrl: item.imageUrl },
      });
      modelos += m.count;
      propostas += p.count;
    }
  }
  return { modelos, propostas };
}
