/**
 * Recebíveis de cartão (01/12/2026) — a planilha "gestão de pagamentos do
 * cartão" dentro do sistema, com as mesmas abas:
 *
 *   Cadastro de cartões · Lançamentos (Registro, Previsão de pagamentos) ·
 *   Relatórios (Parcelas a receber, Detalhamento de vendas, Detalhamento de
 *   recebimentos, Impressão) · Simulação de adiantamentos · Dashboards
 *   (Análise geral, por cartão, de recebimentos, Comparativo de cartões).
 *
 * As contas (líquido, parcelado, 1ª parcela, agenda) são do servidor —
 * services/cartoes.service.ts. Aqui é só tela.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CreditCard, Pencil, Plus, Printer, Trash2, Upload } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, ApiError } from '../lib/api';
import { brl, cx, Empty, Field, Input, int, Modal, Select, Spinner, useToast } from '../lib/ui';

// ─────────────────────────── tipos ───────────────────────────
interface Taxa { id?: string; type: string; feePercent: number; settlementDays: number }
interface Bandeira { id: string; name: string; active: boolean; lancamentos: number; rates: Taxa[] }
interface Lancamento {
  id: string; saleDate: string; amount: number; brandId: string | null; brandName: string; type: string;
  feePercent: number; installments: number; netAmount: number; installmentAmount: number; feeAmount: number;
  firstDueDate: string; notes: string | null;
  status: 'ATIVA' | 'CANCELADA'; cancelReason: string | null; refundAmount: number; refundNote: string | null; effectiveAmount: number;
}
interface Totais { quantidade: number; bruto: number; liquido: number; taxas: number; umaParcela: number; duasOuMais: number; taxaMedia: number }
interface Resumo {
  totais: Totais; aReceber: number;
  canceladas: { quantidade: number; valor: number }; estornos: { quantidade: number; valor: number };
  meses: { mes: string; rotulo: string; vendas: number; liquido: number; qtdVendas: number; recebimentos: number; qtdParcelas: number; aReceber: number }[];
  tipos: ({ type: string } & Totais)[];
  faixas: { rotulo: string; bruto: number; qtd: number }[];
  bandeiras: ({ brandId: string | null; chave: string; name: string; pctBruto: number; pctLiquido: number; pctTaxas: number; tipos: ({ type: string } & Totais)[]; faixas: { rotulo: string; bruto: number }[] } & Totais)[];
}

// ─────────────────────────── utilidades ───────────────────────────
const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const pct = (v: number) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const milhar = (v: number) => Math.round(v).toLocaleString('pt-BR');
const somaMesesIso = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00`); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 10); };
const erro = (e: unknown) => (e instanceof ApiError ? e.message : undefined);
/** "2 A 6" → 2..6; os outros tipos são em 1 parcela. */
const faixaDoTipo = (type: string) => { const m = /(\d+)\s*(?:A|a|-|–)\s*(\d+)/.exec(type); return m ? { min: Number(m[1]), max: Number(m[2]) } : { min: 1, max: 1 }; };

// Cores dos gráficos: azul-tinta para série única; categóricas validadas (CVD) na ordem fixa.
const COR = { serie: 'var(--x-serie)', a: 'var(--x-cat-a)', b: 'var(--x-cat-b)', c: 'var(--x-cat-c)', d: 'var(--x-cat-d)', outro: 'var(--x-serie-2)' };
const CORES_TIPO = [COR.a, COR.b, COR.c, COR.d, COR.outro];
const eixo = { fontSize: 12, fill: 'var(--x-mudo)' };
const dica = { background: 'var(--x-sup)', border: '1px solid var(--x-grade)', borderRadius: 10, fontSize: 13, color: 'var(--x-tinta)' };

function Abas<T extends string>({ valor, onChange, itens, rotulo, pequeno }: { valor: T; onChange: (v: T) => void; itens: readonly (readonly [T, string])[]; rotulo: string; pequeno?: boolean }) {
  return (
    <div role="tablist" aria-label={rotulo} className={cx('no-print inline-flex max-w-full flex-wrap gap-1 rounded-xl p-1', pequeno ? 'bg-surface' : 'bg-[color:var(--x-seg)]')}>
      {itens.map(([v, r]) => (
        <button key={v} role="tab" type="button" aria-selected={valor === v} onClick={() => onChange(v)}
          className={cx('min-h-[40px] rounded-[9px] px-3.5 text-[14px] font-semibold transition-colors',
            valor === v ? (pequeno ? 'bg-ink text-surface' : 'bg-surface text-ink') : 'text-muted hover:text-ink')}>
          {r}
        </button>
      ))}
    </div>
  );
}

function Numero({ rotulo, valor, sub, tom }: { rotulo: string; valor: string; sub?: string; tom?: 'danger' }) {
  return (
    <div className="card px-5 py-4">
      <p className="text-[13px] font-medium text-muted">{rotulo}</p>
      <p className={cx('mt-1 font-display text-[24px] font-bold leading-tight tnum', tom === 'danger' && 'text-danger')}>{valor}</p>
      {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
    </div>
  );
}

function Bloco({ titulo, sub, acao, children, className }: { titulo?: string; sub?: string; acao?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('card overflow-hidden', className)}>
      {(titulo || acao) && (
        <header className="flex flex-wrap items-end justify-between gap-3 px-5 pb-2 pt-4">
          <div>{titulo && <h2 className="text-[18px] font-bold">{titulo}</h2>}{sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}</div>
          {acao}
        </header>
      )}
      {children}
    </section>
  );
}

function FiltroBandeira({ bandeiras, valor, onChange, rotulo = 'Escolha uma bandeira', semTodos }: { bandeiras: Bandeira[]; valor: string; onChange: (v: string) => void; rotulo?: string; semTodos?: boolean }) {
  return (
    <label className="no-print flex flex-wrap items-center gap-2 text-[14px] font-semibold">
      {rotulo}
      <select value={valor} onChange={(e) => onChange(e.target.value)} className="field h-10 w-auto min-w-[220px] cursor-pointer">
        {!semTodos && <option value="">Todos</option>}
        {bandeiras.map((b) => <option key={b.id} value={b.id}>{b.name}{b.active ? '' : ' (inativa)'}</option>)}
      </select>
    </label>
  );
}

// ═══════════════════════════ página ═══════════════════════════
type Secao = 'cadastro' | 'lancamentos' | 'pagamentos' | 'relatorios' | 'simulacao' | 'dashboards';
const SECOES = [['cadastro', 'Cadastro de cartões'], ['lancamentos', 'Lançamentos'], ['pagamentos', 'Pagamentos'], ['relatorios', 'Relatórios'], ['simulacao', 'Simulação de adiantamentos'], ['dashboards', 'Dashboards']] as const;

export default function Cartoes() {
  const [secao, setSecao] = useState<Secao>('lancamentos');
  const [bandeiras, setBandeiras] = useState<Bandeira[] | null>(null);
  const carregar = useCallback(async () => setBandeiras(await api.get<Bandeira[]>('/cards/brands')), []);
  useEffect(() => { void carregar(); }, [carregar]);

  return (
    <div className="space-y-5">
      <header className="no-print">
        <h1 className="text-[30px] font-bold">Cartões</h1>
        <p className="mt-1 text-muted">Vendas no cartão, taxas de cada bandeira e as parcelas a receber, mês a mês.</p>
      </header>
      <Abas valor={secao} onChange={setSecao} itens={SECOES} rotulo="Seções de cartões" />
      {!bandeiras ? <Spinner /> : (
        <>
          {secao === 'cadastro' && <Cadastro bandeiras={bandeiras} recarregar={carregar} />}
          {secao !== 'cadastro' && bandeiras.length === 0 && (
            <div className="card">
              <Empty icon={<CreditCard size={24} />} title="Cadastre as bandeiras primeiro" body="As taxas e os prazos de cada bandeira é que calculam o valor líquido e a data de cada parcela."
                action={<button className="btn-primary mt-2" onClick={() => setSecao('cadastro')}>Ir para Cadastro de cartões</button>} />
            </div>
          )}
          {bandeiras.length > 0 && secao === 'lancamentos' && <Lancamentos bandeiras={bandeiras} />}
          {bandeiras.length > 0 && secao === 'relatorios' && <Relatorios bandeiras={bandeiras} />}
          {bandeiras.length > 0 && secao === 'simulacao' && <Simulacao bandeiras={bandeiras} />}
          {bandeiras.length > 0 && secao === 'pagamentos' && <Pagamentos bandeiras={bandeiras} />}
          {bandeiras.length > 0 && secao === 'dashboards' && <Dashboards bandeiras={bandeiras} />}
        </>
      )}
    </div>
  );
}

