import { useEffect, useState } from 'react';
import { AlertTriangle, Copy, Download, FileSpreadsheet, FileText, PackageX, Plus, Ruler, Search, ShoppingBasket, TrendingUp, Truck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  api, ApiError, ROTULO_TIPO,
  type Fracionados, type GrupoDuplicado, type LinhaCompra, type PosicaoCompra, type ProdutoEmListas, type SaldoQuebrado, type StockRow, type TipoItem,
} from '../lib/api';
import { carrinho, useCarrinho } from '../lib/carrinho';
import CarrinhoCompra from '../components/CarrinhoCompra';
import { Badge, brl, Card, cx, Empty, int, qty, Spinner, Stat, Table, useToast } from '../lib/ui';
import { useAuth } from '../App';

type Aba = 'compras' | 'posicao' | 'abc' | 'giro' | 'base';

const ABAS: { k: Aba; label: string; hint: string }[] = [
  { k: 'compras', label: 'Alerta de compra', hint: 'Pelo total dos dois depósitos' },
  { k: 'posicao', label: 'Posição de estoque', hint: 'Saldo e valor por depósito' },
  { k: 'abc', label: 'Curva ABC', hint: 'Onde está a concentração de valor' },
  { k: 'giro', label: 'Giro e cobertura', hint: 'O que gira e o que está parado' },
  { k: 'base', label: 'Limpeza da base', hint: 'Duplicados e saldos quebrados' },
];

const TOM_SITUACAO: Record<string, 'danger' | 'warn' | 'ok' | 'neutral'> = {
  ALERTA_COMPRA: 'danger', OK: 'ok', SEM_MINIMO: 'neutral',
};
const ROTULO_SITUACAO: Record<string, string> = {
  ALERTA_COMPRA: 'comprar', OK: 'ok', SEM_MINIMO: 'sem sugerido',
};

/**
 * `modo="compras"` é a tela Compras (menu do dia a dia): só a lista de compra,
 * com o carrinho. `modo="relatorios"` são os demais relatórios — a lista de
 * compra saiu de lá em 01/12/2026, como no protótipo.
 */
