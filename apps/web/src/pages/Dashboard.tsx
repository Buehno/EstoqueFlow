/**
 * Painel — organizado como no protótipo (01/12/2026): primeiro o que pede
 * ação hoje (compras, retornos de proposta atrasados, propostas vencendo,
 * contagens abertas), depois os números e os resumos.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { api, type Dashboard as D } from '../lib/api';
import { brl, cx, dOnly, int, qty, Spinner } from '../lib/ui';
import { useAuth } from '../App';

interface ResumoPropostas {
  vencendoEm3Dias: { id: string; number: number; clientName: string; validUntil: string }[];
  followUpAtrasado: { id: string; number: number; clientName: string; followUpAt: string }[];
}
interface Contagem { id: string; name?: string | null; status: string; warehouse?: { name: string } | null; _count?: { items: number } }

const ROTULO_TIPO: Record<string, string> = {
  ENTRADA: 'Entrada', SAIDA: 'Saída', TRANSFERENCIA: 'Transferência', AJUSTE: 'Ajuste', VENDA: 'Venda', ESTORNO: 'Estorno',
};

/** Cartão de pendência: a frase, o detalhe e para onde ir. */
function Pendencia({ para, titulo, detalhe, acao, urgente }: { para: string; titulo: string; detalhe: string; acao: string; urgente?: boolean }) {
  return (
    <Link to={para} className="flex min-h-[64px] items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-ink hover:border-ink">
      <span className="min-w-0">
        <span className={cx('block font-semibold', urgente && 'text-danger')}>{titulo}</span>
        <span className="block truncate text-[14px]">{detalhe}</span>
      </span>
      <span className="shrink-0 font-bold text-brand">{acao}</span>
    </Link>
  );
}

