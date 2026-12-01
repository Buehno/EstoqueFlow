import { useEffect, useMemo, useState } from 'react';
import { NavLink, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeftRight, ArrowUpRight, Check, PackageMinus, PackagePlus, SlidersHorizontal } from 'lucide-react';
import { api, ApiError, type Warehouse } from '../lib/api';
import { Badge, brl, Card, cx, Field, Input, qty, Select, Spinner, useToast } from '../lib/ui';
import ProductSearch, { type ProdutoBusca } from '../components/ProductSearch';

type Tipo = 'entrada' | 'saida' | 'transferencia' | 'ajuste';

const META: Record<Tipo, { title: string; desc: string; icon: typeof PackagePlus; cta: string; tone: string }> = {
  entrada: {
    title: 'Entrada de mercadoria',
    desc: 'Compra, devolução de cliente ou produção. O custo médio do depósito é recalculado automaticamente.',
    icon: PackagePlus, cta: 'Confirmar entrada', tone: 'text-ok',
  },
  saida: {
    title: 'Saída de mercadoria',
    desc: 'Consumo, perda ou devolução ao fornecedor. O sistema bloqueia saldo negativo.',
    icon: PackageMinus, cta: 'Confirmar saída', tone: 'text-danger',
  },
  transferencia: {
    title: 'Transferência entre depósitos',
    desc: 'Baixa na origem e entrada no destino na mesma transação — ou as duas acontecem, ou nenhuma.',
    icon: ArrowLeftRight, cta: 'Confirmar transferência', tone: 'text-info',
  },
  ajuste: {
    title: 'Ajuste de saldo',
    desc: 'Informe o saldo real contado. O sistema gera o movimento de acerto rastreável.',
    icon: SlidersHorizontal, cta: 'Aplicar ajuste', tone: 'text-warn',
  },
};

/** A dica que antes ficava na caixa "Como funciona", agora junto do botão. */
const AJUDA: Record<Tipo, string> = {
  entrada: 'O custo médio do depósito é recalculado a cada entrada.',
  saida: 'Saldo negativo é bloqueado. Para venda de balcão use a Saída Balcão, não a saída manual.',
  transferencia: 'A baixa na origem e a entrada no destino acontecem juntas; se faltar saldo na origem, nada é gravado.',
  ajuste: 'Para contagem completa, prefira o Inventário. Todo ajuste fica no histórico.',
};