export default function Relatorios({ modo = 'relatorios' }: { modo?: 'relatorios' | 'compras' }) {
  const emCompras = modo === 'compras';
  const [aba, setAba] = useState<Aba>(emCompras ? 'compras' : 'posicao');
  const [stock, setStock] = useState<StockRow[]>([]);
  const [abc, setAbc] = useState<any[]>([]);
  const [giro, setGiro] = useState<any[]>([]);
  const [compras, setCompras] = useState<PosicaoCompra | null>(null);
  const [quebrados, setQuebrados] = useState<SaldoQuebrado[]>([]);
  const [fracionados, setFracionados] = useState<Fracionados | null>(null);
  const [duplicados, setDuplicados] = useState<GrupoDuplicado[]>([]);
  const [emListas, setEmListas] = useState<ProdutoEmListas>({});
  const itensCarrinho = useCarrinho();
  const [filtroCompra, setFiltroCompra] = useState<'alerta' | 'semMinimo' | 'todos'>('alerta');
  const [fornecedorSel, setFornecedorSel] = useState<string>('');
  /** Busca na lista de compra: todas as palavras digitadas, em qualquer ordem, sem ligar para acento. */
  const [buscaCompra, setBuscaCompra] = useState('');
  /** Peças × equipamentos (16/11): vale para a lista, o "Adicionar todos" e as extrações. */
  const [tipoSel, setTipoSel] = useState<'' | TipoItem>('');
  const [menuExportar, setMenuExportar] = useState(false);
  const [loading, setLoading] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const toast = useToast();
  const { pode } = useAuth();
  const podeCorrigir = pode('GERENCIAR_REGRAS_ALERTA');
  const podeMovimentar = pode('MOVIMENTAR_ESTOQUE');

  const carregar = async () => {
    // Em Compras só a lista de compra é carregada: quem tem "Ver alertas" e não
    // tem "Relatório completo" não pode (nem precisa) abrir os outros relatórios.
    const ou = <T,>(p: Promise<T>, vazio: T) => (emCompras ? Promise.resolve(vazio) : p.catch(() => vazio));
    const [s, a, g, c, q, d, f, el] = await Promise.all([
      ou(api.get<StockRow[]>('/stock?take=1000'), [] as StockRow[]),
      ou(api.get<any[]>('/reports/abc?dias=90'), [] as any[]),
      ou(api.get<any[]>('/reports/giro?dias=90'), [] as any[]),
      api.get<PosicaoCompra>('/reports/compras'),
      ou(api.get<{ itens: SaldoQuebrado[] }>('/reports/saldos-quebrados'), { itens: [] as SaldoQuebrado[] }),
      ou(api.get<{ grupos: GrupoDuplicado[] }>('/reports/duplicados'), { grupos: [] as GrupoDuplicado[] }),
      ou(api.get<Fracionados | null>('/reports/fracionados'), null),
      api.get<ProdutoEmListas>('/purchase-lists/em-aberto-por-produto').catch(() => ({} as ProdutoEmListas)),
    ]);
    setStock(s); setAbc(a); setGiro(g); setCompras(c); setQuebrados(q.itens); setDuplicados(d.grupos); setFracionados(f); setEmListas(el);
    setLoading(false);
  };

  useEffect(() => { void carregar(); }, []);

  if (loading || !compras) return <Spinner label="Calculando relatórios…" />;

  const valorPorDeposito = Object.values(
    stock.reduce<Record<string, { name: string; valor: number }>>((acc, s) => {
      acc[s.warehouseId] ??= { name: s.warehouseCode, valor: 0 };
      acc[s.warehouseId].valor += s.stockValue;
      return acc;
    }, {}),
  );

  const base: LinhaCompra[] =
    filtroCompra === 'alerta' ? compras.alerta
      : filtroCompra === 'semMinimo' ? compras.semMinimo
      : compras.itens;
  const porTipoBase = { PECA: base.filter((i) => i.tipo === 'PECA').length, EQUIPAMENTO: base.filter((i) => i.tipo === 'EQUIPAMENTO').length };
  const listaCompraSemBusca = base
    .filter((i) => !fornecedorSel || (i.fornecedor ?? '(sem fornecedor cadastrado)') === fornecedorSel)
    .filter((i) => !tipoSel || i.tipo === tipoSel);
  const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const palavras = semAcento(buscaCompra).split(/\s+/).filter(Boolean);
  const semBusca = listaCompraSemBusca.length;
  const listaCompra = palavras.length
    ? listaCompraSemBusca.filter((i) => {
        const alvo = semAcento(`${i.name} ${i.sku} ${i.fornecedor ?? ''} ${(i as { categoria?: string | null }).categoria ?? ''}`);
        return palavras.every((w) => alvo.includes(w));
      })
    : listaCompraSemBusca;
  const valorLista = listaCompra.reduce((a, i) => a + i.comprarParaRepor * i.custoMedio, 0);

  /** Carrinho de compra: cada linha do relatório vira um item com a quantidade que falta para o sugerido. */
  const paraCarrinho = (r: LinhaCompra) => ({
    productId: r.productId, sku: r.sku, name: r.name, unit: r.unit, fornecedor: r.fornecedor,
    custo: r.custoMedio, saldo: r.total, sugerido: r.minStock,
    quantidade: r.comprarParaRepor > 0 ? r.comprarParaRepor : 1,
  });
  const noCarrinho = new Set(itensCarrinho.map((i) => i.productId));
  const adicionarTodos = () => {
    const novos = listaCompra.filter((r) => r.comprarParaRepor > 0 && !noCarrinho.has(r.productId));
    carrinho.adicionarVarios(novos.map(paraCarrinho));
    toast({ kind: 'ok', title: `${novos.length} item(ns) no carrinho`, body: [tipoSel && `só ${ROTULO_TIPO[tipoSel].toLowerCase()}`, fornecedorSel && `só ${fornecedorSel}`].filter(Boolean).join(' · ') || undefined });
  };

  /** Extrai o relatório de compras: Excel completo, PDF ou CSV — da lista inteira ou só do fornecedor filtrado. */
  const extrairCompras = (formato: 'xlsx' | 'pdf' | 'csv', soFornecedor = false) => {
    const hoje = new Date().toISOString().slice(0, 10);
    const forn = soFornecedor && fornecedorSel ? `&fornecedor=${encodeURIComponent(fornecedorSel)}` : '';
    const tipo = tipoSel ? `&tipo=${tipoSel}` : '';
    const sufixoTipo = tipoSel ? `-${ROTULO_TIPO[tipoSel].toLowerCase()}` : '';
    const nome = soFornecedor && fornecedorSel ? `pedido-de-compra${sufixoTipo}-${hoje}.${formato}` : `relatorio-de-compras${sufixoTipo}-${hoje}.${formato}`;
    setMenuExportar(false);
    return api.download(`/reports/compras/extrair?formato=${formato}${forn}${tipo}`, nome);
  };

  const exportar = () => {
    if (aba === 'compras') return setMenuExportar((m) => !m);
    const map: Record<Aba, string> = { compras: 'estoque', posicao: 'estoque', abc: 'abc', giro: 'estoque', base: 'estoque' };
    api.download(`/reports/export/${map[aba]}`, `${aba}.csv`);
  };

  // ── dados dos gráficos da aba de compras ──
  const urgentes = compras.alerta.slice(0, 12).map((i) => ({
    nome: i.name.length > 34 ? `${i.name.slice(0, 33)}…` : i.name,
    completo: i.name,
    restante: Math.round((i.fracaoRestante ?? 0) * 100),
    comprar: i.comprarParaRepor,
    unit: i.unit,
    urgencia: i.urgencia,
  }));
  const porFornecedorGraf = compras.porFornecedor.slice(0, 10).map((f) => ({ nome: f.fornecedor.length > 22 ? `${f.fornecedor.slice(0, 21)}…` : f.fornecedor, completo: f.fornecedor, valor: Number(f.valor.toFixed(2)), itens: f.itensParaComprar, zerados: f.zerados }));
  const porCategoriaGraf = compras.porCategoria.filter((c) => c.alerta > 0).slice(0, 10).map((c) => ({ nome: c.categoria.length > 22 ? `${c.categoria.slice(0, 21)}…` : c.categoria, completo: c.categoria, alerta: c.alerta, produtos: c.produtos }));
  const situacaoGraf = [
    { nome: 'Em alerta de compra', valor: compras.resumo.alertaCompra, cor: 'rgb(var(--c-danger))' },
    { nome: 'OK', valor: compras.resumo.ok, cor: 'rgb(var(--c-ok))' },
    { nome: 'Sem sugerido', valor: compras.resumo.semMinimo, cor: 'rgb(var(--c-faint))' },
  ];
  const estiloTooltip = { background: 'rgb(var(--c-raised))', border: '1px solid rgb(var(--c-line))', borderRadius: 12, fontSize: 13, color: 'rgb(var(--c-ink))' };
  const corUrgencia = (u: string | null) => (u === 'ZERADO' ? 'var(--x-zerado)' : u === 'CRITICO' ? 'var(--x-barra-critico)' : 'var(--x-barra-alerta)');

  const arredondar = async () => {
    if (!quebrados.length) return;
    setOcupado(true);
    try {
      const r = await api.post<{ aplicados: number }>('/reports/saldos-quebrados/arredondar', { confirmar: true });
      toast({ kind: 'ok', title: `${r.aplicados} saldo(s) arredondado(s)`, body: 'Cada correção virou um ajuste rastreável no histórico.' });
      await carregar();
    } catch (e) {
      toast({ kind: 'err', title: 'Não foi possível arredondar', body: e instanceof ApiError ? e.message : undefined });
    } finally { setOcupado(false); }
  };

  const desativar = async (id: string, nome: string) => {
    setOcupado(true);
    try {
      const r = await api.post<{ saldosZerados: unknown[] }>(`/reports/duplicados/${id}/desativar`, {});
      toast({
        kind: 'ok',
        title: `"${nome}" desativado`,
        body: r.saldosZerados.length ? 'O saldo que existia foi zerado por ajuste, com o motivo registrado.' : undefined,
      });
      await carregar();
    } catch (e) {
      toast({ kind: 'err', title: 'Não foi possível desativar', body: e instanceof ApiError ? e.message : undefined });
    } finally { setOcupado(false); }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[30px] font-bold">{emCompras ? 'Compras' : 'Relatórios'}</h1>
          <p className="mt-1 text-muted">{emCompras ? 'Tudo que chegou a 50% do estoque sugerido ou menos, pelo total dos depósitos.' : 'Últimos 90 dias de movimentação como base de cálculo.'}</p>
        </div>
        <div className="relative">
          <button onClick={exportar} className="btn-primary btn-sm gap-2" aria-haspopup={aba === 'compras' ? 'menu' : undefined} aria-expanded={aba === 'compras' ? menuExportar : undefined}>
            {aba === 'compras' ? <><Download size={15} /> Extrair relatório</> : <><Download size={15} /> Exportar CSV</>}
          </button>
          {aba === 'compras' && menuExportar && (
            <div role="menu" className="absolute right-0 z-30 mt-2 w-[300px] rounded-xl border border-line bg-raised p-1.5 shadow-pop">
              <p className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">{tipoSel ? `Lista de compra · só ${ROTULO_TIPO[tipoSel].toLowerCase()}` : 'Lista de compra completa'}</p>
              <button role="menuitem" onClick={() => void extrairCompras('xlsx')} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13.5px] hover:bg-line/50"><FileSpreadsheet size={15} /> Excel completo <span className="ml-auto text-[11px] text-faint">6 abas</span></button>
              <button role="menuitem" onClick={() => void extrairCompras('pdf')} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13.5px] hover:bg-line/50"><FileText size={15} /> PDF para imprimir / WhatsApp</button>
              <button role="menuitem" onClick={() => void extrairCompras('csv')} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13.5px] hover:bg-line/50"><Download size={15} /> CSV</button>
              {fornecedorSel && (
                <>
                  <p className="mt-1 border-t border-line px-3 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Só {fornecedorSel}</p>
                  <button role="menuitem" onClick={() => void extrairCompras('pdf', true)} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13.5px] hover:bg-line/50"><Truck size={15} /> Pedido em PDF</button>
                  <button role="menuitem" onClick={() => void extrairCompras('xlsx', true)} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13.5px] hover:bg-line/50"><FileSpreadsheet size={15} /> Pedido em Excel</button>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      {emCompras && (
        <div role="tablist" aria-label="Compras" className="inline-flex flex-wrap gap-1 rounded-xl bg-[color:var(--x-seg)] p-1">
          <span role="tab" aria-selected="true" className="flex min-h-[40px] items-center rounded-[9px] bg-surface px-3.5 text-[14px] font-semibold">Lista de compra</span>
          <Link role="tab" aria-selected="false" to="/app/compras/listas" className="flex min-h-[40px] items-center rounded-[9px] px-3.5 text-[14px] font-semibold text-muted hover:text-ink">Listas salvas e pedidos</Link>
        </div>
      )}
      {!emCompras && (
      <div id="reports-tabs" className="flex flex-wrap items-center gap-2">
        {ABAS.filter((a) => a.k !== 'compras').map((a) => (
          <button
            key={a.k}
            onClick={() => setAba(a.k)}
            aria-pressed={aba === a.k}
            className={cx(
              'rounded-xl border px-4 py-2.5 text-left transition-colors duration-150',
              aba === a.k ? 'border-ink bg-ink text-surface' : 'border-transparent bg-surface hover:border-faint',
            )}
          >
            <span className="block text-[14px] font-semibold">{a.label}</span>
            <span className={cx('block text-[12px]', aba === a.k ? 'text-surface/80' : 'text-muted')}>{a.hint}</span>
          </button>
        ))}
        <Link to="/app/compras" className="ml-auto text-[14px] underline hover:text-brand">A lista de compra agora fica em Compras</Link>
      </div>
      )}

      {aba === 'compras' && (
        <>
          {compras.resumo.zerados > 0 && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3">
              <PackageX size={18} className="shrink-0 text-danger" />
              <p className="text-[14px]"><b className="text-danger">{compras.resumo.zerados} produto(s) com saldo ZERO</b> entre os que pedem compra — comprar primeiro: {compras.alerta.filter((i) => i.urgencia === 'ZERADO').slice(0, 4).map((i) => i.name).join(', ')}{compras.resumo.zerados > 4 ? '…' : ''}</p>
            </div>
          )}
          {compras.resumo.alertaCompra === 0 && (
            <div className="rounded-xl border border-ok/40 bg-ok/10 px-4 py-3 text-[14px]">Nenhum produto atingiu 50% do estoque sugerido — nada a comprar agora.</div>
          )}

          <div className="card grid gap-5 px-5 py-4 sm:grid-cols-2 xl:grid-cols-5">
            {([
              ['Itens para comprar', int(compras.resumo.alertaCompra), ''],
              ['Zerados', int(compras.resumo.zerados), compras.resumo.zerados ? 'text-danger' : ''],
              ['Valor estimado', brl(compras.resumo.valorAComprar), ''],
              ['Fornecedores', int(compras.resumo.fornecedoresEnvolvidos), ''],
              ['Sem estoque sugerido', int(compras.resumo.semMinimo), ''],
            ] as const).map(([rotulo, valor, cor]) => (
              <div key={rotulo}>
                <p className="text-[13px] text-muted">{rotulo}</p>
                <p className={cx('font-display text-[24px] font-bold tnum', cor)}>{valor}</p>
              </div>
            ))}
          </div>

          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <Card
            title="Lista de compra"
            subtitle={`Regra: estoque sugerido é a quantidade que deve haver; quando o total dos depósitos chega a 50% dele, o item entra aqui com o que falta para voltar ao sugerido.${tipoSel ? ` · Só ${ROTULO_TIPO[tipoSel].toLowerCase()}` : ''}${fornecedorSel ? ` · Filtrando: ${fornecedorSel}` : ''}`}
            action={
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  ['alerta', `Comprar (${compras.resumo.alertaCompra})`],
                  ['semMinimo', `Sem sugerido (${compras.resumo.semMinimo})`],
                  ['todos', `Todos (${compras.resumo.produtos})`],
                ] as const).map(([k, label]) => (
                  <button key={k} onClick={() => setFiltroCompra(k)} aria-pressed={filtroCompra === k} className={cx('chip', filtroCompra === k ? 'bg-brand/15 text-brand' : 'bg-line/60 text-muted')}>{label}</button>
                ))}
                <span className="mx-1 h-5 w-px bg-line" aria-hidden />
                {(['PECA', 'EQUIPAMENTO'] as TipoItem[]).map((t) => (
                  <button key={t} onClick={() => setTipoSel((a) => (a === t ? '' : t))} aria-pressed={tipoSel === t} className={cx('chip', tipoSel === t ? 'bg-brand/15 text-brand' : 'bg-line/60 text-muted')}>{ROTULO_TIPO[t]} ({porTipoBase[t]})</button>
                ))}
                <select value={fornecedorSel} onChange={(e) => setFornecedorSel(e.target.value)} className="field field-sm ml-1 w-[200px]" aria-label="Filtrar por fornecedor">
                  <option value="">Todos os fornecedores</option>
                  {compras.porFornecedor.map((f) => <option key={f.fornecedor} value={f.fornecedor}>{f.fornecedor} ({f.itensParaComprar})</option>)}
                </select>
                {listaCompra.some((r) => r.comprarParaRepor > 0 && !noCarrinho.has(r.productId)) && (
                  <button onClick={adicionarTodos} className="btn-primary btn-sm ml-1 gap-1.5"><ShoppingBasket size={14} /> Adicionar todos ({listaCompra.filter((r) => r.comprarParaRepor > 0 && !noCarrinho.has(r.productId)).length})</button>
                )}
              </div>
            }
          >
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <div className="relative min-w-[260px] flex-1">
                <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
                <input
                  type="search" value={buscaCompra} onChange={(e) => setBuscaCompra(e.target.value)}
                  placeholder="Buscar produto na lista: nome, código ou fornecedor"
                  aria-label="Buscar produto na lista de compra" className="field pl-10"
                />
              </div>
              {palavras.length > 0 && (
                <p className="text-[14px] text-muted" aria-live="polite">
                  {listaCompra.length} de {semBusca} item(ns)
                  <button type="button" onClick={() => setBuscaCompra('')} className="ml-2 min-h-[32px] underline hover:text-brand">Limpar busca</button>
                </p>
              )}
            </div>
            <Table
              rows={listaCompra}
              keyOf={(r) => r.productId}
              empty={<Empty icon={<TrendingUp size={24} />} title={palavras.length ? 'Nenhum produto com essas palavras' : 'Nada nesta lista'} body={palavras.length ? 'A busca olha só a situação escolhida acima (Comprar, Sem sugerido ou Todos). Troque para Todos para procurar no catálogo inteiro.' : 'Troque o filtro acima para ver as outras situações.'} />}
              columns={[
                { key: 'add', header: 'Carrinho', render: (r) => (
                  <div className="flex flex-col items-start gap-1">
                    {noCarrinho.has(r.productId)
                      ? <span className="text-[12px] text-ok">no carrinho</span>
                      : <button onClick={() => { carrinho.adicionar(paraCarrinho(r)); }} className="btn-ghost btn-sm gap-1" aria-label={`Adicionar ${r.name} ao carrinho`}><Plus size={14} /> Adicionar</button>}
                    {emListas[r.productId]?.length ? (
                      <Link to={`/app/compras/${emListas[r.productId][0].listId}`} className="text-[11.5px] text-muted underline-offset-2 hover:underline" title={emListas[r.productId].map((x) => `${x.name} (${x.status.toLowerCase()})`).join(' · ')}>
                        já na lista #{String(emListas[r.productId][0].number).padStart(4, '0')}{emListas[r.productId].length > 1 ? ` +${emListas[r.productId].length - 1}` : ''}
                      </Link>
                    ) : null}
                  </div>
                ) },
                { key: 's', header: 'Situação', render: (r) => r.situacao === 'ALERTA_COMPRA'
                  ? <Badge tone={r.urgencia === 'ZERADO' ? 'danger' : r.urgencia === 'CRITICO' ? 'warn' : 'danger'}>{r.urgencia === 'ZERADO' ? 'ZERADO' : r.urgencia === 'CRITICO' ? 'crítico' : 'comprar'}</Badge>
                  : <Badge tone={TOM_SITUACAO[r.situacao]}>{ROTULO_SITUACAO[r.situacao]}</Badge> },
                { key: 'p', header: 'Produto', render: (r) => (
                  <div>
                    <p className="font-medium">{r.name}</p>
                    <p className="font-mono text-[11.5px] text-faint">{r.sku}{r.categoria ? ` · ${r.categoria}` : ''}{r.fornecedor ? ` · ${r.fornecedor}` : ''}{r.tipo === 'EQUIPAMENTO' ? ' · equipamento' : ''}</p>
                  </div>
                ) },
                ...compras.depositos.map((d) => ({
                  key: `d-${d.id}`,
                  header: d.code,
                  align: 'right' as const,
                  render: (r: LinhaCompra) => qty(r.depositos.find((x) => x.id === d.id)?.quantity ?? 0),
                })),
                { key: 't', header: 'TOTAL', align: 'right', render: (r) => <b className="tnum">{qty(r.total)} <span className="text-[11px] font-normal text-faint">{r.unit}</span></b> },
                { key: 'm', header: 'Sugerido', align: 'right', render: (r) => qty(r.minStock) },
                { key: 'f', header: '% restante', align: 'right', render: (r) => r.fracaoRestante == null ? '—' : (
                  <div className="flex items-center justify-end gap-2">
                    <span className="h-1.5 w-14 overflow-hidden rounded-full bg-line"><span className="block h-full" style={{ width: `${Math.round(r.fracaoRestante * 100)}%`, background: r.situacao === 'ALERTA_COMPRA' ? corUrgencia(r.urgencia) : 'rgb(var(--c-ok))' }} /></span>
                    <span className="tnum text-[12.5px]">{Math.round(r.fracaoRestante * 100)}%</span>
                  </div>
                ) },
                { key: 'c', header: 'Comprar', align: 'right', render: (r) => r.comprarParaRepor ? <b className="text-danger">{qty(r.comprarParaRepor)}</b> : '—' },
                { key: 'v', header: 'Valor est.', align: 'right', render: (r) => r.comprarParaRepor ? brl(r.comprarParaRepor * r.custoMedio) : '—' },
                { key: 'x', header: 'Saídas 90d', align: 'right', render: (r) => qty(r.saidas90) },
                ...(podeMovimentar ? [{ key: 'ent', header: '', align: 'right' as const, render: (r: LinhaCompra) => r.comprarParaRepor ? <Link to={`/app/movimentacoes/entrada?produto=${encodeURIComponent(r.sku)}`} className="text-[14px] underline hover:text-brand">Dar entrada</Link> : null }] : []),
                { key: 'cb', header: 'Cobertura', align: 'right', render: (r) => r.coberturaDias == null ? '—' : `${int(r.coberturaDias)} d` },
              ]}
            />
            {listaCompra.some((i) => i.comprarParaRepor > 0) && (
              <p className="mt-3 text-right text-[13.5px]">
                <span className="text-muted">{listaCompra.filter((i) => i.comprarParaRepor > 0).length} item(ns) · valor estimado </span><b className="tnum">{brl(valorLista)}</b>
              </p>
            )}
            <p className="mt-3 text-[12.5px] text-faint">
              <b>Adicionar</b> leva o item para o carrinho ao lado com a quantidade que falta; o carrinho vira uma lista de compra salva, com status até a compra ser fechada (marcar como comprada não mexe no estoque). <b>Extrair relatório</b> (no topo) baixa a lista em Excel, PDF ou CSV, respeitando o filtro Peças/Equipamentos. O que é peça ou equipamento vem da categoria — ajuste em Produtos → Categorias.
            </p>
          </Card>
          <Card
            title={`Carrinho de compra${itensCarrinho.length ? ` (${itensCarrinho.length})` : ''}`}
            subtitle="Junte os itens, acerte as quantidades e salve como lista."
            action={<Link to="/app/compras/listas" className="btn-ghost btn-sm">Ver listas</Link>}
            className="xl:sticky xl:top-2"
          >
            <CarrinhoCompra />
          </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-3">
            <Card title="Mais urgentes" subtitle="Quanto do estoque sugerido ainda resta — menor é mais urgente" >
              {urgentes.length === 0 ? <Empty icon={<TrendingUp size={24} />} title="Nada em alerta" /> : (
                <div style={{ height: Math.max(180, urgentes.length * 30) }} className="w-full">
                  <ResponsiveContainer>
                    <BarChart data={urgentes} layout="vertical" margin={{ left: 4, right: 36, top: 4, bottom: 4 }}>
                      <CartesianGrid stroke="rgb(var(--c-line))" horizontal={false} />
                      <XAxis type="number" domain={[0, 50]} tick={{ fontSize: 11, fill: 'rgb(var(--c-faint))' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}%`} />
                      <YAxis type="category" dataKey="nome" width={150} tick={{ fontSize: 11, fill: 'rgb(var(--c-muted))' }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={estiloTooltip} formatter={(v, _n, p) => [`${v}% do sugerido · comprar ${qty(p.payload.comprar)} ${p.payload.unit}`, p.payload.completo]} />
                      <Bar dataKey="restante" radius={[0, 4, 4, 0]} barSize={14} minPointSize={3}>
                        {urgentes.map((u) => <Cell key={u.completo} fill={corUrgencia(u.urgencia)} />)}
                        <LabelList dataKey="restante" position="right" formatter={(v: number) => `${v}%`} style={{ fontSize: 11, fill: 'rgb(var(--c-muted))' }} />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <p className="mt-2 flex flex-wrap gap-3 text-[11.5px] text-faint">
                <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--x-zerado)' }} />zerado</span>
                <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--x-barra-critico)' }} />crítico (≤ 25%)</span>
                <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--x-barra-alerta)' }} />alerta (≤ 50%)</span>
              </p>
            </Card>

            <Card title="Valor a comprar por fornecedor" subtitle="Clique numa barra para filtrar a lista e extrair o pedido daquele fornecedor">
              {porFornecedorGraf.length === 0 ? <Empty icon={<Truck size={24} />} title="Nada em alerta" /> : (
                <div style={{ height: Math.max(180, porFornecedorGraf.length * 34) }} className="w-full">
                  <ResponsiveContainer>
                    <BarChart data={porFornecedorGraf} layout="vertical" margin={{ left: 4, right: 70, top: 4, bottom: 4 }} onClick={(e) => { const n = (e as { activePayload?: { payload: { completo: string } }[] })?.activePayload?.[0]?.payload.completo; if (n) setFornecedorSel((f) => (f === n ? '' : n)); }}>
                      <CartesianGrid stroke="rgb(var(--c-line))" horizontal={false} />
                      <XAxis type="number" tick={{ fontSize: 11, fill: 'rgb(var(--c-faint))' }} axisLine={false} tickLine={false} tickFormatter={(v) => brl(Number(v)).replace('R$', '').trim()} />
                      <YAxis type="category" dataKey="nome" width={130} tick={{ fontSize: 11, fill: 'rgb(var(--c-muted))' }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={estiloTooltip} formatter={(v, _n, p) => [`${brl(Number(v))} · ${p.payload.itens} item(ns)${p.payload.zerados ? ` · ${p.payload.zerados} zerado(s)` : ''}`, p.payload.completo]} />
                      <Bar dataKey="valor" radius={[0, 4, 4, 0]} barSize={14} minPointSize={3} cursor="pointer">
                        {porFornecedorGraf.map((f) => <Cell key={f.completo} fill={fornecedorSel && fornecedorSel !== f.completo ? 'var(--x-grade)' : 'var(--x-serie)'} />)}
                        <LabelList dataKey="valor" position="right" formatter={(v: number) => brl(v)} style={{ fontSize: 11, fill: 'rgb(var(--c-muted))' }} />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            <Card title="Situação do catálogo" subtitle="Quantos produtos estão em cada faixa da régua">
              <div className="flex items-center gap-4">
                <div className="h-[180px] w-[180px] shrink-0">
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={situacaoGraf} dataKey="valor" nameKey="nome" innerRadius={52} outerRadius={82} paddingAngle={2} stroke="rgb(var(--c-surface))" strokeWidth={2}>
                        {situacaoGraf.map((x) => <Cell key={x.nome} fill={x.cor} />)}
                      </Pie>
                      <Tooltip contentStyle={estiloTooltip} formatter={(v, n) => [`${int(Number(v))} produto(s)`, String(n)]} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <ul className="space-y-2 text-[13px]">
                  {situacaoGraf.map((x) => (
                    <li key={x.nome} className="flex items-center gap-2">
                      <span className="inline-block h-3 w-3 rounded-sm" style={{ background: x.cor }} />
                      <span className="text-muted">{x.nome}</span>
                      <b className="tnum">{int(x.valor)}</b>
                      <span className="text-[11.5px] text-faint">({compras.resumo.produtos ? Math.round((x.valor / compras.resumo.produtos) * 100) : 0}%)</span>
                    </li>
                  ))}
                </ul>
              </div>
              {porCategoriaGraf.length > 0 && (
                <div className="mt-4 border-t border-line pt-3">
                  <p className="mb-1 text-[12px] font-semibold text-muted">Itens em alerta por categoria</p>
                  <ul className="space-y-1.5">
                    {porCategoriaGraf.map((c) => (
                      <li key={c.completo} className="flex items-center gap-2 text-[12.5px]">
                        <span className="w-[120px] truncate text-muted" title={c.completo}>{c.nome}</span>
                        <span className="h-2 rounded-sm" style={{ width: `${Math.max(4, (c.alerta / Math.max(1, porCategoriaGraf[0].alerta)) * 100)}%`, maxWidth: 140, background: 'rgb(var(--c-danger))' }} />
                        <b className="tnum">{c.alerta}</b><span className="text-[11px] text-faint">de {c.produtos}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          </div>
        </>
      )}

      {aba === 'posicao' && (
        <>
          <Card title="Valor em estoque por depósito">
            <div className="h-[220px] w-full">
              <ResponsiveContainer>
                <BarChart data={valorPorDeposito}>
                  <CartesianGrid stroke="rgb(var(--c-line))" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: 'rgb(var(--c-faint))' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: 'rgb(var(--c-faint))' }} axisLine={false} tickLine={false} width={70}
                         tickFormatter={(v) => brl(Number(v)).replace('R$', '').trim()} />
                  <Tooltip formatter={(v) => brl(Number(v))}
                           contentStyle={{ background: 'rgb(var(--c-raised))', border: '1px solid rgb(var(--c-line))', borderRadius: 12, fontSize: 13, color: 'rgb(var(--c-ink))' }} />
                  <Bar dataKey="valor" radius={[4, 4, 0, 0]} maxBarSize={90} fill="var(--x-serie)" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card title="Posição detalhada">
            <Table
              rows={stock}
              keyOf={(r) => r.productId + r.warehouseId}
              columns={[
                { key: 'p', header: 'Produto', render: (r) => <div><p className="font-medium">{r.name}</p><p className="font-mono text-[11.5px] text-faint">{r.sku}</p></div> },
                { key: 'w', header: 'Depósito', render: (r) => <Badge>{r.warehouseCode}</Badge> },
                { key: 'q', header: 'Saldo', align: 'right', render: (r) => qty(r.quantity) },
                { key: 'c', header: 'Custo médio', align: 'right', render: (r) => brl(r.avgCost) },
                { key: 'v', header: 'Valor', align: 'right', render: (r) => <b>{brl(r.stockValue)}</b> },
              ]}
            />
          </Card>
        </>
      )}

      {aba === 'abc' && (
        <Card title="Curva ABC por valor de saída" subtitle="Classe A concentra 80% do valor movimentado">
          <div className="mb-5 h-[220px] w-full">
            <ResponsiveContainer>
              <BarChart data={abc.slice(0, 15)}>
                <CartesianGrid stroke="rgb(var(--c-line))" vertical={false} />
                <XAxis dataKey="sku" tick={{ fontSize: 10, fill: 'rgb(var(--c-faint))' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: 'rgb(var(--c-faint))' }} axisLine={false} tickLine={false} width={70}
                       tickFormatter={(v) => brl(Number(v)).replace('R$', '').trim()} />
                <Tooltip formatter={(v) => brl(Number(v))}
                         contentStyle={{ background: 'rgb(var(--c-raised))', border: '1px solid rgb(var(--c-line))', borderRadius: 12, fontSize: 13, color: 'rgb(var(--c-ink))' }} />
                <Bar dataKey="valor" radius={[8, 8, 0, 0]}>
                  {abc.slice(0, 15).map((e, i) => (
                    <Cell key={i} fill={e.classe === 'A' ? 'var(--x-serie)' : e.classe === 'B' ? 'var(--x-serie-2)' : 'var(--x-serie-3)'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <Table
            rows={abc}
            keyOf={(r) => r.productId}
            empty={<Empty title="Sem saídas no período" body="A curva ABC usa as saídas e vendas dos últimos 90 dias." />}
            columns={[
              { key: 'c', header: 'Classe', render: (r) => <Badge tone={r.classe === 'A' ? 'brand' : r.classe === 'B' ? 'info' : 'neutral'}>{r.classe}</Badge> },
              { key: 'p', header: 'Produto', render: (r) => <div><p className="font-medium">{r.name}</p><p className="font-mono text-[11.5px] text-faint">{r.sku}</p></div> },
              { key: 'q', header: 'Qtd saída', align: 'right', render: (r) => qty(r.qtd) },
              { key: 'v', header: 'Valor', align: 'right', render: (r) => brl(r.valor) },
              { key: 'pa', header: 'Part.', align: 'right', render: (r) => `${r.participacao.toFixed(1)}%` },
              { key: 'ac', header: 'Acum.', align: 'right', render: (r) => `${r.acumulado.toFixed(1)}%` },
            ]}
          />
        </Card>
      )}

      {aba === 'giro' && (
        <Card title="Giro de estoque e cobertura" subtitle="Consumo dos últimos 90 dias ÷ saldo atual">
          <Table
            rows={giro}
            keyOf={(r) => r.productId}
            columns={[
              { key: 'p', header: 'Produto', render: (r) => <div><p className="font-medium">{r.name}</p><p className="font-mono text-[11.5px] text-faint">{r.sku}</p></div> },
              { key: 's', header: 'Saldo', align: 'right', render: (r) => qty(r.saldo) },
              { key: 'c', header: 'Consumo 90d', align: 'right', render: (r) => qty(r.consumoPeriodo) },
              { key: 'g', header: 'Giro', align: 'right', render: (r) => r.giro.toFixed(2) },
              { key: 'd', header: 'Cobertura', align: 'right', render: (r) => r.diasCobertura == null ? '—' : `${int(r.diasCobertura)} dias` },
              { key: 'x', header: 'Situação', render: (r) => (
                <Badge tone={r.situacao === 'SAUDAVEL' ? 'ok' : r.situacao === 'RISCO_RUPTURA' ? 'danger' : r.situacao === 'EXCESSO' ? 'warn' : 'neutral'}>
                  {r.situacao.replace('_', ' ')}
                </Badge>
              ) },
            ]}
          />
        </Card>
      )}

      {aba === 'base' && (
        <>
          <Card
            title="Unidades com casa decimal na base"
            subtitle="Confira antes de corrigir: a plataforma só arredonda o que não é medida"
          >
            {!fracionados || fracionados.unidades.length === 0 ? (
              <Empty icon={<Ruler size={24} />} title="Nenhum saldo com casa decimal" body="Toda a base está com número redondo ou em unidade de medida." />
            ) : (
              <>
                <div className="mb-4 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-line bg-raised p-3.5">
                    <p className="text-[12.5px] text-muted">Vai ser arredondado</p>
                    <p className="text-[20px] font-bold tnum text-warn">{int(fracionados.aArredondar)}</p>
                  </div>
                  <div className="rounded-xl border border-line bg-raised p-3.5">
                    <p className="text-[12.5px] text-muted">Preservado (é metragem/peso/volume)</p>
                    <p className="text-[20px] font-bold tnum text-ok">{int(fracionados.preservados)}</p>
                  </div>
                </div>
                <Table
                  rows={fracionados.unidades}
                  keyOf={(u) => u.normalizada}
                  columns={[
                    { key: 'u', header: 'Unidade cadastrada', render: (u) => (
                      <div><p className="font-medium">{u.unidade}</p><p className="font-mono text-[11.5px] text-faint">lida como {u.normalizada}</p></div>
                    ) },
                    { key: 't', header: 'Tratamento', render: (u) => (
                      <Badge tone={u.medida ? 'ok' : 'warn'}>{u.medida ? 'medida · preserva a fração' : 'unidade · arredonda'}</Badge>
                    ) },
                    { key: 'q', header: 'Saldos quebrados', align: 'right', render: (u) => int(u.saldosQuebrados) },
                    { key: 'p', header: 'Produtos', align: 'right', render: (u) => int(u.produtos) },
                    { key: 'e', header: 'Exemplos', render: (u) => (
                      <span className="text-[12.5px] text-muted">{u.exemplos.slice(0, 2).join(' · ')}</span>
                    ) },
                  ]}
                />
                <p className="mt-4 text-[12.5px] text-faint">
                  Se alguma unidade de medida estiver marcada como “arredonda”, corrija a unidade no
                  cadastro do produto (MT, M², KG, L…) antes de mandar arredondar.
                </p>
              </>
            )}
          </Card>

          <Card
            title={`${quebrados.length} saldo(s) quebrado(s) em item de unidade`}
            subtitle="Peça vendida por unidade não pode ter casa decimal — metro, quilo e litro podem"
            action={podeCorrigir && quebrados.length > 0 && (
              <button onClick={arredondar} disabled={ocupado} className="btn-primary btn-sm gap-2">
                <Ruler size={15} /> Arredondar tudo
              </button>
            )}
          >
            <Table
              rows={quebrados}
              keyOf={(r) => r.productId + r.warehouseId}
              empty={<Empty icon={<Ruler size={24} />} title="Nenhum saldo quebrado" body="Todo item de unidade está com número redondo." />}
              columns={[
                { key: 'p', header: 'Produto', render: (r) => (
                  <div><p className="font-medium">{r.name}</p><p className="font-mono text-[11.5px] text-faint">{r.sku} · {r.unit}</p></div>
                ) },
                { key: 'w', header: 'Depósito', render: (r) => <Badge>{r.warehouseCode}</Badge> },
                { key: 'a', header: 'Saldo atual', align: 'right', render: (r) => <span className="font-semibold text-warn">{r.atual}</span> },
                { key: 'n', header: 'Vai ficar', align: 'right', render: (r) => <b>{r.arredondado}</b> },
                { key: 'd', header: 'Diferença', align: 'right', render: (r) => (
                  <span className={r.diferenca < 0 ? 'text-danger' : 'text-ok'}>{r.diferenca > 0 ? '+' : ''}{r.diferenca}</span>
                ) },
              ]}
            />
            {quebrados.length > 0 && (
              <p className="mt-4 text-[12.5px] text-faint">
                Cada arredondamento entra como ajuste no histórico, com o saldo anterior, o novo e quem mandou corrigir.
              </p>
            )}
          </Card>

          <Card
            title={`${duplicados.length} grupo(s) de cadastro duplicado`}
            subtitle="Mesmo nome, ignorando acento, maiúscula e pontuação"
          >
            {duplicados.length === 0 ? (
              <Empty icon={<Copy size={24} />} title="Nenhuma duplicidade encontrada" body="Cada produto aparece uma vez só na base." />
            ) : (
              <ul className="space-y-4">
                {duplicados.map((g) => (
                  <li key={g.chave} className="rounded-xl border border-line p-4">
                    <ul className="space-y-2">
                      {g.produtos.map((p) => (
                        <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-raised px-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p className="text-[14px] font-medium">
                              {p.name} {!p.active && <Badge tone="neutral">desativado</Badge>}
                            </p>
                            <p className="font-mono text-[11.5px] text-faint">
                              {p.sku} · {p.unit}{p.size ? ` · ${p.size}` : ''} · {p.movimentos} mov. · {p.vendas} venda(s) · {p.propostas} proposta(s)
                            </p>
                          </div>
                          <span className="text-[13px]">
                            saldo <b className="tnum">{qty(p.total)}</b>
                            {p.depositos.length > 0 && (
                              <span className="ml-1 text-[11.5px] text-faint">
                                ({p.depositos.map((d) => `${d.code}: ${qty(d.quantity)}`).join(' · ')})
                              </span>
                            )}
                          </span>
                          {podeCorrigir && p.active && (
                            <button onClick={() => desativar(p.id, p.name)} disabled={ocupado} className="btn-ghost btn-sm">
                              Desativar este
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 text-[12.5px] text-faint">
              Desativar tira o cadastro da busca e dos relatórios, mas não apaga o histórico dele. Se ainda tiver saldo,
              o saldo é zerado por um ajuste com o motivo registrado — confira antes se a peça já está contada no cadastro que fica.
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