export default function Dashboard() {
  const { pode } = useAuth();
  const [d, setD] = useState<D | null>(null);
  const [serie, setSerie] = useState<{ dia: string; total: number }[]>([]);
  const [props, setProps] = useState<ResumoPropostas | null>(null);
  const [contagens, setContagens] = useState<Contagem[]>([]);
  const podeCompras = pode('VER_ALERTAS', 'VER_RELATORIO_COMPLETO');
  const podePropostas = pode('GERENCIAR_PROPOSTAS');
  const podeInventario = pode('GERENCIAR_INVENTARIO');

  useEffect(() => {
    api.get<D>('/reports/dashboard').then(setD);
    api.get<{ dia: string; total: number }[]>('/reports/vendas-por-dia?dias=30').then(setSerie).catch(() => setSerie([]));
    if (podePropostas) api.get<ResumoPropostas>('/proposals/resumo').then(setProps).catch(() => setProps(null));
    if (podeInventario) api.get<Contagem[]>('/counts').then((c) => setContagens(c.filter((x) => x.status === 'ABERTA' || x.status === 'APURADA'))).catch(() => setContagens([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!d) return <Spinner label="Montando o painel…" />;

  const lista = d.alertas.lista;
  const zerados = lista.filter((i) => i.total <= 0);
  const atrasados = props?.followUpAtrasado ?? [];
  const vencendo = props?.vencendoEm3Dias ?? [];
  const totalUnidades = d.depositos.reduce((a, w) => a + w.unidades, 0);
  const temPendencia = (podeCompras && d.alertas.alertaCompra > 0) || atrasados.length > 0 || vencendo.length > 0 || contagens.length > 0;
  const barras = serie.map((s) => ({ ...s, label: new Date(s.dia).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) }));

  const situacao = (i: D['alertas']['lista'][number]) => {
    const pct = i.minStock > 0 ? Math.round((i.total / i.minStock) * 100) : 0;
    if (i.total <= 0) return { texto: 'Zerado', cor: 'text-danger' };
    if (pct <= 25) return { texto: `Crítico, ${pct}%`, cor: 'text-[color:var(--x-critico)]' };
    return { texto: `Alerta, ${pct}%`, cor: 'text-[color:var(--x-alerta)]' };
  };

  return (
    <div className="space-y-[18px]">
      <header>
        <h1 className="text-[30px] font-bold">Painel de estoque</h1>
        <p className="mt-1 text-muted">Posição consolidada dos seus depósitos, atualizada a cada movimento.</p>
      </header>

      <section aria-labelledby="hoje">
        <h2 id="hoje" className="mb-2.5 text-[19px] font-bold">Para resolver hoje</h2>
        {!temPendencia ? (
          <p className="card px-5 py-4">Nada pendente agora: nenhum item para comprar, nenhum retorno atrasado e nenhuma contagem aberta.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {podeCompras && d.alertas.alertaCompra > 0 && (
              <Pendencia para="/app/compras" urgente acao="Abrir Compras"
                titulo={`${int(d.alertas.alertaCompra)} ${d.alertas.alertaCompra === 1 ? 'item para comprar' : 'itens para comprar'}`}
                detalhe={zerados.length ? `${zerados.length} já ${zerados.length === 1 ? 'zerou' : 'zeraram'}: ${zerados.slice(0, 2).map((z) => z.name).join(' e ')}${zerados.length > 2 ? ` e mais ${zerados.length - 2}` : ''}` : 'Chegaram a 50% do estoque sugerido ou menos'} />
            )}
            {atrasados.length > 0 && (
              <Pendencia para={atrasados.length === 1 ? `/app/propostas/${atrasados[0]!.id}` : '/app/propostas'} urgente acao="Abrir Propostas"
                titulo={`${atrasados.length} ${atrasados.length === 1 ? 'retorno de proposta atrasado' : 'retornos de proposta atrasados'}`}
                detalhe={`${atrasados[0]!.clientName} esperava contato em ${dOnly(atrasados[0]!.followUpAt)}${atrasados.length > 1 ? ` e mais ${atrasados.length - 1}` : ''}`} />
            )}
            {vencendo.length > 0 && (
              <Pendencia para={vencendo.length === 1 ? `/app/propostas/${vencendo[0]!.id}` : '/app/propostas'} acao="Abrir Propostas"
                titulo={`${vencendo.length} ${vencendo.length === 1 ? 'proposta vence' : 'propostas vencem'} em até 3 dias`}
                detalhe={`${vencendo[0]!.clientName}, vale até ${dOnly(vencendo[0]!.validUntil)}${vencendo.length > 1 ? ` e mais ${vencendo.length - 1}` : ''}`} />
            )}
            {contagens.length > 0 && (
              <Pendencia para="/app/inventario" acao="Abrir Inventário"
                titulo={`${contagens.length} ${contagens.length === 1 ? 'contagem de inventário aberta' : 'contagens de inventário abertas'}`}
                detalhe={[contagens[0]!.name, contagens[0]!.warehouse?.name, contagens[0]!._count ? `${int(contagens[0]!._count.items)} itens` : null].filter(Boolean).join(', ') || 'Termine de contar e aplique as diferenças'} />
            )}
          </div>
        )}
      </section>

      <div className="card grid gap-5 px-5 py-[18px] sm:grid-cols-2 xl:grid-cols-4">
        <div><p className="text-[13px] text-muted">Valor em estoque</p><p className="font-display text-[26px] font-bold tnum">{brl(d.valorTotalEstoque)}</p><p className="text-[13px] text-muted">{int(d.unidadesTotais)} unidades</p></div>
        <div><p className="text-[13px] text-muted">Itens efetivos</p><p className="font-display text-[26px] font-bold tnum">{int(d.produtosAtivos)}</p>
          <p className="text-[13px] text-muted">{(d.temporarios?.produtos ?? 0) > 0 ? `+ ${int(d.temporarios!.produtos)} temporário(s), ${int(d.temporarios!.unidades)} un.` : 'nenhum item temporário'}</p></div>
        <div><p className="text-[13px] text-muted">Alerta de compra</p><p className={cx('font-display text-[26px] font-bold tnum', d.alertas.alertaCompra > 0 && 'text-danger')}>{int(d.alertas.alertaCompra)}</p><p className="text-[13px] text-muted">total em 50% do sugerido ou menos</p></div>
        <div><p className="text-[13px] text-muted">Vendas hoje</p><p className="font-display text-[26px] font-bold tnum">{brl(d.vendas.hoje.total)}</p><p className="text-[13px] text-muted">{int(d.vendas.hoje.qtd)} venda(s) no balcão</p></div>
      </div>

      <div className="grid gap-[18px] xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className="card px-5 py-[18px]">
          <h2 className="text-[19px] font-bold">Vendas dos últimos 30 dias</h2>
          <p className="text-[13px] text-muted">Margem no período: {d.vendas.ultimos30.margem.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% · {brl(d.vendas.ultimos30.receita)} em {int(d.vendas.ultimos30.qtd)} venda(s)</p>
          {barras.some((b) => b.total > 0) ? (
            <div className="mt-3 h-[170px] w-full" role="img" aria-label={`Vendas diárias dos últimos 30 dias, total de ${brl(d.vendas.ultimos30.receita)}`}>
              <ResponsiveContainer>
                <BarChart data={barras} margin={{ top: 4, right: 0, left: 0, bottom: 0 }} barCategoryGap={3}>
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: 'var(--x-mudo)' }} axisLine={{ stroke: 'var(--x-borda)' }} tickLine={false} interval="preserveStartEnd" minTickGap={60} />
                  <Tooltip cursor={{ fill: 'var(--x-hover)' }} formatter={(v) => [brl(Number(v)), 'Vendas']} contentStyle={{ background: 'var(--x-sup)', border: '1px solid var(--x-grade)', borderRadius: 10, fontSize: 13, color: 'var(--x-tinta)' }} />
                  <Bar dataKey="total" fill="var(--x-serie)" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="mt-4 text-muted">Nenhuma venda no balcão nos últimos 30 dias.</p>}
        </section>

        <section className="card px-5 py-[18px]" id="warehouses-summary">
          <h2 className="text-[19px] font-bold">Estoque por depósito</h2>
          <p className="text-[13px] text-muted">Onde está o seu dinheiro parado</p>
          <ul className="mt-3 space-y-3">
            {d.depositos.map((w) => (
              <li key={w.id}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-bold">{w.name}</span>
                  <span className="tnum">{int(w.unidades)} un · {brl(w.valor)}</span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded bg-[color:var(--x-grade)]" aria-hidden><div className="h-2 rounded bg-[color:var(--x-serie)]" style={{ width: `${totalUnidades > 0 ? Math.round((w.unidades / totalUnidades) * 100) : 0}%` }} /></div>
                {(w.temporarios ?? 0) > 0 && <p className="mt-0.5 text-[13px] text-muted">+ {int(w.temporarios!)} item(ns) temporário(s), fora desta conta</p>}
              </li>
            ))}
          </ul>
          {pode('MOVIMENTAR_ESTOQUE') && <Link to="/app/movimentacoes/transferencia" className="btn-ghost mt-4">Transferir entre depósitos</Link>}
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-[18px]">
            <div><h2 className="text-[19px] font-bold">Reposição</h2><p className="text-[13px] text-muted">Pelo total dos depósitos: metade do estoque sugerido dispara a compra</p></div>
            {podeCompras && <Link to="/app/compras" className="btn shrink-0 bg-brand-soft text-[color:var(--x-brand-forte)]">Abrir Compras</Link>}
          </div>
          {lista.length === 0 ? <p className="border-t border-line px-5 py-4 text-muted">Nenhum item pedindo reposição.</p> : (
            <ul>
              {lista.slice(0, 6).map((i) => {
                const s = situacao(i);
                return (
                  <li key={i.productId} className="grid min-h-[52px] grid-cols-[minmax(0,1fr)_130px_150px] items-center gap-3.5 border-t border-[color:var(--x-grade)] px-[18px] py-2">
                    <span className="truncate font-bold">{i.name}</span>
                    <span className={cx('font-semibold', s.cor)}>{s.texto}</span>
                    <span className="text-right tnum">comprar {qty(i.falta)}{i.unit && i.unit !== 'UN' ? ` ${i.unit.toLowerCase()}` : ''}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {d.alertas.semMinimo > 0 && <p className="border-t border-[color:var(--x-grade)] px-[18px] py-2.5 text-[13px] text-muted">{int(d.alertas.semMinimo)} produto(s) sem estoque sugerido ficam fora do alerta.</p>}
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-[18px]">
            <h2 className="text-[19px] font-bold">Últimas movimentações</h2>
            {pode('MOVIMENTAR_ESTOQUE', 'VER_RELATORIO_COMPLETO') && <Link to="/app/movimentacoes" className="btn shrink-0 bg-brand-soft text-[color:var(--x-brand-forte)]">Histórico</Link>}
          </div>
          {d.ultimasMovimentacoes.length === 0 ? <p className="border-t border-line px-5 py-4 text-muted">Nenhuma movimentação ainda.</p> : (
            <ul>
              {d.ultimasMovimentacoes.slice(0, 6).map((m) => (
                <li key={m.id} className="grid min-h-[52px] grid-cols-[110px_minmax(0,1fr)_80px] items-center gap-3.5 border-t border-[color:var(--x-grade)] px-[18px] py-2">
                  <span className="font-bold">{ROTULO_TIPO[m.tipo] ?? m.tipo}</span>
                  <span className="truncate" title={`${m.usuario} · ${m.origem ?? '—'} → ${m.destino ?? '—'}`}>{m.produto}</span>
                  <span className="text-right tnum">{qty(m.quantidade)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