export default function Movimentar() {
  const { tipo = 'entrada' } = useParams<{ tipo: Tipo }>();
  const t = (['entrada', 'saida', 'transferencia', 'ajuste'].includes(tipo) ? tipo : 'entrada') as Tipo;
  const meta = META[t];
  const Icon = meta.icon;

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [product, setProduct] = useState<ProdutoBusca | null>(null);
  const [busy, setBusy] = useState(false);
  const [ultimos, setUltimos] = useState<{ id: string; label: string; sub: string }[]>([]);
  const toast = useToast();

  useEffect(() => {
    api.get<Warehouse[]>('/warehouses').then((w) => setWarehouses(w.filter((x) => x.active)));
  }, []);

  // Documento e observações ficam em "Mais detalhes": quase nunca são usados no dia a dia.
  const [detalhes, setDetalhes] = useState(false);
  const [params] = useSearchParams();
  const produtoDaUrl = params.get('produto');

  useEffect(() => {
    setProduct(null);
    // Vindo de Compras ("Dar entrada"): já abre com o produto escolhido.
    if (produtoDaUrl) {
      api.get<{ items: ProdutoBusca[] }>(`/products/search?q=${encodeURIComponent(produtoDaUrl)}&take=1`)
        .then((r) => { if (r.items[0]) setProduct(r.items[0]); })
        .catch(() => {});
    }
  }, [t, produtoDaUrl]);

  const padrao = useMemo(() => warehouses.find((w) => w.isDefault) ?? warehouses[0], [warehouses]);
  // Barra × metro: o lançamento pode ser em peças inteiras, metros ou centímetros.
  const ehBarra = !!(product?.packType && product.packLength);
  const [unidadeLanc, setUnidadeLanc] = useState<'PECAS' | 'M' | 'CM'>('PECAS');
  const nomePeca = product?.packType === 'ROLO' ? 'rolo' : 'barra';

  const enviar = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!product) return toast({ kind: 'err', title: 'Selecione um produto antes de continuar.' });
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    try {
      const path = `/movements/${t}`;
      const body: Record<string, unknown> = { productId: product.id, reason: f.reason, document: f.document, notes: f.notes };
      // Em barra/rolo, metros e centímetros viram `meters`; peças seguem em `quantity`.
      const qtd = Number(f.quantity);
      const emMetros = ehBarra && unidadeLanc !== 'PECAS';
      const metros = unidadeLanc === 'CM' ? qtd / 100 : qtd;
      if (t === 'transferencia') {
        body.fromWarehouseId = f.fromWarehouseId;
        body.toWarehouseId = f.toWarehouseId;
        if (emMetros) body.meters = metros; else body.quantity = qtd;
      } else if (t === 'ajuste') {
        body.warehouseId = f.warehouseId;
        body.newQuantity = Number(f.newQuantity);
        if (ehBarra && f.newRemnant !== '') {
          body.newRemnantMeters = unidadeLanc === 'CM' ? Number(f.newRemnant) / 100 : Number(f.newRemnant);
        }
      } else {
        body.warehouseId = f.warehouseId;
        if (emMetros) body.meters = metros; else body.quantity = qtd;
        if (t === 'entrada' && f.unitCost) body.unitCost = Number(f.unitCost);
      }
      const res = await api.post<{ number?: number }>(path, body);
      toast({
        kind: 'ok',
        title: `${meta.title} registrada`,
        body: res.number ? `Movimento #${res.number} · ${product.name}` : product.name,
      });
      const subUltimo = t === 'ajuste'
        ? `${f.newQuantity} ${ehBarra ? `${nomePeca}(s)` : product.unit}`
        : emMetros ? `${f.quantity} ${unidadeLanc === 'CM' ? 'cm' : 'm'}` : `${f.quantity} ${ehBarra ? `${nomePeca}(s)` : product.unit}`;
      setUltimos((u) => [{ id: String(Math.random()), label: product.name, sub: subUltimo }, ...u].slice(0, 5));
      const atualizado = await api.get<{ items: ProdutoBusca[] }>(
        `/products/search?q=${encodeURIComponent(product.sku)}&take=1`,
      );
      if (atualizado.items[0]) setProduct(atualizado.items[0]);
      (e.target as HTMLFormElement).reset();
    } catch (err) {
      toast({ kind: 'err', title: 'Movimento recusado', body: err instanceof ApiError ? err.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  if (!warehouses.length) return <Spinner label="Carregando depósitos…" />;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[30px] font-bold">{meta.title}</h1>
          <p className="mt-1 max-w-2xl text-muted">{meta.desc}</p>
        </div>
        {t !== 'ajuste' && (
          <nav aria-label="Tipo de movimento" className="inline-flex gap-1 rounded-xl bg-[color:var(--x-seg)] p-1">
            {([['entrada', 'Entrada'], ['saida', 'Saída'], ['transferencia', 'Transferência']] as const).map(([k, rotulo]) => (
              <NavLink key={k} to={`/app/movimentacoes/${k}`}
                className={({ isActive }) => cx('flex min-h-[40px] items-center rounded-[9px] px-3.5 text-[14px] font-semibold', isActive ? 'bg-surface text-ink' : 'text-muted hover:text-ink')}>
                {rotulo}
              </NavLink>
            ))}
          </nav>
        )}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card id={`form-${t}`}>
          <div className="space-y-5">
            <div>
              <h2 className="mb-2 text-[18px] font-bold">1. Encontre o produto</h2>
              <ProductSearch onSelect={setProduct} limparAoEscolher={false} />
            </div>

            {product && (
              <div className="rounded-xl border border-ink bg-bg p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[15px] font-semibold">{product.name}</p>
                    <p className="text-[11.5px] text-faint">
                      {[product.size && `Tamanho ${product.size}`, product.medidaFormatada, `cód. interno ${product.sku}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <Badge tone="brand">{product.unit}</Badge>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {(product.stockByWarehouse ?? []).map((s) => (
                    <span key={s.warehouseId} className="chip bg-surface text-muted">
                      {s.warehouse}: <b className="tnum text-ink">{qty(s.quantity)}</b>
                      {ehBarra && (s.remnant ?? 0) > 0 && <span className="ml-1 text-faint">+ {s.remnant!.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} m ({Math.round(s.remnant! * 100)} cm)</span>}
                    </span>
                  ))}
                </div>
                {ehBarra && product.embalagem && (
                  <p className="mt-2 text-[12.5px] text-muted">
                    <b className="text-ink">{product.packType === 'ROLO' ? 'Rolo' : 'Barra'} de {product.embalagem.comprimento}</b> · {product.embalagem.descricao}
                  </p>
                )}
              </div>
            )}

            <form onSubmit={enviar} className="space-y-4 border-t border-line pt-5">
              <h2 className="text-[18px] font-bold">2. Preencha o movimento</h2>

              {t === 'transferencia' ? (
                <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
                  <Field label="Depósito de origem" required>
                    <Select name="fromWarehouseId" required defaultValue={padrao?.id}>
                      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </Select>
                  </Field>
                  <span className="hidden pb-3 text-faint sm:block" aria-hidden><ArrowUpRight size={20} className="rotate-45" /></span>
                  <Field label="Depósito de destino" required>
                    <Select name="toWarehouseId" required defaultValue={warehouses[1]?.id ?? warehouses[0]?.id}>
                      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </Select>
                  </Field>
                </div>
              ) : (
                <Field label="Depósito" required>
                  <Select name="warehouseId" required defaultValue={padrao?.id}>
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </Select>
                </Field>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                {ehBarra && t !== 'ajuste' && (
                  <div className="sm:col-span-2">
                    <span className="label">Lançar em</span>
                    <div className="mt-1 inline-flex overflow-hidden rounded-lg border border-line" role="group" aria-label="Unidade do lançamento">
                      {([['PECAS', `${nomePeca}s inteiras`], ['M', 'metros'], ['CM', 'centímetros']] as const).map(([k, label]) => (
                        <button key={k} type="button" onClick={() => setUnidadeLanc(k)} aria-pressed={unidadeLanc === k}
                          className={cx('min-h-[40px] px-3.5 text-[14px] font-semibold', unidadeLanc === k ? 'bg-ink text-surface' : 'text-muted hover:text-ink')}>
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1 text-[11.5px] text-faint">
                      Em metros ou centímetros, a sobra se acumula e fecha {nomePeca === 'rolo' ? 'um rolo' : 'uma barra'} inteira sozinha ao atingir {product?.embalagem?.comprimento}.
                    </p>
                  </div>
                )}
                {t === 'ajuste' ? (
                  <>
                    <Field label={ehBarra ? `${nomePeca === 'rolo' ? 'Rolos' : 'Barras'} inteiras contadas` : 'Saldo real contado'} required hint="O sistema calcula a diferença sozinho">
                      <Input name="newQuantity" type="number" step={ehBarra ? '1' : '0.001'} min="0" required autoComplete="off" />
                    </Field>
                    {ehBarra && (
                      <Field label={`Sobra em aberto (${unidadeLanc === 'CM' ? 'cm' : 'm'})`} hint="Pedaços cortados somados; em branco mantém a sobra atual">
                        <div className="flex items-center gap-2">
                          <Input name="newRemnant" type="number" step="0.001" min="0" autoComplete="off" placeholder={product?.embalagem?.sobra} />
                          <button type="button" onClick={() => setUnidadeLanc((u) => (u === 'CM' ? 'M' : 'CM'))} className="btn-ghost btn-sm shrink-0">{unidadeLanc === 'CM' ? 'cm' : 'm'}</button>
                        </div>
                      </Field>
                    )}
                  </>
                ) : (
                  <Field label={ehBarra ? (unidadeLanc === 'PECAS' ? `Quantidade (${nomePeca}s inteiras)` : unidadeLanc === 'M' ? 'Metragem (m)' : 'Metragem (cm)') : 'Quantidade'} required>
                    <Input name="quantity" type="number" step={ehBarra && unidadeLanc === 'PECAS' ? '1' : '0.001'} min="0.001" required autoComplete="off" />
                  </Field>
                )}
                {t === 'entrada' && (
                  <Field label="Custo unitário (R$)" hint={product ? `Custo cadastrado: ${brl(product.costPrice)}` : undefined}>
                    <Input name="unitCost" type="number" step="0.0001" min="0" defaultValue={product?.costPrice} />
                  </Field>
                )}
              </div>

              <Field label="Motivo / natureza"><Input name="reason" placeholder={t === 'saida' ? 'Consumo interno, perda, devolução…' : 'Compra, produção, acerto…'} /></Field>

              <div>
                <button type="button" onClick={() => setDetalhes((d) => !d)} aria-expanded={detalhes} className="min-h-[44px] text-[14px] underline hover:text-brand">
                  {detalhes ? 'Menos detalhes' : 'Mais detalhes (documento e observações)'}
                </button>
                {/* Fica montado mesmo fechado para o que foi digitado não se perder ao recolher. */}
                <div className={cx('mt-2 grid gap-4 sm:grid-cols-2', !detalhes && 'hidden')}>
                  <Field label="Documento" hint="NF, pedido, OS"><Input name="document" placeholder="NF 12345" /></Field>
                  <Field label="Observações"><Input name="notes" placeholder="Opcional" /></Field>
                </div>
              </div>

              <p className="text-[13px] text-muted">{AJUDA[t]}</p>
              <button type="submit" disabled={busy || !product} className="btn-primary w-full gap-2">
                {busy ? 'Registrando…' : <><Check size={17} /> {meta.cta}</>}
              </button>
            </form>
          </div>
        </Card>

        <aside className="space-y-4">
          {(
            <Card title="Registrados agora">
              {ultimos.length === 0 && <p className="text-[14px] text-muted">Nada registrado nesta sessão ainda.</p>}
              <ul className="space-y-2">
                {ultimos.map((u) => (
                  <li key={u.id} className="flex items-center gap-2.5 rounded-lg bg-raised px-3 py-2.5">
                    <Check size={15} className="shrink-0 text-ok" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-[13.5px]">{u.label}</span>
                    <span className="text-[12.5px] text-faint tnum">{u.sub}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}