// ═══════════════════════════ Cadastro de cartões ═══════════════════════════
function Cadastro({ bandeiras, recarregar }: { bandeiras: Bandeira[]; recarregar: () => Promise<void> }) {
  const toast = useToast();
  const [editando, setEditando] = useState<{ id?: string; name: string; rates: { type: string; feePercent: string; settlementDays: string }[] } | null>(null);
  const [excluindo, setExcluindo] = useState<Bandeira | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const nova = () => setEditando({ name: '', rates: [['DÉBITO', '1'], ['CREDITO', '2'], ['2 A 6', '30'], ['7 A 12', '30']].map(([type, d]) => ({ type: type!, feePercent: '', settlementDays: d! })) });
  const editar = (b: Bandeira) => setEditando({ id: b.id, name: b.name, rates: b.rates.map((r) => ({ type: r.type, feePercent: String(r.feePercent).replace('.', ','), settlementDays: String(r.settlementDays) })) });

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editando) return;
    const rates = editando.rates.filter((r) => r.type.trim()).map((r) => ({ type: r.type.trim(), feePercent: Number(r.feePercent.replace(',', '.') || 0), settlementDays: Number(r.settlementDays || 0) }));
    if (!rates.length) return toast({ kind: 'err', title: 'Informe ao menos um tipo' });
    if (rates.some((r) => Number.isNaN(r.feePercent) || Number.isNaN(r.settlementDays))) return toast({ kind: 'err', title: 'Taxa e prazo precisam ser números' });
    setOcupado(true);
    try {
      if (editando.id) await api.put(`/cards/brands/${editando.id}`, { name: editando.name, rates });
      else await api.post('/cards/brands', { name: editando.name, rates });
      toast({ kind: 'ok', title: 'Bandeira salva', body: editando.name });
      setEditando(null);
      await recarregar();
    } catch (err) { toast({ kind: 'err', title: 'Não foi possível salvar', body: erro(err) }); } finally { setOcupado(false); }
  };

  const excluir = async () => {
    if (!excluindo) return;
    try {
      const r = await api.del<{ desativada: boolean; lancamentos: number }>(`/cards/brands/${excluindo.id}`);
      toast({ kind: 'ok', title: r.desativada ? 'Bandeira desativada' : 'Bandeira excluída', body: r.desativada ? `Ela tem ${r.lancamentos} lançamento(s): o histórico fica, e ela some das listas de escolha.` : excluindo.name });
      await recarregar();
    } catch (err) { toast({ kind: 'err', title: 'Não foi possível excluir', body: erro(err) }); }
    setExcluindo(null);
  };

  const carregarPadrao = async () => {
    try {
      const r = await api.post<{ criadas: number }>('/cards/brands/carregar-padrao');
      toast({ kind: 'ok', title: r.criadas ? `${r.criadas} bandeira(s) carregada(s)` : 'As bandeiras da planilha já estavam cadastradas' });
      await recarregar();
    } catch (err) { toast({ kind: 'err', title: 'Não foi possível carregar', body: erro(err) }); }
  };

  const mudaTaxa = (i: number, campo: 'type' | 'feePercent' | 'settlementDays', v: string) =>
    setEditando((ed) => ed && { ...ed, rates: ed.rates.map((r, j) => (j === i ? { ...r, [campo]: v } : r)) });

  return (
    <>
      <Bloco titulo="Bandeiras e tipos" sub="Taxa de administração e prazo de recebimento de cada tipo. Mudar uma taxa aqui não altera o que já foi lançado."
        acao={<div className="flex flex-wrap gap-2">
          <button className="btn-ghost btn-sm" onClick={() => void carregarPadrao()}>Carregar bandeiras da planilha</button>
          <button className="btn-primary btn-sm gap-1.5" onClick={nova}><Plus size={16} aria-hidden /> Nova bandeira</button>
        </div>}>
        {bandeiras.length === 0 ? (
          <Empty icon={<CreditCard size={24} />} title="Nenhuma bandeira cadastrada" body="Carregue as bandeiras da planilha (Rede Master, Visa, Elo, Amex e PIX, com as taxas atuais) ou cadastre a primeira." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead><tr className="border-b border-line">
                <th className="th">Bandeira</th><th className="th">Tipo</th><th className="th text-right">Taxa de administração</th><th className="th text-right">Prazo de recebimento</th><th className="th" />
              </tr></thead>
              <tbody>
                {bandeiras.map((b) => b.rates.map((r, i) => (
                  <tr key={`${b.id}-${r.type}`} className={cx(i === 0 && 'border-t border-line')}>
                    {i === 0 && (
                      <td rowSpan={b.rates.length} className="td align-top">
                        <p className="font-bold">{b.name}</p>
                        <p className="text-[13px] text-muted">{b.active ? `${int(b.lancamentos)} lançamento(s)` : 'inativa'}</p>
                      </td>
                    )}
                    <td className="td">{r.type}</td>
                    <td className="td text-right tnum">{pct(r.feePercent)}</td>
                    <td className="td text-right tnum">{r.settlementDays} dia(s)</td>
                    {i === 0 && (
                      <td rowSpan={b.rates.length} className="td text-right align-top">
                        <div className="flex justify-end gap-1.5">
                          <button className="btn-ghost btn-sm gap-1.5" onClick={() => editar(b)} aria-label={`Editar ${b.name}`}><Pencil size={14} aria-hidden /> Editar</button>
                          <button className="btn-ghost btn-sm text-danger" onClick={() => setExcluindo(b)} aria-label={`Excluir ${b.name}`}><Trash2 size={15} aria-hidden /></button>
                        </div>
                      </td>
                    )}
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        )}
      </Bloco>

      <Modal open={!!editando} onClose={() => setEditando(null)} title={editando?.id ? 'Editar bandeira' : 'Nova bandeira'} wide>
        {editando && (
          <form onSubmit={salvar} className="space-y-4">
            <Field label="Bandeira" required hint='Para um reajuste de taxas, crie outra com a data no nome, ex.: "REDE MASTER/VISA - 04/02/2025"'>
              <Input required minLength={2} value={editando.name} onChange={(e) => setEditando({ ...editando, name: e.target.value })} placeholder="REDE MASTER" />
            </Field>
            <div>
              <div className="grid grid-cols-[minmax(0,1fr)_130px_130px_44px] gap-2 text-[13px] font-semibold text-muted">
                <span>Tipo</span><span>Taxa (%)</span><span>Prazo (dias)</span><span />
              </div>
              {editando.rates.map((r, i) => (
                <div key={i} className="mt-2 grid grid-cols-[minmax(0,1fr)_130px_130px_44px] gap-2">
                  <Input aria-label={`Tipo ${i + 1}`} value={r.type} onChange={(e) => mudaTaxa(i, 'type', e.target.value)} placeholder="2 A 6" />
                  <Input aria-label={`Taxa do tipo ${i + 1}, em %`} inputMode="decimal" value={r.feePercent} onChange={(e) => mudaTaxa(i, 'feePercent', e.target.value)} placeholder="2,18" />
                  <Input aria-label={`Prazo do tipo ${i + 1}, em dias`} inputMode="numeric" value={r.settlementDays} onChange={(e) => mudaTaxa(i, 'settlementDays', e.target.value)} placeholder="30" />
                  <button type="button" className="grid h-11 w-11 place-items-center rounded-xl text-danger hover:bg-bg" aria-label={`Remover tipo ${i + 1}`}
                    onClick={() => setEditando({ ...editando, rates: editando.rates.filter((_, j) => j !== i) })}><Trash2 size={16} aria-hidden /></button>
                </div>
              ))}
              <button type="button" className="btn-ghost btn-sm mt-3 gap-1.5" onClick={() => setEditando({ ...editando, rates: [...editando.rates, { type: '', feePercent: '', settlementDays: '30' }] })}><Plus size={15} aria-hidden /> Adicionar tipo</button>
              <p className="mt-2 text-[13px] text-muted">Tipo com faixa no nome ("2 A 6", "7 A 12") aceita esse número de parcelas no lançamento; os demais são em 1 parcela.</p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setEditando(null)}>Cancelar</button>
              <button type="submit" className="btn-primary" disabled={ocupado}>Salvar bandeira</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!excluindo} onClose={() => setExcluindo(null)} title="Excluir bandeira">
        {excluindo && (
          <div className="space-y-4">
            <p className="text-[14px] leading-relaxed text-muted">
              {excluindo.lancamentos > 0
                ? <><strong className="text-ink">{excluindo.name}</strong> tem {int(excluindo.lancamentos)} lançamento(s). Ela será só <strong className="text-ink">desativada</strong>: o histórico e os relatórios continuam, e ela some das listas de escolha.</>
                : <><strong className="text-ink">{excluindo.name}</strong> não tem lançamentos e será excluída de vez.</>}
            </p>
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setExcluindo(null)}>Cancelar</button>
              <button className="btn-danger" onClick={() => void excluir()}>{excluindo.lancamentos > 0 ? 'Desativar' : 'Excluir'}</button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

// ═══════════════════════════ Lançamentos ═══════════════════════════
function Lancamentos({ bandeiras }: { bandeiras: Bandeira[] }) {
  const [aba, setAba] = useState<'registro' | 'previsao'>('registro');
  return (
    <div className="space-y-4">
      <Abas pequeno valor={aba} onChange={setAba} itens={[['registro', 'Registro'], ['previsao', 'Previsão de pagamentos']] as const} rotulo="Lançamentos" />
      {aba === 'registro' ? <Registro bandeiras={bandeiras} /> : <Previsao bandeiras={bandeiras} />}
    </div>
  );
}

const FORM_VAZIO = { saleDate: hojeIso(), amount: '', brandId: '', type: '', installments: '', notes: '' };

function Registro({ bandeiras }: { bandeiras: Bandeira[] }) {
  const toast = useToast();
  const ativas = bandeiras.filter((b) => b.active);
  const [form, setForm] = useState({ ...FORM_VAZIO, brandId: ativas[0]?.id ?? '', type: ativas[0]?.rates[0]?.type ?? '' });
  const [editId, setEditId] = useState<string | null>(null);
  const [dados, setDados] = useState<{ total: number; canceladas: number; somaEstornos: number; somaVendas: number; somaLiquido: number; items: Lancamento[] } | null>(null);
  const [filtro, setFiltro] = useState({ brandId: '', from: '', to: '' });
  const [importar, setImportar] = useState(false);
  /** Lançamento não é excluído: ou a compra é cancelada, ou parte dela é estornada. */
  const [cancelando, setCancelando] = useState<Lancamento | null>(null);
  const [motivo, setMotivo] = useState('');
  const [estornando, setEstornando] = useState<Lancamento | null>(null);
  const [estorno, setEstorno] = useState({ valor: '', obs: '' });
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async (mais = false) => {
    const q = new URLSearchParams({ take: '100', skip: String(mais && dados ? dados.items.length : 0) });
    if (filtro.brandId) q.set('brandId', filtro.brandId);
    if (filtro.from) q.set('from', filtro.from);
    if (filtro.to) q.set('to', filtro.to);
    const r = await api.get<NonNullable<typeof dados>>(`/cards/sales?${q}`);
    setDados(mais && dados ? { ...r, items: [...dados.items, ...r.items] } : r);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtro, dados?.items.length]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void carregar(); }, [filtro]);

  const bandeira = bandeiras.find((b) => b.id === form.brandId);
  const taxa = bandeira?.rates.find((r) => r.type === form.type);
  const faixa = taxa ? faixaDoTipo(taxa.type) : { min: 1, max: 1 };
  const valor = Number(form.amount.replace(/\./g, '').replace(',', '.'));
  const parcelas = faixa.max === 1 ? 1 : Number(form.installments || faixa.min);
  const liquido = taxa && valor > 0 ? valor * (1 - taxa.feePercent / 100) : 0;
  const primeira = taxa && form.saleDate ? (() => { const d = new Date(`${form.saleDate}T12:00:00`); d.setDate(d.getDate() + taxa.settlementDays); return d.toISOString().slice(0, 10); })() : '';

  const escolherBandeira = (id: string) => { const b = bandeiras.find((x) => x.id === id); setForm((f) => ({ ...f, brandId: id, type: b?.rates.find((r) => r.type === f.type)?.type ?? b?.rates[0]?.type ?? '', installments: '' })); };

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!(valor > 0)) return toast({ kind: 'err', title: 'Informe o valor da venda' });
    setOcupado(true);
    const corpo = { saleDate: form.saleDate, amount: valor, brandId: form.brandId, type: form.type, installments: parcelas, notes: form.notes || null };
    try {
      if (editId) await api.put(`/cards/sales/${editId}`, corpo); else await api.post('/cards/sales', corpo);
      toast({ kind: 'ok', title: editId ? 'Lançamento atualizado' : 'Venda lançada', body: `${brl(valor)} · ${bandeira?.name} · ${form.type}` });
      setForm((f) => ({ ...f, amount: '', installments: '', notes: '' }));
      setEditId(null);
      await carregar();
    } catch (err) { toast({ kind: 'err', title: 'Não foi possível lançar', body: erro(err) }); } finally { setOcupado(false); }
  };

  const editar = (l: Lancamento) => {
    setEditId(l.id);
    setForm({ saleDate: l.saleDate, amount: l.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 }), brandId: l.brandId ?? '', type: l.type, installments: String(l.installments), notes: l.notes ?? '' });
    window.scrollTo({ top: 0 });
    document.querySelector('main')?.scrollTo({ top: 0 });
  };

  const acao = async (fn: () => Promise<unknown>, ok: string) => {
    setOcupado(true);
    try { await fn(); toast({ kind: 'ok', title: ok }); await carregar(); return true; }
    catch (err) { toast({ kind: 'err', title: 'Não foi possível', body: erro(err) }); return false; }
    finally { setOcupado(false); }
  };
  const cancelar = async () => {
    if (!cancelando) return;
    if (await acao(() => api.post(`/cards/sales/${cancelando.id}/cancelar`, { motivo: motivo || null }), 'Compra cancelada')) { setCancelando(null); setMotivo(''); }
  };
  const reativar = (l: Lancamento) => acao(() => api.post(`/cards/sales/${l.id}/reativar`, {}), 'Compra reativada');
  const valorEstorno = Number(estorno.valor.replace(/\./g, '').replace(',', '.'));
  const estornar = async (valor: number) => {
    if (!estornando) return;
    if (Number.isNaN(valor) || valor < 0) return toast({ kind: 'err', title: 'Informe o valor do estorno' });
    if (await acao(() => api.post(`/cards/sales/${estornando.id}/estorno`, { valor, observacao: estorno.obs || null }), valor > 0 ? 'Estorno registrado' : 'Estorno desfeito')) setEstornando(null);
  };

  return (
    <>
      <Bloco titulo={editId ? 'Editar lançamento' : 'Lançar venda'} sub={editId ? 'A taxa e o prazo continuam os de quando a venda foi lançada. Só mudam se você trocar a bandeira ou o tipo.' : 'Taxa, valor líquido, valor da parcela e data da 1ª parcela saem do cadastro da bandeira no momento do lançamento e não mudam se a taxa for reajustada depois.'}>
        <form onSubmit={salvar} className="px-5 pb-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[150px_150px_minmax(0,1.3fr)_minmax(0,1fr)_120px]">
            <Field label="Data da venda" required><Input type="date" required value={form.saleDate} onChange={(e) => setForm({ ...form, saleDate: e.target.value })} /></Field>
            <Field label="Valor da venda (R$)" required><Input required inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="0,00" /></Field>
            <Field label="Bandeira" required>
              <Select required value={form.brandId} onChange={(e) => escolherBandeira(e.target.value)}>
                {!form.brandId && <option value="">Escolha</option>}
                {bandeiras.filter((b) => b.active || b.id === form.brandId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="Tipo" required>
              <Select required value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value, installments: '' })}>
                {(bandeira?.rates ?? []).map((r) => <option key={r.type} value={r.type}>{r.type}</option>)}
              </Select>
            </Field>
            <Field label="Nº de parcelas">
              {faixa.max === 1 ? <Input value="1" disabled aria-label="Número de parcelas" /> : (
                <Select value={String(parcelas)} onChange={(e) => setForm({ ...form, installments: e.target.value })}>
                  {Array.from({ length: faixa.max - faixa.min + 1 }, (_, i) => faixa.min + i).map((n) => <option key={n} value={n}>{n}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
            <Field label="Observação"><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={500} placeholder="Opcional" /></Field>
            <div className="flex items-end gap-2">
              {editId && <button type="button" className="btn-ghost" onClick={() => { setEditId(null); setForm((f) => ({ ...f, amount: '', installments: '', notes: '' })); }}>Cancelar</button>}
              <button type="submit" className="btn-primary" disabled={ocupado}>{editId ? 'Salvar alterações' : 'Lançar venda'}</button>
            </div>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 rounded-xl bg-bg px-4 py-3 text-[14px] sm:grid-cols-4" aria-live="polite">
            <div><dt className="text-[13px] text-muted">Taxa</dt><dd className="font-bold tnum">{taxa ? pct(taxa.feePercent) : '—'}</dd></div>
            <div><dt className="text-[13px] text-muted">Valor líquido</dt><dd className="font-bold tnum">{liquido ? brl(liquido) : '—'}</dd></div>
            <div><dt className="text-[13px] text-muted">Valor parcelado</dt><dd className="font-bold tnum">{liquido ? `${parcelas}× ${brl(liquido / parcelas)}` : '—'}</dd></div>
            <div><dt className="text-[13px] text-muted">Data prevista da 1ª parcela</dt><dd className="font-bold tnum">{primeira ? dataBr(primeira) : '—'}</dd></div>
          </dl>
        </form>
      </Bloco>

      <Bloco titulo="Registro" sub={dados ? `${int(dados.total)} lançamento(s) · vendas ${brl(dados.somaVendas)} · líquido ${brl(dados.somaLiquido)}${dados.somaEstornos ? ` · estornos ${brl(dados.somaEstornos)}` : ''}${dados.canceladas ? ` · ${int(dados.canceladas)} cancelada(s), fora da soma` : ''}` : undefined}
        acao={<div className="flex flex-wrap items-end gap-2">
          <FiltroBandeira bandeiras={bandeiras} valor={filtro.brandId} onChange={(v) => setFiltro({ ...filtro, brandId: v })} rotulo="Bandeira" />
          <label className="text-[13px] font-semibold">De<input type="date" className="field h-10 w-[150px]" value={filtro.from} onChange={(e) => setFiltro({ ...filtro, from: e.target.value })} /></label>
          <label className="text-[13px] font-semibold">Até<input type="date" className="field h-10 w-[150px]" value={filtro.to} onChange={(e) => setFiltro({ ...filtro, to: e.target.value })} /></label>
          <button className="btn-ghost btn-sm h-10 gap-1.5" onClick={() => setImportar(true)}><Upload size={15} aria-hidden /> Importar da planilha</button>
        </div>}>
        {!dados ? <Spinner /> : dados.items.length === 0 ? <Empty title="Nenhum lançamento" body="Lance a primeira venda no formulário acima ou importe o histórico da planilha." /> : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead><tr className="border-b border-line">
                <th className="th">Data da venda</th><th className="th text-right">Valor da venda</th><th className="th">Bandeira</th><th className="th">Tipo</th><th className="th text-right">Taxa</th>
                <th className="th text-center">Nº de parcelas</th><th className="th text-right">Valor líquido</th><th className="th text-right">Valor parcelado</th><th className="th">1ª parcela</th><th className="th">Observação</th><th className="th" />
              </tr></thead>
              <tbody className="divide-y divide-line">
                {dados.items.map((l) => (
                  <tr key={l.id} className={cx(editId === l.id && 'bg-brand-soft', l.status === 'CANCELADA' && 'text-muted')}>
                    <td className="td tnum">{dataBr(l.saleDate)}</td>
                    <td className="td text-right tnum">
                      <span className={cx(l.status === 'CANCELADA' && 'line-through')}>{brl(l.amount)}</span>
                      {l.refundAmount > 0 && <span className="block text-[12.5px] text-[color:var(--x-critico)]">estorno −{brl(l.refundAmount)}</span>}
                    </td>
                    <td className="td">{l.brandName}</td><td className="td">{l.type}</td>
                    <td className="td text-right tnum">{pct(l.feePercent)}</td><td className="td text-center tnum">{l.installments}</td>
                    <td className="td text-right tnum">{l.status === 'CANCELADA' ? '—' : brl(l.netAmount)}</td>
                    <td className="td text-right tnum">{l.status === 'CANCELADA' ? '—' : brl(l.installmentAmount)}</td><td className="td tnum">{dataBr(l.firstDueDate)}</td>
                    <td className="td max-w-[220px] whitespace-normal text-muted">
                      {l.status === 'CANCELADA' && <span className="chip bg-danger/15 text-danger">compra cancelada</span>}
                      {l.status === 'CANCELADA' && l.cancelReason ? ` ${l.cancelReason}` : ''}
                      {l.refundAmount > 0 && l.status !== 'CANCELADA' && <span className="chip bg-warn/15 text-[color:var(--x-critico)]">estornado em parte</span>}
                      {l.refundNote && l.status !== 'CANCELADA' ? ` ${l.refundNote}` : ''}
                      {l.notes ? <span className="block">{l.notes}</span> : null}
                    </td>
                    <td className="td text-right">
                      {l.status === 'CANCELADA' ? (
                        <button className="min-h-[36px] text-[14px] underline hover:text-brand" disabled={ocupado} onClick={() => void reativar(l)}>Reativar</button>
                      ) : (
                        <div className="flex justify-end gap-3 text-[14px]">
                          <button className="min-h-[36px] underline hover:text-brand" onClick={() => editar(l)} aria-label={`Editar lançamento de ${dataBr(l.saleDate)}, ${brl(l.amount)}`}>Editar</button>
                          <button className="min-h-[36px] underline hover:text-brand" onClick={() => { setEstornando(l); setEstorno({ valor: l.refundAmount ? l.refundAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '', obs: l.refundNote ?? '' }); }} aria-label={`Estornar parte do lançamento de ${dataBr(l.saleDate)}, ${brl(l.amount)}`}>Estornar</button>
                          <button className="min-h-[36px] text-danger underline" onClick={() => { setCancelando(l); setMotivo(''); }} aria-label={`Cancelar a compra de ${dataBr(l.saleDate)}, ${brl(l.amount)}`}>Cancelar compra</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {dados.items.length < dados.total && <div className="p-4 text-center"><button className="btn-ghost btn-sm" onClick={() => void carregar(true)}>Carregar mais ({int(dados.total - dados.items.length)} restantes)</button></div>}
          </div>
        )}
      </Bloco>

      <Modal open={!!cancelando} onClose={() => setCancelando(null)} title="Marcar como compra cancelada">
        {cancelando && (
          <div className="space-y-4">
            <p className="text-[14px] leading-relaxed text-muted">
              A venda de <strong className="text-ink">{dataBr(cancelando.saleDate)}</strong>, {brl(cancelando.amount)} ({cancelando.brandName}, {cancelando.type}) continua no registro, marcada como cancelada, e sai dos totais, da previsão e das parcelas a receber. Dá para reativar depois.
            </p>
            <Field label="Motivo (opcional)"><Input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} placeholder="Ex.: cliente desistiu" /></Field>
            <p className="text-[13px] text-muted">Devolveu só um dos itens? Use <b className="text-ink">Estornar</b>, que tira apenas o valor devolvido.</p>
            <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setCancelando(null)}>Voltar</button><button className="btn-danger" disabled={ocupado} onClick={() => void cancelar()}>Marcar como cancelada</button></div>
          </div>
        )}
      </Modal>

      <Modal open={!!estornando} onClose={() => setEstornando(null)} title="Estorno (cancelamento parcial)">
        {estornando && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void estornar(valorEstorno); }}>
            <p className="text-[14px] leading-relaxed text-muted">
              Venda de <strong className="text-ink">{dataBr(estornando.saleDate)}</strong>, {brl(estornando.amount)} ({estornando.brandName}, {estornando.type}, {estornando.installments}×). Informe o valor devolvido ao cliente: a venda fica marcada como estornada em parte e as parcelas passam a valer sobre o que sobrou, com a mesma taxa ({pct(estornando.feePercent)}).
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Valor estornado (R$)" required hint="Total devolvido desta venda"><Input required inputMode="decimal" value={estorno.valor} onChange={(e) => setEstorno({ ...estorno, valor: e.target.value })} placeholder="0,00" /></Field>
              <Field label="Observação"><Input value={estorno.obs} onChange={(e) => setEstorno({ ...estorno, obs: e.target.value })} maxLength={300} placeholder="Ex.: devolveu 1 registro" /></Field>
            </div>
            {valorEstorno > 0 && valorEstorno < estornando.amount && (
              <dl className="grid grid-cols-3 gap-3 rounded-xl bg-bg px-4 py-3 text-[14px]" aria-live="polite">
                <div><dt className="text-[13px] text-muted">Fica de venda</dt><dd className="font-bold tnum">{brl(estornando.amount - valorEstorno)}</dd></div>
                <div><dt className="text-[13px] text-muted">Novo líquido</dt><dd className="font-bold tnum">{brl((estornando.amount - valorEstorno) * (1 - estornando.feePercent / 100))}</dd></div>
                <div><dt className="text-[13px] text-muted">Nova parcela</dt><dd className="font-bold tnum">{estornando.installments}× {brl(((estornando.amount - valorEstorno) * (1 - estornando.feePercent / 100)) / estornando.installments)}</dd></div>
              </dl>
            )}
            {valorEstorno >= estornando.amount && <p role="alert" className="text-[14px] font-semibold text-danger">Estorno é parcial. Para devolver a venda inteira, use "Cancelar compra".</p>}
            <div className="flex flex-wrap justify-end gap-2">
              {estornando.refundAmount > 0 && <button type="button" className="btn-ghost mr-auto" disabled={ocupado} onClick={() => void estornar(0)}>Desfazer estorno</button>}
              <button type="button" className="btn-ghost" onClick={() => setEstornando(null)}>Voltar</button>
              <button type="submit" className="btn-primary" disabled={ocupado || !(valorEstorno > 0) || valorEstorno >= estornando.amount}>Registrar estorno</button>
            </div>
          </form>
        )}
      </Modal>
      <ImportarPlanilha aberto={importar} fechar={() => setImportar(false)} feito={() => void carregar()} />
    </>
  );
}

/** Cola linhas copiadas do Excel (aba Lançamentos → Registro) e importa. */
function ImportarPlanilha({ aberto, fechar, feito }: { aberto: boolean; fechar: () => void; feito: () => void }) {
  const toast = useToast();
  const [texto, setTexto] = useState('');
  const [resultado, setResultado] = useState<{ importadas: number; recusadas: { linha: number; motivo: string }[] } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const linhas = useMemo(() => texto.split('\n').map((l) => l.replace(/\r/g, '')).filter((l) => l.trim()).map((l) => {
    const c = l.split(/\t|;/).map((x) => x.trim());
    const d = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(c[0] ?? '');
    const numero = (s?: string) => Number(String(s ?? '').replace(/[R$\s.]/g, '').replace(',', '.'));
    // Linha inteira da planilha tem a coluna Taxa (com %) na 5ª posição: Data, Valor, Bandeira, Tipo, Taxa, Parcelas, Líquido, Parcelado, 1ª parcela, Observação.
    const daPlanilha = /%/.test(c[4] ?? '') || c.length >= 9;
    const parcelas = Number((daPlanilha ? c[5] : c[4]) || 0);
    return {
      saleDate: d ? `${d[3]!.length === 2 ? `20${d[3]}` : d[3]}-${d[2]!.padStart(2, '0')}-${d[1]!.padStart(2, '0')}` : '',
      amount: numero(c[1]), brand: c[2] ?? '', type: c[3] ?? '', installments: parcelas > 0 ? parcelas : null,
      notes: (daPlanilha ? c[9] : c[5]) || null,
    };
  }), [texto]);
  const validas = linhas.filter((l) => l.saleDate && l.amount > 0 && l.brand && l.type);

  const enviar = async () => {
    setOcupado(true);
    try {
      const total = { importadas: 0, recusadas: [] as { linha: number; motivo: string }[] };
      for (let i = 0; i < validas.length; i += 1000) {
        const r = await api.post<typeof total>('/cards/sales/importar', { linhas: validas.slice(i, i + 1000) });
        total.importadas += r.importadas;
        total.recusadas.push(...r.recusadas.map((x) => ({ ...x, linha: x.linha + i })));
      }
      setResultado(total);
      toast({ kind: total.recusadas.length ? 'info' : 'ok', title: `${int(total.importadas)} lançamento(s) importado(s)`, body: total.recusadas.length ? `${total.recusadas.length} linha(s) recusada(s) — veja o motivo na lista.` : undefined });
      feito();
    } catch (err) { toast({ kind: 'err', title: 'Falha na importação', body: erro(err) }); } finally { setOcupado(false); }
  };

  return (
    <Modal open={aberto} onClose={() => { fechar(); setResultado(null); }} title="Importar lançamentos da planilha" wide>
      <div className="space-y-4">
        <p className="text-[14px] leading-relaxed text-muted">
          Na planilha, aba <b className="text-ink">Lançamentos → Registro</b>, selecione as linhas (da Data da Venda até a Observação), copie e cole aqui.
          Também aceita só as colunas <b className="text-ink">Data; Valor; Bandeira; Tipo; Parcelas; Observação</b>. O nome da bandeira e do tipo precisa estar igual ao do Cadastro de cartões; a taxa aplicada é a do cadastro.
        </p>
        <Field label="Linhas da planilha">
          <textarea className="field h-auto py-3 font-mono text-[13px]" rows={9} value={texto} onChange={(e) => { setTexto(e.target.value); setResultado(null); }}
            placeholder={'21/11/2024\tR$ 75,00\tREDE MASTER\tCREDITO\t1,63%\t\tR$ 73,78\tR$ 73,78\t23/11/2024\t\n22/11/2024\tR$ 220,00\tREDE MASTER\t2 A 6\t2,18%\t2\tR$ 215,20\tR$ 107,60\t22/12/2024\t'} />
        </Field>
        <p className="text-[14px]" aria-live="polite">{linhas.length ? <>{int(validas.length)} de {int(linhas.length)} linha(s) com data, valor, bandeira e tipo reconhecidos.</> : 'Nenhuma linha colada.'}</p>
        {resultado && resultado.recusadas.length > 0 && (
          <ul className="max-h-40 overflow-y-auto rounded-xl bg-bg p-3 text-[13px]">
            {resultado.recusadas.slice(0, 200).map((r) => <li key={r.linha}><b>Linha {r.linha}:</b> {r.motivo}</li>)}
          </ul>
        )}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => { fechar(); setResultado(null); }}>Fechar</button>
          <button className="btn-primary" disabled={ocupado || !validas.length} onClick={() => void enviar()}>{ocupado ? 'Importando…' : `Importar ${int(validas.length)} linha(s)`}</button>
        </div>
      </div>
    </Modal>
  );
}

function Previsao({ bandeiras }: { bandeiras: Bandeira[] }) {
  const [brandId, setBrandId] = useState('');
  const [mes, setMes] = useState(hojeIso().slice(0, 7));
  const [dados, setDados] = useState<{ total: number; colunas: { mes: string; rotulo: string; total: number }[]; linhas: (Lancamento & { porMes: Record<string, number> })[] } | null>(null);
  const [qtd, setQtd] = useState(100);
  useEffect(() => {
    setDados(null);
    const q = new URLSearchParams({ mesInicial: mes, meses: '12', take: String(qtd) });
    if (brandId) q.set('brandId', brandId);
    api.get<NonNullable<typeof dados>>(`/cards/previsao?${q}`).then(setDados);
  }, [brandId, mes, qtd]);

  return (
    <Bloco titulo="Previsão de pagamentos" sub="Uma linha por venda; em cada mês, a parcela que cai nele. O total do mês soma todas as vendas."
      acao={<div className="flex flex-wrap items-end gap-3">
        <FiltroBandeira bandeiras={bandeiras} valor={brandId} onChange={setBrandId} rotulo="Bandeira" />
        <label className="text-[14px] font-semibold">A partir de <input type="month" className="field h-10 w-[170px]" value={mes} onChange={(e) => e.target.value && setMes(e.target.value)} /></label>
      </div>}>
      {!dados ? <Spinner /> : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="bg-bg">
                <th colSpan={4} className="th text-right">Total de lançamentos por mês</th>
                {dados.colunas.map((c) => <th key={c.mes} className="th text-right tnum text-ink">{brl(c.total)}</th>)}
              </tr>
              <tr className="border-b border-line">
                <th className="th">Data da venda</th><th className="th text-right">Valor líquido</th><th className="th text-right">Valor parcelado</th><th className="th text-center">Nº de parcelas</th>
                {dados.colunas.map((c) => <th key={c.mes} className="th text-right">{c.rotulo}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {dados.linhas.map((l) => (
                <tr key={l.id}>
                  <td className="td tnum">{dataBr(l.saleDate)}<span className="block text-[12px] text-muted">{l.brandName}</span></td>
                  <td className="td text-right tnum">{brl(l.netAmount)}</td><td className="td text-right tnum">{brl(l.installmentAmount)}</td><td className="td text-center tnum">{l.installments}</td>
                  {dados.colunas.map((c) => <td key={c.mes} className="td text-right tnum">{l.porMes[c.mes] ? brl(l.porMes[c.mes]!) : ''}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {dados.linhas.length === 0 && <Empty title="Nenhuma parcela nestes 12 meses" body="Mude o mês inicial ou a bandeira." />}
          {dados.linhas.length < dados.total && <div className="p-4 text-center"><button className="btn-ghost btn-sm" onClick={() => setQtd((n) => n + 200)}>Mostrar mais vendas ({int(dados.total - dados.linhas.length)} restantes)</button></div>}
        </div>
      )}
    </Bloco>
  );
}

// ═══════════════════════════ Pagamentos (conferência) ═══════════════════════════
interface CartaoConf extends Lancamento {
  situacao: 'QUITADA' | 'ATRASADA' | 'EM_DIA'; parcelasPagas: number; parcelasAtrasadas: number; recebido: number; aReceber: number;
  proxima: { numero: number; data: string; valor: number } | null;
}
interface ParcelaConf { numero: number; de: number; data: string; valor: number; paga: boolean; pagoEm: string | null; atrasada: boolean }
type Situ = 'PENDENTES' | 'ATRASADAS' | 'QUITADAS' | 'TODAS';
const SITUACAO = { QUITADA: ['Recebida', 'bg-ok/15 text-ok'], ATRASADA: ['Atrasada', 'bg-danger/15 text-danger'], EM_DIA: ['A receber', 'bg-line/70 text-ink'] } as const;

function Pagamentos({ bandeiras }: { bandeiras: Bandeira[] }) {
  const toast = useToast();
  const [situ, setSitu] = useState<Situ>('PENDENTES');
  const [brandId, setBrandId] = useState('');
  const [qtd, setQtd] = useState(60);
  const [dados, setDados] = useState<{ contagem: { pendentes: number; atrasadas: number; quitadas: number; todas: number }; total: number; aReceber: number; atrasado: number; items: CartaoConf[] } | null>(null);
  const [aberto, setAberto] = useState<CartaoConf | null>(null);
  const [lote, setLote] = useState(false);
  const [ate, setAte] = useState(hojeIso());

  const carregar = useCallback(async () => {
    const q = new URLSearchParams({ situacao: situ, take: String(qtd) }); if (brandId) q.set('brandId', brandId);
    setDados(await api.get<NonNullable<typeof dados>>(`/cards/conferencia?${q}`));
  }, [situ, brandId, qtd]);
  useEffect(() => { void carregar(); }, [carregar]);

  const marcarLote = async () => {
    try {
      const r = await api.post<{ marcadas: number }>('/cards/conferencia/marcar-vencidas', { ate, ...(brandId ? { brandId } : {}) });
      toast({ kind: 'ok', title: `${int(r.marcadas)} parcela(s) marcada(s) como recebida(s)` });
      setLote(false); await carregar();
    } catch (err) { toast({ kind: 'err', title: 'Não foi possível marcar', body: erro(err) }); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Abas pequeno valor={situ} onChange={(v) => { setSitu(v); setQtd(60); }} rotulo="Situação do pagamento"
          itens={[['PENDENTES', `Pendentes${dados ? ` (${dados.contagem.pendentes})` : ''}`], ['ATRASADAS', `Atrasadas${dados ? ` (${dados.contagem.atrasadas})` : ''}`], ['QUITADAS', `Recebidas${dados ? ` (${dados.contagem.quitadas})` : ''}`], ['TODAS', 'Todas']] as const} />
        <div className="flex flex-wrap items-center gap-3">
          <FiltroBandeira bandeiras={bandeiras} valor={brandId} onChange={setBrandId} rotulo="Bandeira" />
          <button className="btn-ghost h-10" onClick={() => setLote(true)}>Marcar vencidas como recebidas</button>
        </div>
      </div>
      {!dados ? <Spinner /> : (
        <>
          <p className="text-[14px] text-muted" aria-live="polite">
            {int(dados.total)} registro(s) · a receber <b className="text-ink tnum">{brl(dados.aReceber)}</b>
            {dados.atrasado > 0 && <> · vencido e ainda não conferido <b className="text-danger tnum">{brl(dados.atrasado)}</b></>}. Clique num registro para ver o calendário das parcelas e marcar o que já caiu na conta.
          </p>
          {dados.items.length === 0 ? <div className="card"><Empty title="Nenhum registro nesta situação" body="Troque o filtro acima." /></div> : (
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {dados.items.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setAberto(c)} className="card block w-full border border-transparent px-4 py-3.5 text-left hover:border-ink"
                    aria-label={`Abrir calendário da venda de ${dataBr(c.saleDate)}, ${brl(c.effectiveAmount)}, ${c.brandName}`}>
                    <span className="flex items-start justify-between gap-2">
                      <span>
                        <span className="block font-display text-[18px] font-bold tnum">{brl(c.effectiveAmount)}</span>
                        <span className="block text-[13.5px] text-muted">Venda de {dataBr(c.saleDate)} · {c.brandName} · {c.type}</span>
                      </span>
                      <span className={cx('chip shrink-0', SITUACAO[c.situacao][1])}>{SITUACAO[c.situacao][0]}</span>
                    </span>
                    <span className="mt-2.5 block h-2 overflow-hidden rounded bg-[color:var(--x-grade)]" aria-hidden><span className="block h-2 rounded bg-ok" style={{ width: `${Math.round((c.parcelasPagas / c.installments) * 100)}%` }} /></span>
                    <span className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[13.5px]">
                      <span><b className="tnum">{c.parcelasPagas} de {c.installments}</b> parcela(s) recebida(s){c.parcelasAtrasadas > 0 && <span className="text-danger"> · {c.parcelasAtrasadas} atrasada(s)</span>}</span>
                      <span className="tnum">{c.proxima ? <>próxima {dataBr(c.proxima.data)} · {brl(c.proxima.valor)}</> : <>líquido {brl(c.netAmount)}</>}</span>
                    </span>
                    {c.refundAmount > 0 && <span className="mt-1 block text-[12.5px] text-[color:var(--x-critico)]">estornado em parte: −{brl(c.refundAmount)}</span>}
                    {c.notes && <span className="mt-1 block truncate text-[12.5px] text-muted">{c.notes}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {dados.items.length < dados.total && <div className="text-center"><button className="btn-ghost btn-sm" onClick={() => setQtd((n) => n + 120)}>Mostrar mais ({int(dados.total - dados.items.length)} restantes)</button></div>}
        </>
      )}

      <CalendarioParcelas cartao={aberto} fechar={() => setAberto(null)} mudou={() => void carregar()} />

      <Modal open={lote} onClose={() => setLote(false)} title="Marcar parcelas vencidas como recebidas">
        <div className="space-y-4">
          <p className="text-[14px] leading-relaxed text-muted">Para pôr em dia o histórico de uma vez: todas as parcelas com vencimento até a data abaixo{brandId ? ', da bandeira filtrada,' : ''} que ainda não foram conferidas ficam marcadas como recebidas na data do vencimento. Dá para desmarcar uma a uma depois.</p>
          <Field label="Vencidas até"><Input type="date" value={ate} max={hojeIso()} onChange={(e) => setAte(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setLote(false)}>Voltar</button><button className="btn-primary" disabled={!ate} onClick={() => void marcarLote()}>Marcar como recebidas</button></div>
        </div>
      </Modal>
    </div>
  );
}

const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const NOME_MES_LONGO = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Calendário das parcelas de um registro: mês a mês, com o dia de cada parcela, e a lista para marcar o que já foi pago. */
function CalendarioParcelas({ cartao, fechar, mudou }: { cartao: CartaoConf | null; fechar: () => void; mudou: () => void }) {
  const toast = useToast();
  const [parcelas, setParcelas] = useState<ParcelaConf[] | null>(null);
  const [mes, setMes] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (!cartao) return;
    setParcelas(null);
    api.get<{ parcelas: ParcelaConf[] }>(`/cards/sales/${cartao.id}/parcelas`).then((r) => {
      setParcelas(r.parcelas);
      // abre no mês da próxima parcela a receber (ou no da última, se tudo já foi recebido)
      setMes((r.parcelas.find((p) => !p.paga) ?? r.parcelas[r.parcelas.length - 1])?.data.slice(0, 7) ?? hojeIso().slice(0, 7));
    }).catch(() => setParcelas([]));
  }, [cartao]);

  const marcar = async (p: ParcelaConf, paga: boolean) => {
    if (!cartao) return;
    setOcupado(true);
    try {
      const r = await api.post<{ parcelas: ParcelaConf[] }>(`/cards/sales/${cartao.id}/parcelas/${p.numero}`, { paga, pagoEm: paga ? (p.data < hojeIso() ? p.data : hojeIso()) : null });
      setParcelas(r.parcelas); mudou();
    } catch (err) { toast({ kind: 'err', title: 'Não foi possível marcar', body: erro(err) }); } finally { setOcupado(false); }
  };

  const [ano, m] = mes ? [Number(mes.slice(0, 4)), Number(mes.slice(5, 7))] : [0, 0];
  const mover = (n: number) => { const d = new Date(ano, m - 1 + n, 1); setMes(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  const primeiroDia = mes ? new Date(ano, m - 1, 1).getDay() : 0;
  const diasNoMes = mes ? new Date(ano, m, 0).getDate() : 0;
  const doDia = (d: number) => (parcelas ?? []).filter((p) => p.data === `${mes}-${String(d).padStart(2, '0')}`);
  const hoje = hojeIso();
  const proximas = (parcelas ?? []).filter((p) => !p.paga);

  return (
    <Modal open={!!cartao} onClose={fechar} title={cartao ? `Pagamentos da venda de ${dataBr(cartao.saleDate)}` : ''} wide>
      {cartao && (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-xl bg-bg px-4 py-3 text-[14px] sm:grid-cols-4">
            <div><dt className="text-[13px] text-muted">Valor da venda</dt><dd className="font-bold tnum">{brl(cartao.effectiveAmount)}</dd></div>
            <div><dt className="text-[13px] text-muted">Bandeira e tipo</dt><dd className="font-bold">{cartao.brandName} · {cartao.type}</dd></div>
            <div><dt className="text-[13px] text-muted">Taxa do lançamento</dt><dd className="font-bold tnum">{pct(cartao.feePercent)}</dd></div>
            <div><dt className="text-[13px] text-muted">Valor líquido</dt><dd className="font-bold tnum">{brl(cartao.netAmount)} em {cartao.installments}×</dd></div>
          </dl>
          {!parcelas ? <Spinner /> : (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <section aria-label="Calendário das parcelas">
                <div className="mb-2 flex items-center justify-between">
                  <button type="button" className="btn-ghost btn-sm" onClick={() => mover(-1)} aria-label="Mês anterior">‹</button>
                  <h3 className="font-display text-[16px] font-bold" aria-live="polite">{(NOME_MES_LONGO[m - 1] ?? '').replace(/^./, (c) => c.toUpperCase())} de {ano}</h3>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => mover(1)} aria-label="Próximo mês">›</button>
                </div>
                <div className="grid grid-cols-7 gap-1 text-center text-[12px] text-muted">{DIAS_SEMANA.map((d) => <span key={d}>{d}</span>)}</div>
                <div className="mt-1 grid grid-cols-7 gap-1">
                  {Array.from({ length: primeiroDia }, (_, i) => <span key={`v${i}`} />)}
                  {Array.from({ length: diasNoMes }, (_, i) => i + 1).map((d) => {
                    const ps = doDia(d);
                    const p = ps[0];
                    const iso = `${mes}-${String(d).padStart(2, '0')}`;
                    return (
                      <div key={d} className={cx('min-h-[52px] rounded-lg border px-1 py-1 text-center text-[13px]',
                        p ? (p.paga ? 'border-ok bg-ok/15' : p.atrasada ? 'border-danger bg-danger/10' : 'border-ink bg-surface') : 'border-transparent',
                        iso === hoje && !p && 'border-line')}>
                        <span className={cx('block tnum', p ? 'font-bold' : 'text-muted')}>{d}</span>
                        {p && <span className="block text-[11px] leading-tight tnum">{p.numero}/{p.de}<span className="sr-only">, {brl(p.valor)}, {p.paga ? 'recebida' : p.atrasada ? 'atrasada' : 'a receber'}</span></span>}
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border border-ok bg-ok/30" aria-hidden />recebida</span>
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border border-ink" aria-hidden />a receber</span>
                  <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border border-danger bg-danger/20" aria-hidden />atrasada</span>
                </p>
                <p className="mt-2 text-[13.5px]">{proximas.length ? <>Próximos pagamentos: <b>{proximas.length}</b> parcela(s), <b className="tnum">{brl(proximas.reduce((a, p) => a + p.valor, 0))}</b>.</> : 'Todas as parcelas deste registro já foram recebidas.'}</p>
              </section>
              <section aria-label="Parcelas">
                <ul className="max-h-[360px] divide-y divide-line overflow-y-auto rounded-xl border border-line">
                  {parcelas.map((p) => (
                    <li key={p.numero} className="flex items-center gap-3 px-3 py-2">
                      <button type="button" onClick={() => setMes(p.data.slice(0, 7))} className="min-w-0 flex-1 text-left" aria-label={`Ver parcela ${p.numero} no calendário`}>
                        <span className="block font-semibold tnum">{p.numero}/{p.de} · {dataBr(p.data)} · {brl(p.valor)}</span>
                        <span className={cx('block text-[13px]', p.paga ? 'text-ok' : p.atrasada ? 'text-danger' : 'text-muted')}>{p.paga ? `Recebida em ${dataBr(p.pagoEm!)}` : p.atrasada ? 'Venceu e ainda não foi conferida' : 'A receber'}</span>
                      </button>
                      <button type="button" disabled={ocupado} onClick={() => void marcar(p, !p.paga)} aria-pressed={p.paga}
                        className={cx('btn btn-sm shrink-0', p.paga ? 'border border-[color:var(--x-borda)] bg-raised text-ink' : 'bg-ok/15 text-ok')}>
                        {p.paga ? 'Desmarcar' : 'Marcar como paga'}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// ═══════════════════════════ Relatórios ═══════════════════════════
function useResumo(brandId: string) {
  const [r, setR] = useState<Resumo | null>(null);
  useEffect(() => { setR(null); api.get<Resumo>(`/cards/resumo${brandId ? `?brandId=${brandId}` : ''}`).then(setR); }, [brandId]);
  return r;
}

function Relatorios({ bandeiras }: { bandeiras: Bandeira[] }) {
  const [aba, setAba] = useState<'parcelas' | 'vendas' | 'recebimentos' | 'impressao'>('parcelas');
  const [brandId, setBrandId] = useState('');
  const resumo = useResumo(brandId);
  const nomeBandeira = bandeiras.find((b) => b.id === brandId)?.name ?? 'Todas as bandeiras';
  const hoje = hojeIso();
  const [periodo, setPeriodo] = useState({ from: `${hoje.slice(0, 8)}01`, to: somaMesesIso(`${hoje.slice(0, 8)}01`, 1) });
  const [receb, setReceb] = useState<{ total: number; items: { vendaId: string; data: string; parcela: string; valor: number; brandName: string; type: string; saleDate: string; amount: number }[] } | null>(null);
  useEffect(() => {
    if (aba !== 'recebimentos' || !periodo.from || !periodo.to) return;
    setReceb(null);
    const q = new URLSearchParams(periodo); if (brandId) q.set('brandId', brandId);
    api.get<NonNullable<typeof receb>>(`/cards/recebimentos?${q}`).then(setReceb).catch(() => setReceb({ total: 0, items: [] }));
  }, [aba, periodo, brandId]);

  const tabelaParcelas = resumo && (
    <table className="w-full border-collapse">
      <thead><tr className="border-b border-line"><th className="th">Mês</th><th className="th text-right">Parcelas</th><th className="th text-right">Valor</th><th className="th text-right">Ainda a receber</th></tr></thead>
      <tbody className="divide-y divide-line">
        {resumo.meses.filter((m) => m.recebimentos > 0).map((m) => (
          <tr key={m.mes}><td className="td font-semibold">{m.rotulo}</td><td className="td text-right tnum">{int(m.qtdParcelas)}</td><td className="td text-right tnum">{brl(m.recebimentos)}</td><td className="td text-right tnum">{m.aReceber ? brl(m.aReceber) : '—'}</td></tr>
        ))}
      </tbody>
    </table>
  );
  const tabelaVendas = resumo && (
    <table className="w-full border-collapse">
      <thead><tr className="border-b border-line"><th className="th">Mês</th><th className="th text-right">Vendas</th><th className="th text-right">Valor das vendas</th><th className="th text-right">Valor líquido</th><th className="th text-right">Taxas</th></tr></thead>
      <tbody className="divide-y divide-line">
        {resumo.meses.filter((m) => m.qtdVendas > 0).map((m) => (
          <tr key={m.mes}><td className="td font-semibold">{m.rotulo}</td><td className="td text-right tnum">{int(m.qtdVendas)}</td><td className="td text-right tnum">{brl(m.vendas)}</td><td className="td text-right tnum">{brl(m.liquido)}</td><td className="td text-right tnum">{brl(m.vendas - m.liquido)}</td></tr>
        ))}
        <tr className="border-t-2 border-ink font-bold"><td className="td">Total</td><td className="td text-right tnum">{int(resumo.totais.quantidade)}</td><td className="td text-right tnum">{brl(resumo.totais.bruto)}</td><td className="td text-right tnum">{brl(resumo.totais.liquido)}</td><td className="td text-right tnum">{brl(resumo.totais.taxas)}</td></tr>
      </tbody>
    </table>
  );

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Abas pequeno valor={aba} onChange={setAba} itens={[['parcelas', 'Parcelas a receber'], ['vendas', 'Detalhamento de vendas'], ['recebimentos', 'Detalhamento de recebimentos'], ['impressao', 'Impressão']] as const} rotulo="Relatórios" />
        <FiltroBandeira bandeiras={bandeiras} valor={brandId} onChange={setBrandId} />
      </div>
      {!resumo ? <Spinner /> : resumo.totais.quantidade === 0 ? <div className="card"><Empty title="Sem lançamentos para esta bandeira" /></div> : (
        <>
          {aba === 'parcelas' && (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <Numero rotulo="A receber de hoje em diante" valor={brl(resumo.aReceber)} />
                <Numero rotulo="Valor líquido das vendas" valor={brl(resumo.totais.liquido)} />
                <Numero rotulo="Total de taxas" valor={brl(resumo.totais.taxas)} sub={`${pct(resumo.totais.taxaMedia)} das vendas`} />
              </div>
              <Bloco titulo="Parcelas a receber" sub={`${nomeBandeira} · valor das parcelas que caem em cada mês`}><div className="overflow-x-auto">{tabelaParcelas}</div></Bloco>
            </>
          )}
          {aba === 'vendas' && <Bloco titulo="Detalhamento de vendas" sub={`${nomeBandeira} · vendas lançadas em cada mês`}><div className="overflow-x-auto">{tabelaVendas}</div></Bloco>}
          {aba === 'recebimentos' && (
            <Bloco titulo="Detalhamento de recebimentos" sub={receb ? `${int(receb.items.length)} parcela(s) · ${brl(receb.total)}` : undefined}
              acao={<div className="no-print flex gap-2">
                <label className="text-[13px] font-semibold">Vence de<input type="date" className="field h-10 w-[150px]" value={periodo.from} onChange={(e) => setPeriodo({ ...periodo, from: e.target.value })} /></label>
                <label className="text-[13px] font-semibold">Até<input type="date" className="field h-10 w-[150px]" value={periodo.to} onChange={(e) => setPeriodo({ ...periodo, to: e.target.value })} /></label>
              </div>}>
              {!receb ? <Spinner /> : receb.items.length === 0 ? <Empty title="Nenhuma parcela vence neste período" /> : (
                <div className="overflow-x-auto"><table className="w-full border-collapse">
                  <thead><tr className="border-b border-line"><th className="th">Vencimento</th><th className="th">Parcela</th><th className="th text-right">Valor</th><th className="th">Bandeira</th><th className="th">Tipo</th><th className="th">Venda de</th><th className="th text-right">Valor da venda</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {receb.items.slice(0, 1000).map((p, i) => (
                      <tr key={`${p.vendaId}-${p.parcela}-${i}`}><td className="td tnum">{dataBr(p.data)}</td><td className="td tnum">{p.parcela}</td><td className="td text-right tnum">{brl(p.valor)}</td><td className="td">{p.brandName}</td><td className="td">{p.type}</td><td className="td tnum">{dataBr(p.saleDate)}</td><td className="td text-right tnum">{brl(p.amount)}</td></tr>
                    ))}
                  </tbody>
                </table>{receb.items.length > 1000 && <p className="p-4 text-[13px] text-muted">Mostrando as 1.000 primeiras de {int(receb.items.length)} parcelas. Diminua o período para ver as demais.</p>}</div>
              )}
            </Bloco>
          )}
          {aba === 'impressao' && (
            <div className="space-y-4">
              <div className="no-print card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <p className="text-[14px] text-muted">Parcelas a receber e detalhamento de vendas de <b className="text-ink">{nomeBandeira}</b>, prontos para imprimir ou salvar em PDF.</p>
                <button className="btn-primary gap-2" onClick={() => window.print()}><Printer size={17} aria-hidden /> Imprimir</button>
              </div>
              <div className="card p-5">
                <h2 className="text-[20px] font-bold">Jund Aquece · Recebíveis de cartão</h2>
                <p className="text-[13px] text-muted">{nomeBandeira} · emitido em {dataBr(hoje)} · a receber de hoje em diante: {brl(resumo.aReceber)}</p>
                <h3 className="mt-5 text-[15px] font-bold">Parcelas a receber</h3>{tabelaParcelas}
                <h3 className="mt-6 text-[15px] font-bold">Detalhamento de vendas</h3>{tabelaVendas}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ═══════════════════════════ Simulação de adiantamentos ═══════════════════════════
function Simulacao({ bandeiras }: { bandeiras: Bandeira[] }) {
  const toast = useToast();
  const [f, setF] = useState({ data: hojeIso(), ate: somaMesesIso(hojeIso(), 3), taxaMensal: '1,99', brandId: '' });
  const [r, setR] = useState<{ parcelas: number; valor: number; desconto: number; liquido: number; custoEfetivo: number; taxaMensal: number; meses: { mes: string; rotulo: string; parcelas: number; valor: number; desconto: number; liquido: number }[] } | null>(null);
  const simular = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const taxa = Number(f.taxaMensal.replace(',', '.'));
    if (Number.isNaN(taxa)) return toast({ kind: 'err', title: 'Taxa inválida' });
    const q = new URLSearchParams({ data: f.data, ate: f.ate, taxaMensal: String(taxa) }); if (f.brandId) q.set('brandId', f.brandId);
    try { setR(await api.get<NonNullable<typeof r>>(`/cards/simulacao?${q}`)); } catch (err) { toast({ kind: 'err', title: 'Não foi possível simular', body: erro(err) }); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void simular(); }, []);

  return (
    <div className="space-y-4">
      <Bloco titulo="Simulação de adiantamentos" sub="Quanto entra na conta se as parcelas que vencem até a data limite forem antecipadas, e quanto isso custa.">
        <form onSubmit={simular} className="grid gap-3 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-[170px_170px_170px_minmax(0,1fr)_auto]">
          <Field label="Data do adiantamento"><Input type="date" required value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
          <Field label="Parcelas que vencem até"><Input type="date" required value={f.ate} onChange={(e) => setF({ ...f, ate: e.target.value })} /></Field>
          <Field label="Taxa de antecipação (% ao mês)"><Input required inputMode="decimal" value={f.taxaMensal} onChange={(e) => setF({ ...f, taxaMensal: e.target.value })} /></Field>
          <Field label="Bandeira"><Select value={f.brandId} onChange={(e) => setF({ ...f, brandId: e.target.value })}><option value="">Todas</option>{bandeiras.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
          <div className="flex items-end"><button className="btn-primary w-full" type="submit">Simular</button></div>
        </form>
      </Bloco>
      {r && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Numero rotulo="Valor a antecipar" valor={brl(r.valor)} sub={`${int(r.parcelas)} parcela(s)`} />
            <Numero rotulo="Custo do adiantamento" valor={brl(r.desconto)} sub={`${pct(r.custoEfetivo)} do valor`} tom="danger" />
            <Numero rotulo="Valor que entra" valor={brl(r.liquido)} />
            <Numero rotulo="Taxa usada" valor={`${pct(r.taxaMensal)} a.m.`} sub="proporcional aos dias até cada vencimento" />
          </div>
          <Bloco titulo="Por mês de vencimento">
            {r.meses.length === 0 ? <Empty title="Nenhuma parcela a antecipar neste período" /> : (
              <div className="overflow-x-auto"><table className="w-full border-collapse">
                <thead><tr className="border-b border-line"><th className="th">Mês</th><th className="th text-right">Parcelas</th><th className="th text-right">Valor</th><th className="th text-right">Custo</th><th className="th text-right">Valor que entra</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {r.meses.map((m) => <tr key={m.mes}><td className="td font-semibold">{m.rotulo}</td><td className="td text-right tnum">{int(m.parcelas)}</td><td className="td text-right tnum">{brl(m.valor)}</td><td className="td text-right tnum">{brl(m.desconto)}</td><td className="td text-right tnum">{brl(m.liquido)}</td></tr>)}
                  <tr className="border-t-2 border-ink font-bold"><td className="td">Total</td><td className="td text-right tnum">{int(r.parcelas)}</td><td className="td text-right tnum">{brl(r.valor)}</td><td className="td text-right tnum">{brl(r.desconto)}</td><td className="td text-right tnum">{brl(r.liquido)}</td></tr>
                </tbody>
              </table></div>
            )}
          </Bloco>
          <p className="text-[13px] text-muted">Cálculo: custo = valor da parcela × (taxa mensal ÷ 30) × dias entre a data do adiantamento e o vencimento. A adquirente pode cobrar de outro jeito (por exemplo, juros compostos ou tarifa fixa); confira com a taxa do seu contrato.</p>
        </>
      )}
    </div>
  );
}

// ═══════════════════════════ Dashboards ═══════════════════════════
function Barras({ dados, chave, cor = COR.serie, altura = 240, moeda = true, horizontal }: { dados: Record<string, string | number>[]; chave: string; cor?: string; altura?: number; moeda?: boolean; horizontal?: boolean }) {
  const fmt = (v: number) => (moeda ? milhar(v) : pct(v));
  return (
    <div style={{ height: altura }} className="w-full">
      <ResponsiveContainer>
        {horizontal ? (
          <BarChart data={dados} layout="vertical" margin={{ left: 8, right: 76, top: 4, bottom: 4 }}>
            <XAxis type="number" hide /><YAxis type="category" dataKey="nome" width={190} tick={eixo} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ fill: 'var(--x-hover)' }} contentStyle={dica} formatter={(v) => (moeda ? brl(Number(v)) : pct(Number(v)))} />
            <Bar dataKey={chave} name="Valor" fill={cor} radius={[0, 4, 4, 0]} barSize={18}><LabelList dataKey={chave} position="right" formatter={(v: number) => (moeda ? `R$\u00a0${fmt(v)}` : fmt(v))} style={{ fontSize: 12, fill: 'var(--x-tinta)' }} /></Bar>
          </BarChart>
        ) : (
          <BarChart data={dados} margin={{ left: 0, right: 8, top: 18, bottom: 0 }}>
            <CartesianGrid stroke="var(--x-grade)" vertical={false} /><XAxis dataKey="nome" tick={eixo} axisLine={false} tickLine={false} interval="preserveStartEnd" /><YAxis hide />
            <Tooltip cursor={{ fill: 'var(--x-hover)' }} contentStyle={dica} formatter={(v) => (moeda ? brl(Number(v)) : pct(Number(v)))} />
            <Bar dataKey={chave} name="Valor" fill={cor} radius={[4, 4, 0, 0]} maxBarSize={34}>{dados.length <= 14 && <LabelList dataKey={chave} position="top" formatter={fmt} style={{ fontSize: 11, fill: 'var(--x-tinta)' }} />}</Bar>
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

function Dashboards({ bandeiras }: { bandeiras: Bandeira[] }) {
  const [aba, setAba] = useState<'geral' | 'cartao' | 'recebimentos' | 'comparativo'>('geral');
  const geral = useResumo('');
  const [brandId, setBrandId] = useState('');
  const [a, setA] = useState(''); const [b, setB] = useState('');
  const filtrado = useResumo(aba === 'recebimentos' ? brandId : '');

  if (!geral) return <Spinner />;
  if (geral.totais.quantidade === 0) return <div className="card"><Empty title="Sem lançamentos ainda" body="Os dashboards aparecem assim que houver vendas lançadas." /></div>;

  const t = geral.totais;
  const top5 = geral.bandeiras.slice(0, 5).map((x) => ({ nome: x.name, valor: x.liquido }));
  const outras = geral.bandeiras.slice(5).reduce((s, x) => s + x.liquido, 0);
  if (outras > 0) top5.push({ nome: 'Outras bandeiras', valor: outras });

  const comLanc = bandeiras.filter((x) => geral.bandeiras.some((g) => g.brandId === x.id));
  const naOrdem = <T extends { brandId: string | null; tipos: { type: string }[] }>(x: T): T => {
    const ordem = bandeiras.find((y) => y.id === x.brandId)?.rates.map((r) => r.type) ?? [];
    const pos = (t: string) => { const i = ordem.indexOf(t); return i < 0 ? 99 : i; };
    return { ...x, tipos: [...x.tipos].sort((p, q) => pos(p.type) - pos(q.type)) };
  };
  const sel = naOrdem(geral.bandeiras.find((x) => x.brandId === (brandId || comLanc[0]?.id)) ?? geral.bandeiras[0]!);
  const ba = geral.bandeiras.find((x) => x.brandId === (a || comLanc[0]?.id)) ?? geral.bandeiras[0]!;
  const bb = geral.bandeiras.find((x) => x.brandId === (b || comLanc[1]?.id || comLanc[0]?.id)) ?? geral.bandeiras[Math.min(1, geral.bandeiras.length - 1)]!;
  const taxaDe = (x: typeof ba, type: string) => bandeiras.find((y) => y.id === x.brandId)?.rates.find((r) => r.type === type)?.feePercent ?? x.tipos.find((k) => k.type === type)?.taxaMedia ?? 0;
  const tiposDe = (x: typeof ba) => (bandeiras.find((y) => y.id === x.brandId)?.rates.map((r) => r.type) ?? x.tipos.map((k) => k.type));

  return (
    <div className="space-y-4">
      <Abas pequeno valor={aba} onChange={setAba} itens={[['geral', 'Análise geral'], ['cartao', 'Análise por cartão'], ['recebimentos', 'Análise de recebimentos'], ['comparativo', 'Comparativo de cartões']] as const} rotulo="Dashboards" />

      {aba === 'geral' && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <Numero rotulo="Valor total de vendas" valor={brl(t.bruto)} />
            <Numero rotulo="Valor líquido de vendas" valor={brl(t.liquido)} />
            <Numero rotulo="Valor total de taxas" valor={brl(t.taxas)} sub={`${pct(t.taxaMedia)} das vendas`} tom="danger" />
            <Numero rotulo="Quantidade de vendas" valor={int(t.quantidade)} />
            <Numero rotulo="Vendas com 1 parcela" valor={int(t.umaParcela)} />
            <Numero rotulo="Vendas com 2+ parcelas" valor={int(t.duasOuMais)} />
          </div>
          {(geral.canceladas.quantidade > 0 || geral.estornos.quantidade > 0) && (
            <p className="text-[14px] text-muted">Fora destes números: {int(geral.canceladas.quantidade)} compra(s) cancelada(s), {brl(geral.canceladas.valor)}, e {brl(geral.estornos.valor)} em estornos de {int(geral.estornos.quantidade)} venda(s).</p>
          )}
          <div className="grid gap-4 xl:grid-cols-2">
            <Bloco titulo="Top 5 · valor líquido por bandeira"><div className="px-3 pb-4"><Barras horizontal dados={top5} chave="valor" altura={Math.max(160, top5.length * 44)} /></div></Bloco>
            <Bloco titulo="Valores de vendas por quantidade de parcelas"><div className="px-3 pb-4"><Barras horizontal dados={geral.faixas.map((f) => ({ nome: f.rotulo, valor: f.bruto }))} chave="valor" altura={220} /></div></Bloco>
          </div>
        </>
      )}

      {aba === 'cartao' && (
        <>
          <FiltroBandeira semTodos bandeiras={comLanc} valor={sel.brandId ?? ''} onChange={setBrandId} rotulo="Selecione uma bandeira" />
          <div className="grid gap-4 sm:grid-cols-3">
            <Numero rotulo="Valor total de vendas" valor={brl(sel.bruto)} sub={`${pct(sel.pctBruto)} do total`} />
            <Numero rotulo="Valor líquido total" valor={brl(sel.liquido)} sub={`${pct(sel.pctLiquido)} do total`} />
            <Numero rotulo="Valor total de taxas" valor={brl(sel.taxas)} sub={`${pct(sel.pctTaxas)} do total`} tom="danger" />
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Bloco titulo="Valor líquido por tipo de cartão" sub="Participação de cada tipo no líquido desta bandeira">
              <div className="h-[280px] px-3 pb-3">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={sel.tipos.map((k) => ({ name: `${k.type} · ${sel.liquido > 0 ? Math.round((k.liquido / sel.liquido) * 100) : 0}%`, value: k.liquido }))} dataKey="value" nameKey="name" innerRadius={62} outerRadius={100} paddingAngle={2} stroke="var(--x-sup)" strokeWidth={2}>
                      {sel.tipos.map((k, i) => <Cell key={k.type} fill={CORES_TIPO[Math.min(i, CORES_TIPO.length - 1)]} />)}
                    </Pie>
                    <Tooltip contentStyle={dica} formatter={(v) => brl(Number(v))} /><Legend wrapperStyle={{ fontSize: 13 }} formatter={(v) => <span style={{ color: 'var(--x-tinta)' }}>{v}</span>} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </Bloco>
            <Bloco titulo="Taxas por tipo de uso" sub="Taxa de administração cadastrada"><div className="px-3 pb-4"><Barras moeda={false} dados={tiposDe(sel).map((type) => ({ nome: type, valor: taxaDe(sel, type) }))} chave="valor" altura={260} /></div></Bloco>
          </div>
        </>
      )}

      {aba === 'recebimentos' && (
        <>
          <FiltroBandeira bandeiras={bandeiras} valor={brandId} onChange={setBrandId} rotulo="Selecione uma bandeira" />
          {!filtrado ? <Spinner /> : (
            <>
              <Bloco titulo="Detalhamento de vendas" sub="Valor das vendas lançadas em cada mês"><div className="px-3 pb-4"><Barras dados={filtrado.meses.map((m) => ({ nome: m.rotulo, valor: m.vendas }))} chave="valor" cor={COR.a} /></div></Bloco>
              <Bloco titulo="Detalhamento de parcelas a receber" sub="Valor das parcelas que caem em cada mês"><div className="px-3 pb-4"><Barras dados={filtrado.meses.map((m) => ({ nome: m.rotulo, valor: m.recebimentos }))} chave="valor" cor={COR.d} /></div></Bloco>
              <TabelaAcessivel titulo="Ver os números em tabela" linhas={filtrado.meses.map((m) => [m.rotulo, brl(m.vendas), brl(m.recebimentos)])} colunas={['Mês', 'Vendas', 'Parcelas a receber']} />
            </>
          )}
        </>
      )}

      {aba === 'comparativo' && (
        <>
          <div className="flex flex-wrap gap-4">
            <FiltroBandeira semTodos bandeiras={comLanc} valor={ba.brandId ?? ''} onChange={setA} rotulo="Primeira bandeira" />
            <FiltroBandeira semTodos bandeiras={comLanc} valor={bb.brandId ?? ''} onChange={setB} rotulo="Segunda bandeira" />
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Bloco>
              <table className="w-full border-collapse">
                <thead><tr className="border-b border-line"><th className="th" /><th className="th text-right"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COR.a }} aria-hidden />{ba.name}</th><th className="th text-right"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COR.c }} aria-hidden />{bb.name}</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {([['Quantidade de vendas', int(ba.quantidade), int(bb.quantidade)], ['Valor total de vendas', brl(ba.bruto), brl(bb.bruto)], ['Valor líquido de vendas', brl(ba.liquido), brl(bb.liquido)], ['Valor das taxas', brl(ba.taxas), brl(bb.taxas)], ['Taxa média paga', pct(ba.taxaMedia), pct(bb.taxaMedia)]] as const).map(([rot, x, y]) => (
                    <tr key={rot}><td className="td font-semibold">{rot}</td><td className="td text-right font-bold tnum">{x}</td><td className="td text-right font-bold tnum">{y}</td></tr>
                  ))}
                </tbody>
              </table>
            </Bloco>
            <Bloco titulo="Valores de vendas por quantidade de parcelas">
              <div className="h-[260px] px-3 pb-3">
                <ResponsiveContainer>
                  <BarChart data={ba.faixas.map((f, i) => ({ nome: f.rotulo, a: f.bruto, b: bb.faixas[i]?.bruto ?? 0 }))} margin={{ top: 18, right: 8 }} barGap={2}>
                    <CartesianGrid stroke="var(--x-grade)" vertical={false} /><XAxis dataKey="nome" tick={eixo} axisLine={false} tickLine={false} /><YAxis hide />
                    <Tooltip cursor={{ fill: 'var(--x-hover)' }} contentStyle={dica} formatter={(v) => brl(Number(v))} /><Legend wrapperStyle={{ fontSize: 13 }} formatter={(v) => <span style={{ color: 'var(--x-tinta)' }}>{v}</span>} />
                    <Bar dataKey="a" name={ba.name} fill={COR.a} radius={[4, 4, 0, 0]} maxBarSize={34}><LabelList dataKey="a" position="top" formatter={milhar} style={{ fontSize: 11, fill: 'var(--x-tinta)' }} /></Bar>
                    <Bar dataKey="b" name={bb.name} fill={COR.c} radius={[4, 4, 0, 0]} maxBarSize={34}><LabelList dataKey="b" position="top" formatter={milhar} style={{ fontSize: 11, fill: 'var(--x-tinta)' }} /></Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Bloco>
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Bloco titulo={`Taxas · ${ba.name}`}><div className="px-3 pb-4"><Barras moeda={false} cor={COR.a} dados={tiposDe(ba).map((type) => ({ nome: type, valor: taxaDe(ba, type) }))} chave="valor" altura={220} /></div></Bloco>
            <Bloco titulo={`Taxas · ${bb.name}`}><div className="px-3 pb-4"><Barras moeda={false} cor={COR.c} dados={tiposDe(bb).map((type) => ({ nome: type, valor: taxaDe(bb, type) }))} chave="valor" altura={220} /></div></Bloco>
          </div>
        </>
      )}
    </div>
  );
}

/** Os mesmos números do gráfico em tabela — para leitor de tela e para conferir valores. */
function TabelaAcessivel({ titulo, colunas, linhas }: { titulo: string; colunas: string[]; linhas: string[][] }) {
  return (
    <details className="card px-5 py-3">
      <summary className="cursor-pointer text-[14px] font-semibold">{titulo}</summary>
      <div className="mt-2 overflow-x-auto"><table className="w-full border-collapse">
        <thead><tr className="border-b border-line">{colunas.map((c, i) => <th key={c} className={cx('th', i > 0 && 'text-right')}>{c}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">{linhas.map((l) => <tr key={l[0]}>{l.map((c, i) => <td key={i} className={cx('td', i > 0 && 'text-right tnum')}>{c}</td>)}</tr>)}</tbody>
      </table></div>
    </details>
  );
}
