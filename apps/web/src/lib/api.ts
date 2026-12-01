const TOKEN_KEY = 'ef.token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: { campo: string; mensagem: string }[],
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  if (res.status === 401) {
    clearToken();
    if (!location.pathname.startsWith('/login')) location.href = '/login';
    throw new ApiError(401, 'Sessão expirada.');
  }

  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;

  if (!res.ok) {
    const msg = (data && typeof data === 'object' && 'error' in data ? (data as any).error : null) ?? 'Falha na requisição';
    throw new ApiError(res.status, String(msg), (data as any)?.details);
  }
  return data as T;
}

export const api = {
  get: <T>(p: string) => request<T>('GET', p),
  post: <T>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  put: <T>(p: string, b?: unknown) => request<T>('PUT', p, b ?? {}),
  patch: <T>(p: string, b?: unknown) => request<T>('PATCH', p, b ?? {}),
  del: <T>(p: string) => request<T>('DELETE', p),
  download: async (p: string, filename: string) => {
    const res = await fetch(`/api${p}`, {
      headers: { ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  },
};

// ─────────────────────────── tipos ───────────────────────────
export type Capacidade =
  | 'MOVIMENTAR_ESTOQUE' | 'VENDER_BALCAO' | 'GERENCIAR_PROPOSTAS' | 'GERENCIAR_CADASTROS' | 'GERENCIAR_INVENTARIO'
  | 'VER_RELATORIO_RESUMIDO' | 'VER_RELATORIO_COMPLETO' | 'VER_ALERTAS' | 'GERENCIAR_REGRAS_ALERTA' | 'GERENCIAR_EQUIPE' | 'EDITAR_PRODUTOS' | 'GERENCIAR_CARTOES';

export interface Me {
  user: {
    id: string; name: string; email: string; role: string; roleLabel?: string;
    /** Capacidades efetivas (papel + liga/desliga por pessoa). */
    caps?: Capacidade[];
    tutorialDone: boolean; tutorialStep: number; mustChangePassword?: boolean;
  };
  company: { id: string; name: string; slug: string; sheetSyncOn?: boolean; sheetLastSync?: string | null };
}
export interface Warehouse {
  id: string; code: string; name: string; city?: string | null; state?: string | null;
  isDefault: boolean; active: boolean;
}
export interface Product {
  id: string; sku: string; barcode: string | null; name: string; unit: string;
  /** Código anterior ao ID único (master data). */
  legacySku?: string | null;
  size?: string | null; measure?: number | null; measureUnit?: string | null;
  costPrice: number; salePrice: number; minStock: number; active: boolean;
  /** Preço à vista da tabela do fornecedor (nulo = só existe o preço de venda). */
  cashPrice?: number | null;
  installmentTerms?: string | null;
  priceTable?: string | null;
  supplierCode?: string | null;
  /** Vendido sob encomenda: entra na proposta sem exigir saldo. */
  onDemand?: boolean;
  /** Item temporário: fora da contagem de itens efetivos e do alerta de compra. */
  temporary?: boolean;
  /** A lista não traz a foto, só este indicador; a foto vem de /products/:id/imagem. */
  temImagem?: boolean;
  imageUrl?: string | null;
  description?: string | null;
  /** Barra × metro: embalagem por comprimento. */
  packType?: 'BARRA' | 'ROLO' | null;
  packLength?: number | null;
  embalagem?: { pecasInteiras: number; sobraM: number; sobra: string; pecasContadas: number; totalM: number; total: string; descricao: string; comprimento: string } | null;
  category?: { id: string; name: string } | null;
  supplier?: { id: string; name: string } | null;
  totalStock?: number;
  stockByWarehouse?: { warehouseId: string; warehouse: string; code: string; quantity: number }[];
}
export interface StockRow {
  productId: string; sku: string; barcode: string | null; name: string; unit: string;
  category: string | null; warehouseId: string; warehouse: string; warehouseCode: string;
  quantity: number; reserved: number; available: number; minStock: number;
  avgCost: number; salePrice: number; stockValue: number; belowMin: boolean;
  /** Barra × metro: peças inteiras + sobra, em m e cm. */
  embalagem?: { pecasInteiras: number; sobraM: number; sobra: string; pecasContadas: number; totalM: number; total: string; descricao: string; comprimento: string } | null;
}
export interface MovementRow {
  id: string; number: number; type: string; status: string;
  product: { id: string; sku: string; name: string; unit: string; packType?: string | null };
  quantity: number; unitCost: number;
  /** Barra × metro: metragem do lançamento (null quando foi em peças). */
  meters?: number | null;
  from: { id: string; name: string } | null;
  to: { id: string; name: string } | null;
  reason: string | null; document: string | null; notes: string | null; user: string; createdAt: string;
}
export type SituacaoCompra = 'ALERTA_COMPRA' | 'OK' | 'SEM_MINIMO';
/** Peça (tubos, conexões, registros…) ou equipamento (boilers, bombas, placas…). */
export type TipoItem = 'PECA' | 'EQUIPAMENTO';
export const ROTULO_TIPO: Record<TipoItem, string> = { PECA: 'Peças', EQUIPAMENTO: 'Equipamentos' };
export interface Categoria { id: string; name: string; color: string | null; codePrefix: string | null; kind: TipoItem; produtos: number }

/** Linha do relatório de reposição — sempre pelo total somado dos depósitos. */
export interface LinhaCompra {
  productId: string; sku: string; name: string; unit: string; size: string | null;
  categoria: string | null; fornecedor: string | null; tipo: TipoItem;
  depositos: { id: string; code: string; name: string; quantity: number }[];
  total: number; minStock: number; pontoCompra: number;
  situacao: SituacaoCompra; comprarParaRepor: number;
  /** Fração do sugerido que ainda resta (0 = zerado, 0,5 = gatilho). */
  fracaoRestante: number | null;
  urgencia: 'ZERADO' | 'CRITICO' | 'ALERTA' | null;
  custoMedio: number; valorEstoque: number; saidas90: number; coberturaDias: number | null;
}
export interface PosicaoCompra {
  depositos: { id: string; code: string; name: string }[];
  itens: LinhaCompra[];
  resumo: {
    produtos: number; alertaCompra: number; zerados: number; criticos: number; fornecedoresEnvolvidos: number;
    ok: number; semMinimo: number; valorAComprar: number; valorEstoque: number;
  };
  alerta: LinhaCompra[]; semMinimo: LinhaCompra[];
  porCategoria: { categoria: string; produtos: number; alerta: number; total: number; valor: number; comprar: number }[];
  porFornecedor: { fornecedor: string; itensParaComprar: number; valor: number; zerados: number }[];
  porTipo: { tipo: TipoItem; produtos: number; itensParaComprar: number; zerados: number; valor: number }[];
}
// ─── Listas de compra (carrinho do comprador, 16/11) ───
export type StatusLista = 'ABERTA' | 'PEDIDA' | 'COMPRADA' | 'CANCELADA';
export const ROTULO_STATUS_LISTA: Record<StatusLista, string> = { ABERTA: 'Aberta', PEDIDA: 'Pedida', COMPRADA: 'Comprada', CANCELADA: 'Cancelada' };
export interface ItemListaCompra {
  id: string; productId: string | null; sku: string | null; name: string; unit: string; supplierName: string | null;
  quantity: number; unitCost: number; total: number;
  stockAtAdd: number | null; minStockAtAdd: number | null; notes: string | null; position: number;
}
export interface ListaCompra {
  id: string; number: number; status: StatusLista; name: string;
  supplierId: string | null; supplierName: string | null; notes: string | null;
  total: number; itens: number;
  createdById: string; createdByName: string;
  orderedAt: string | null; orderedByName: string | null;
  boughtAt: string | null; boughtByName: string | null;
  canceledAt: string | null; canceledByName: string | null;
  stockedAt: string | null; stockedWarehouseId: string | null;
  createdAt: string; updatedAt: string;
  items: ItemListaCompra[];
  /** Só na resposta de mudança de status para COMPRADA. */
  entradasLancadas?: number; itensSemEntrada?: string[];
}
export interface ListagemListas {
  items: ListaCompra[];
  porStatus: Record<StatusLista, { listas: number; valor: number }>;
}
/** productId → listas pendentes em que já está. */
export type ProdutoEmListas = Record<string, { listId: string; number: number; name: string; status: StatusLista; quantity: number }[]>;

export interface SaldoQuebrado {
  productId: string; sku: string; name: string; unit: string;
  warehouseId: string; warehouse: string; warehouseCode: string;
  atual: number; arredondado: number; diferenca: number;
}
/** Radiografia de todo saldo com casa decimal, agrupado por unidade. */
export interface Fracionados {
  unidades: {
    unidade: string; normalizada: string; medida: boolean;
    saldosQuebrados: number; produtos: number; exemplos: string[];
  }[];
  aArredondar: number;
  preservados: number;
  unidadesTratadasComoMedida: string[];
}
export interface GrupoDuplicado {
  chave: string;
  produtos: {
    id: string; sku: string; name: string; unit: string; size: string | null; active: boolean;
    criadoEm: string; total: number;
    depositos: { code: string; name: string; quantity: number }[];
    movimentos: number; vendas: number; propostas: number;
  }[];
}

export interface Dashboard {
  valorTotalEstoque: number; unidadesTotais: number;
  /** Itens EFETIVOS (temporários vêm em `temporarios`). */
  produtosAtivos: number;
  temporarios?: { produtos: number; unidades: number; valor: number };
  depositos: { id: string; code: string; name: string; skus: number; unidades: number; valor: number; semSaldo: number; temporarios?: number; unidadesTemporarias?: number }[];
  alertas: {
    alertaCompra: number; semMinimo: number; abaixoMinimo: number;
    lista: {
      productId: string; sku: string; name: string; unit: string;
      total: number; minStock: number; pontoCompra: number;
      situacao: 'ALERTA_COMPRA'; falta: number;
      depositos: { code: string; name: string; quantity: number }[];
    }[];
  };
  vendas: { hoje: { qtd: number; total: number }; ultimos30: { qtd: number; receita: number; custo: number; margem: number } };
  movimentos7dias: { tipo: string; qtd: number }[];
  ultimasMovimentacoes: { id: string; number: number; tipo: string; produto: string; sku: string; quantidade: number; origem: string | null; destino: string | null; usuario: string; data: string }[];
}
export interface TutorialStep {
  id: number; key: string; title: string; body: string; route: string; anchor: string | null; action: string;
}
