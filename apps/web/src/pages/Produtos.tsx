import { useEffect, useState } from 'react';
import { BookOpen, Fingerprint, ImagePlus, Package, Plus, Ruler, Search, Tags, Trash2, Upload } from 'lucide-react';
import { api, ApiError, type Categoria, type Product, type TipoItem, type Warehouse } from '../lib/api';
import { Badge, brl, Card, Empty, Field, Input, Modal, qty, Select, Spinner, Table, useToast } from '../lib/ui';
import { useAuth } from '../App';
import { comprimirImagem } from '../lib/imagem';

export default function Produtos() {
  const [items, setItems] = useState<Product[]>([]);
  const [cats, setCats] = useState<Categoria[]>([]);
  const [depositos, setDepositos] = useState<Warehouse[]>([]);
  /** Foto no cadastro: undefined = não mexeu; string = foto nova; null = remover. */
  const [foto, setFoto] = useState<string | null | undefined>(undefined);
  const [fotoAtual, setFotoAtual] = useState<string | null>(null);
  const [descricao, setDescricao] = useState('');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState<'novo' | 'lote' | 'categorias' | null>(null);
  const [editing, setEditing] = useState<Product | null>(null);
  const [carregandoTabelas, setCarregandoTabelas] = useState(false);
  const [aplicandoEmbalagens, setAplicandoEmbalagens] = useState(false);
  const [gerandoIds, setGerandoIds] = useState(false);
  const [tipoEmbalagem, setTipoEmbalagem] = useState<string>('');
  /** Produto a remover (confirmação) e se a lista mostra os removidos. */
  const [removendo, setRemovendo] = useState<Product | null>(null);
  const [verRemovidos, setVerRemovidos] = useState(false);
  const toast = useToast();
  const { pode } = useAuth();
  const podeCadastrar = pode('GERENCIAR_CADASTROS');
  /** Alterar, desativar ou excluir produto existente é permissão própria (só a Daniele, por padrão). */
  const podeEditar = pode('EDITAR_PRODUTOS');
  /** Filtro efetivos × temporários e as duas contagens do catálogo ativo. */
  const [filtroTemp, setFiltroTemp] = useState<'todos' | 'efetivos' | 'temporarios'>('todos');
  const [contagem, setContagem] = useState<{ efetivos: number; temporarios: number } | null>(null);

  /**
   * Carrega/atualiza as tabelas de preço dos fornecedores (SOLIS, SYLLENT,
   * INOVA, THOLZ e a SODRAMAR 2015/2016, desatualizada) como produtos sob
   * encomenda, com preço parcelado e à vista. Pode rodar quantas vezes quiser:
   * atualiza o que já existe e não mexe em estoque.
   */
  /**
   * ID único / master data: PREFIXO-DA-CATEGORIA + sequencial (TUB-00012)
   * para todo produto que ainda não tem; o código antigo fica guardado e
   * continua achável na busca. Pode rodar quantas vezes quiser.
   */
  const gerarIdsUnicos = async () => {
    if (!window.confirm('Gerar ID único para todos os produtos que ainda não têm? O código atual fica guardado como "código antigo" e continua funcionando na busca.')) return;
    setGerandoIds(true);
    try {
      const r = await api.post<{ gerados: number; mantidos: number; total: number; porPrefixo: Record<string, number> }>('/products/gerar-ids-unicos');
      const detalhe = Object.entries(r.porPrefixo).map(([p, n]) => `${p}: ${n}`).join(' · ');
      toast({ kind: 'ok', title: `${r.gerados} ID(s) gerado(s), ${r.mantidos} já tinham`, body: detalhe || undefined });
      void load(search);
    } catch (err) {
      toast({ kind: 'err', title: 'Não foi possível gerar os IDs', body: err instanceof ApiError ? err.message : undefined });
    } finally { setGerandoIds(false); }
  };

  /**
   * Barra × metro: aplica as famílias padrão (tubo de cobre 5 m, aquatherm
   * 3 m, marrom 6 m, condulete 3 m, PPR 3 m, Elumaflex rolo 2 m) nos tubos
   * que ainda não têm embalagem. Não sobrescreve o que já foi cadastrado.
   */
  const aplicarEmbalagensPadrao = async () => {
    setAplicandoEmbalagens(true);
    try {
      const r = await api.post<{ total: number; aplicados: Record<string, number> }>('/products/aplicar-embalagens-padrao');
      const detalhe = Object.entries(r.aplicados).map(([f, n]) => `${f}: ${n}`).join(' · ');
      toast({ kind: 'ok', title: r.total ? `${r.total} produto(s) com embalagem definida` : 'Nenhum produto novo para aplicar', body: detalhe || 'Tubos já cadastrados como barra/rolo não foram tocados.' });
      void load(search);
    } catch (err) {
      toast({ kind: 'err', title: 'Não foi possível aplicar', body: err instanceof ApiError ? err.message : undefined });
    } finally { setAplicandoEmbalagens(false); }
  };

  const carregarTabelasFornecedores = async () => {
    setCarregandoTabelas(true);
    try {
      const r = await api.post<{ criados: number; atualizados: number; total: number; tabelas: string[] }>('/products/seed-tabelas-fornecedores');
      toast({
        kind: 'ok',
        title: `${r.total} produtos das tabelas de fornecedores`,
        body: `${r.criados} novo(s), ${r.atualizados} atualizado(s) — ${r.tabelas.length} tabela(s).`,
      });
      void load(search);
    } catch (err) {
      toast({ kind: 'err', title: 'Não foi possível carregar as tabelas', body: err instanceof ApiError ? err.message : undefined });
    } finally { setCarregandoTabelas(false); }
  };

  const load = async (q = '') => {
    setLoading(true);
    const temp = filtroTemp === 'todos' ? '' : `&temporary=${filtroTemp === 'temporarios'}`;
    const res = await api.get<{ items: Product[]; contagem?: { efetivos: number; temporarios: number } }>(`/products?take=200${verRemovidos ? '' : '&active=true'}${temp}${q ? `&search=${encodeURIComponent(q)}` : ''}`);
    setItems(res.items);
    if (res.contagem) setContagem(res.contagem);
    setLoading(false);
  };

  useEffect(() => {
    void load();
    api.get<Categoria[]>('/categories').then(setCats);
    api.get<Warehouse[]>('/warehouses').then((w) => setDepositos(w.filter((x) => x.active)));
  }, []);

  /** Peça × equipamento por categoria — é o filtro do relatório de compras. */
  const mudarTipoCategoria = async (c: Categoria, kind: TipoItem) => {
    try {
      await api.patch(`/categories/${c.id}`, { kind });
      setCats((lista) => lista.map((x) => (x.id === c.id ? { ...x, kind } : x)));
    } catch (err) {
      toast({ kind: 'err', title: 'Não foi possível alterar a categoria', body: err instanceof ApiError ? err.message : undefined });
    }
  };

  useEffect(() => {
    const t = setTimeout(() => void load(search), 320);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, verRemovidos, filtroTemp]);

  /** Exclui o produto de vez (saldo e histórico de movimentos juntos). */
  const remover = async () => {
    if (!removendo) return;
    try {
      await api.del(`/products/${removendo.id}`);
      toast({ kind: 'ok', title: 'Produto excluído', body: removendo.name });
    } catch (err) {
      // Produto já vendido no balcão: o servidor desativa em vez de apagar e explica.
      toast({ kind: 'err', title: 'Não foi possível excluir', body: err instanceof ApiError ? err.message : undefined });
    }
    setRemovendo(null); setModal(null); setEditing(null);
    void load(search);
  };

  const reativar = async (p: Product) => {
    try {
      await api.patch(`/products/${p.id}`, { active: true });
      toast({ kind: 'ok', title: 'Produto reativado', body: p.name });
      setModal(null); setEditing(null); void load(search);
    } catch (err) {
      toast({ kind: 'err', title: 'Não foi possível reativar', body: err instanceof ApiError ? err.message : undefined });
    }
  };

  const carregarFotos = async () => {
    try {
      const r = await api.post<{ criados: string[]; comFotoNova: string[]; jaTinham: string[]; comDescricaoNova: string[]; semDescricao: string[] }>('/products/carregar-fotos-equipamentos', {});
      const mudou = r.criados.length + r.comFotoNova.length + r.comDescricaoNova.length;
      toast({
        kind: 'ok',
        title: mudou ? 'Fotos e descrições dos equipamentos carregadas' : 'Fotos e descrições já estavam carregadas',
        body: `${r.comFotoNova.length + r.criados.length} foto(s) nova(s) · ${r.comDescricaoNova.length} descrição(ões) nova(s) · ${r.criados.length} equipamento(s) criado(s)${r.semDescricao.length ? ` · ainda sem descrição: ${r.semDescricao.length}` : ''}.`,
      });
      void load(search);
    } catch (err) { toast({ kind: 'err', title: 'Não foi possível carregar as fotos', body: err instanceof ApiError ? err.message : undefined }); }
  };

  const abrirEdicao = (p: Product | null) => {
    setEditing(p); setTipoEmbalagem(p?.packType ?? ''); setFoto(undefined); setFotoAtual(null); setDescricao(p?.description ?? ''); setModal('novo');
    if (p?.temImagem) api.get<{ imageUrl: string | null }>(`/products/${p.id}/imagem`).then((r) => setFotoAtual(r.imageUrl)).catch(() => {});
  };
  const escolherFoto = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    try { setFoto(await comprimirImagem(arquivo, { maxLargura: 640, qualidade: 0.8 })); }
    catch { toast({ kind: 'err', title: 'Não foi possível ler essa imagem', body: 'Use um arquivo JPG, PNG ou WebP.' }); }
  };
  const fotoMostrada = foto === undefined ? fotoAtual : foto;

  const salvar = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const f: Record<string, unknown> = Object.fromEntries(fd);
    // Campos opcionais de tabela: vazio vira nulo (não zero); checkbox vira booleano.
    f.cashPrice = String(fd.get('cashPrice') ?? '').trim() === '' ? null : Number(fd.get('cashPrice'));
    f.onDemand = fd.get('onDemand') === 'on';
    f.temporary = fd.get('temporary') === 'on';
    if (foto !== undefined) f.imageUrl = foto;
    f.description = descricao.trim();
    // Barra × metro: sem tipo, limpa o comprimento também.
    f.packType = String(fd.get('packType') ?? '') || null;
    f.packLength = f.packType && String(fd.get('packLength') ?? '').trim() !== '' ? Number(fd.get('packLength')) : null;
    for (const k of ['installmentTerms', 'priceTable', 'supplierCode']) if (!String(f[k] ?? '').trim()) f[k] = null;
    try {
      if (editing) await api.patch(`/products/${editing.id}`, f);
      else await api.post('/products', f);
      toast({ kind: 'ok', title: editing ? 'Produto atualizado' : 'Produto cadastrado', body: String(f.name ?? '') });
      setModal(null);
      setEditing(null);
      void load(search);
    } catch (err) {
      toast({ kind: 'err', title: 'Não foi possível salvar', body: err instanceof ApiError ? err.message : undefined });
    }
  };

  const importarLote = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const raw = String(new FormData(e.currentTarget).get('csv') ?? '');
    const linhas = raw.split('\n').map((l) => l.trim()).filter(Boolean);
    const parsed = linhas.map((l) => {
      const [sku, name, barcode, unit, costPrice, salePrice, minStock] = l.split(/[;,\t]/).map((s) => s?.trim());
      return { sku, name, barcode, unit: unit || 'UN', costPrice: Number(costPrice || 0), salePrice: Number(salePrice || 0), minStock: Number(minStock || 0) };
    }).filter((p) => p.sku && p.name);

    if (!parsed.length) return toast({ kind: 'err', title: 'Nenhuma linha válida encontrada' });
    try {
      const r = await api.post<{ criados: number; atualizados: number }>('/products/bulk', { items: parsed });
      toast({ kind: 'ok', title: 'Importação concluída', body: `${r.criados} criado(s), ${r.atualizados} atualizado(s)` });
      setModal(null);
      void load();
    } catch (err) {
      toast({ kind: 'err', title: 'Falha na importação', body: err instanceof ApiError ? err.message : undefined });
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[30px] font-bold">Produtos</h1>
          <p className="mt-1 text-muted">Catálogo e saldo dos depósitos num lugar só.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {podeCadastrar && (
            <button onClick={() => setModal('categorias')} className="btn-ghost btn-sm gap-2" title="Diz o que é peça e o que é equipamento (filtro do relatório de compras) e o prefixo do ID único">
              <Tags size={15} /> Categorias
            </button>
          )}
          {podeCadastrar && (
            <button onClick={() => setModal('lote')} className="btn-ghost btn-sm gap-2">
              <Upload size={15} /> Importar lista
            </button>
          )}
          {podeCadastrar && (
            <button id="btn-novo-produto" onClick={() => { abrirEdicao(null); }} className="btn-primary btn-sm gap-2">
              <Plus size={16} /> Novo produto
            </button>
          )}
        </div>
      </header>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" size={17} aria-hidden />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por qualquer palavra do produto"
          className="field h-12 pl-10"
          aria-label="Buscar produtos"
        />
      </div>
      <div className="-mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
        <div role="radiogroup" aria-label="Filtrar itens efetivos ou temporários" className="flex gap-1.5">
          {([
            ['todos', 'Todos', contagem ? contagem.efetivos + contagem.temporarios : null],
            ['efetivos', 'Itens efetivos', contagem?.efetivos ?? null],
            ['temporarios', 'Temporários', contagem?.temporarios ?? null],
          ] as const).map(([valor, rotulo, n]) => (
            <button key={valor} type="button" role="radio" aria-checked={filtroTemp === valor} onClick={() => setFiltroTemp(valor)}
              className={filtroTemp === valor ? 'chip bg-ink text-surface' : 'chip bg-line/60 text-muted hover:text-ink'}>
              {rotulo}{n != null && <b className="tnum">{n}</b>}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" checked={verRemovidos} onChange={(e) => setVerRemovidos(e.target.checked)} className="h-4 w-4" />
          Mostrar produtos desativados
        </label>
        {!podeEditar && <p className="text-[13px] text-muted">Alterar ou excluir produto é restrito a quem tem a permissão "Editar e excluir produtos".</p>}
      </div>

      <Card>
        {loading ? (
          <Spinner />
        ) : (
          <Table
            rows={items}
            keyOf={(r) => r.id}
            empty={<Empty icon={<Package size={24} />} title="Nenhum produto cadastrado" body="Cadastre o primeiro produto para começar a movimentar o estoque." action={<button onClick={() => setModal('novo')} className="btn-primary btn-sm mt-2 gap-2"><Plus size={15} /> Cadastrar produto</button>} />}
            columns={[
              { key: 'cod', header: 'Código', render: (p) => <span className="text-muted">{p.sku}</span> },
              { key: 'n', header: 'Produto', render: (p) => {
                const sub = [p.size, p.packType && p.packLength ? `${p.packType === 'ROLO' ? 'rolo' : 'barra'} de ${qty(p.packLength)} m` : null, p.legacySku ? `antes ${p.legacySku}` : null].filter(Boolean).join(', ');
                return (
                  <div className="whitespace-normal">
                    <p className="font-bold">{p.name}</p>
                    {sub && <p className="text-[13px] text-muted">{sub}</p>}
                  </div>
                );
              } },
              { key: 'c', header: 'Categoria', render: (p) => p.category?.name ?? <span className="text-muted">—</span> },
              // Um saldo por depósito, lado a lado (antes: total + etiquetas por depósito).
              ...depositos.map((w) => ({
                key: `w-${w.id}`, header: `No ${w.name.replace(/^Dep[óo]sito\s*\d*\s*[·,-]?\s*/i, '') || w.name}`,
                render: (p: Product) => {
                  const q = p.stockByWarehouse?.find((x) => x.warehouseId === w.id)?.quantity ?? 0;
                  const unidade = p.packType ? (p.packType === 'ROLO' ? (q === 1 ? 'rolo' : 'rolos') : (q === 1 ? 'barra' : 'barras')) : '';
                  const emAlerta = p.minStock > 0 && (p.totalStock ?? 0) <= p.minStock * 0.5 && !p.temporary;
                  return <span className={q <= 0 && emAlerta ? 'font-semibold text-danger' : ''}>{qty(q)}{unidade ? ` ${unidade}` : ''}</span>;
                },
              })),
              // O regulador de compra: a quantidade cheia que deve haver (não os 50% que disparam o alerta).
              { key: 'sug', header: 'Estoque sugerido', align: 'right', render: (p) => {
                if (p.temporary) return <span className="text-muted" title="Item temporário não entra na lista de compra">—</span>;
                if (!(p.minStock > 0)) return <span className="text-muted">não definido</span>;
                const unidade = p.packType ? (p.packType === 'ROLO' ? (p.minStock === 1 ? 'rolo' : 'rolos') : (p.minStock === 1 ? 'barra' : 'barras')) : '';
                return <b className="tnum">{qty(p.minStock)}{unidade ? ` ${unidade}` : ''}</b>;
              } },
              { key: 'v', header: 'Preço', align: 'right', render: (p) => (
                <div>
                  <span className="tnum">{brl(p.salePrice)}</span>
                  {p.cashPrice != null && p.cashPrice !== p.salePrice && (
                    <span className="block text-[11.5px] text-faint tnum">à vista {brl(p.cashPrice)}</span>
                  )}
                </div>
              ) },
              { key: 'e', header: '', render: (p) => (
                <div className="flex flex-wrap gap-1.5">
                  {p.temImagem && <Badge tone="neutral">com foto</Badge>}
                  {p.temporary && <Badge tone="info">temporário</Badge>}
                  {p.onDemand && <Badge tone="warn">sob encomenda</Badge>}
                  {!p.active && <Badge tone="warn">inativo</Badge>}
                </div>
              ) },
              ...(podeEditar ? [{ key: 'a', header: '', align: 'right' as const, render: (p: Product) => (
                <button onClick={() => { abrirEdicao(p); }} className="min-h-[36px] text-[14px] underline hover:text-brand" aria-label={`Editar ${p.name}`}>Editar</button>
              ) }] : []),
            ]}
          />
        )}
      </Card>

      {podeEditar && (
        <div className="card flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div>
            <p className="font-bold">Manutenção do catálogo</p>
            <p className="text-[13px] text-muted">Ações de carga, usadas de vez em quando.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
            <button onClick={() => void gerarIdsUnicos()} disabled={gerandoIds} className="btn-ghost gap-2" title="Prefixo da categoria + sequencial (TUB-00012) para quem ainda não tem; o código antigo fica guardado">
              <Fingerprint size={15} /> {gerandoIds ? 'Gerando…' : 'Gerar IDs únicos'}
            </button>
          )}
            {(
            <button onClick={() => void aplicarEmbalagensPadrao()} disabled={aplicandoEmbalagens} className="btn-ghost gap-2" title="Tubo de cobre 5 m, aquatherm 3 m, marrom 6 m, condulete 3 m, PPR 3 m, Elumaflex rolo 2 m — só nos tubos ainda sem embalagem">
              <Ruler size={15} /> {aplicandoEmbalagens ? 'Aplicando…' : 'Aplicar barras padrão'}
            </button>
          )}
            <button onClick={() => void carregarFotos()} className="btn-ghost gap-2" title="Põe a foto nos equipamentos (boilers, coletores, aquecedores, trocadores, bombas) para o /peça da proposta">
              <ImagePlus size={15} /> Carregar fotos e descrições dos equipamentos
            </button>
            {(
            <button onClick={() => void carregarTabelasFornecedores()} disabled={carregandoTabelas} className="btn-ghost gap-2" title="SOLIS, SYLLENT, INOVA, THOLZ (e SODRAMAR 2015/2016, desatualizada): cria ou atualiza os produtos com preço parcelado e à vista">
              <BookOpen size={15} /> {carregandoTabelas ? 'Carregando…' : 'Carregar tabelas de fornecedores'}
            </button>
          )}
          </div>
        </div>
      )}

      <Modal open={modal === 'novo'} onClose={() => { setModal(null); setEditing(null); }} title={editing ? 'Editar produto' : 'Novo produto'} wide>
        <form onSubmit={salvar} className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-line bg-raised p-3.5 text-[12.5px] leading-relaxed text-muted sm:col-span-2">
            Este estoque <b>não usa etiqueta nem código de barras</b>: o produto é encontrado pela
            descrição. Escreva o nome do jeito que a equipe fala no dia a dia — é por ele que a busca
            do balcão funciona. Código interno e código de barras são opcionais.
          </div>
          <Field label="Nome do produto" required hint="É por aqui que o operador acha o item">
            <Input name="name" required defaultValue={editing?.name} placeholder="Tubo marrom de 20 mm" />
          </Field>
          <Field label="Unidade" hint="UN, MT, PC, CX, KG, RL…"><Input name="unit" defaultValue={editing?.unit ?? 'UN'} placeholder="UN" /></Field>
          <Field label="Tamanho / bitola" hint='Ex.: 20 mm, 1/2", M, nº 40'>
            <Input name="size" defaultValue={(editing as any)?.size ?? ''} placeholder="20 mm" />
          </Field>
          <div className="grid grid-cols-[1fr_110px] gap-2">
            <Field label="Metragem" hint="Quando o item é vendido por medida">
              <Input name="measure" type="number" step="0.001" min="0" defaultValue={(editing as any)?.measure ?? ''} placeholder="2,5" />
            </Field>
            <Field label="Medida"><Input name="measureUnit" defaultValue={(editing as any)?.measureUnit ?? ''} placeholder="m" /></Field>
          </div>
          <Field label="Embalagem (barra × metro)" hint="Para tubos e rolos vendidos também em metros">
            <Select name="packType" value={tipoEmbalagem} onChange={(e) => setTipoEmbalagem(e.target.value)}>
              <option value="">Não se aplica (contado por unidade)</option>
              <option value="BARRA">Barra</option>
              <option value="ROLO">Rolo</option>
            </Select>
          </Field>
          <Field label="Comprimento da peça (m)" hint="Cobre 5 · aquatherm/condulete/PPR 3 · marrom 6 · Elumaflex 2">
            <Input name="packLength" type="number" step="0.001" min="0.001" disabled={!tipoEmbalagem} required={!!tipoEmbalagem} defaultValue={editing?.packLength ?? ''} placeholder="5" />
          </Field>
          <Field label="Código interno (opcional)" hint="Em branco, o sistema gera">
            <Input name="sku" defaultValue={editing?.sku} placeholder="gerado automaticamente" />
          </Field>
          <Field label="Código de barras (opcional)" hint="Só se houver etiqueta"><Input name="barcode" defaultValue={editing?.barcode ?? ''} placeholder="—" /></Field>
          <Field label="Categoria">
            <Select name="categoryId" defaultValue={editing?.category?.id ?? ''}>
              <option value="">Sem categoria</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Custo unitário (R$)"><Input name="costPrice" type="number" step="0.0001" min="0" defaultValue={editing?.costPrice ?? 0} /></Field>
          <Field label="Preço de venda (R$)" hint="Nas tabelas de fornecedor é o preço parcelado"><Input name="salePrice" type="number" step="0.01" min="0" defaultValue={editing?.salePrice ?? 0} /></Field>
          <Field label="Preço à vista (R$)" hint="Em branco = não tem preço à vista próprio">
            <Input name="cashPrice" type="number" step="0.01" min="0" defaultValue={editing?.cashPrice ?? ''} placeholder="—" />
          </Field>
          <Field label="Condição do parcelado" hint='Ex.: "até 10x sem juros (Master/Visa)"'>
            <Input name="installmentTerms" defaultValue={editing?.installmentTerms ?? ''} placeholder="—" />
          </Field>
          <Field label="Tabela de preço / vigência" hint="De onde veio o preço">
            <Input name="priceTable" defaultValue={editing?.priceTable ?? ''} placeholder="SOLIS – Coletor solar – Julho/2026" />
          </Field>
          <Field label="Código no fornecedor" hint="Modelo / referência do fabricante">
            <Input name="supplierCode" defaultValue={editing?.supplierCode ?? ''} placeholder="—" />
          </Field>
          <label className="flex items-center gap-2 text-[13px] text-ink sm:col-span-2">
            <input type="checkbox" name="onDemand" defaultChecked={editing?.onDemand ?? false} className="h-4 w-4" />
            <span><b>Vendido sob encomenda</b> — entra na proposta mesmo sem saldo em estoque (itens de tabela de fornecedor).</span>
          </label>
          <div className="flex flex-wrap items-start gap-4 sm:col-span-2">
            <div className="grid h-[104px] w-[104px] shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-white">
              {fotoMostrada ? <img src={fotoMostrada} alt="Foto atual do produto" className="h-full w-full object-contain" /> : <span className="px-2 text-center text-[12.5px] text-muted">sem foto</span>}
            </div>
            <div className="min-w-[220px] flex-1">
              <span className="label">Foto do produto</span>
              <p className="mb-2 text-[13px] text-muted">Aparece ao lado do item quando você digita /peça na proposta e vai junto para a proposta.</p>
              <div className="flex flex-wrap gap-2">
                <label className="btn-ghost btn-sm cursor-pointer">
                  {fotoMostrada ? 'Trocar foto' : 'Escolher foto'}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { void escolherFoto(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                {fotoMostrada && <button type="button" className="btn-ghost btn-sm text-danger" onClick={() => setFoto(null)}>Remover foto</button>}
              </div>
            </div>
          </div>
          <div className="sm:col-span-2">
            <Field label="Descrição para a proposta" hint="Opcional. Quando preenchida, é este texto que o /peça insere na proposta (no lugar do nome)">
              <textarea value={descricao} onChange={(e) => setDescricao(e.target.value)} rows={3} maxLength={2000} className="field h-auto py-2.5 text-[14px]" />
            </Field>
          </div>
          <label className="flex items-start gap-2 text-[13px] text-ink sm:col-span-2">
            <input type="checkbox" name="temporary" defaultChecked={editing?.temporary ?? false} className="mt-0.5 h-4 w-4" />
            <span><b>Item temporário</b> — está no estoque só de passagem. Não entra na contagem de itens efetivos nem na lista de compra; aparece na contagem de temporários.</span>
          </label>
          <Field label="Estoque sugerido" hint="Quantidade que deve haver; em 50% dela dispara a compra">
            <Input name="minStock" type="number" step="0.001" min="0" defaultValue={editing?.minStock ?? 0} />
          </Field>
          <div className="flex items-end justify-end gap-2 sm:col-span-2">
            {editing && podeEditar && (
              <div className="mr-auto flex gap-2">
                <button type="button" onClick={() => setRemovendo(editing)} className="btn-ghost gap-1.5 text-danger hover:text-danger"><Trash2 size={15} /> Excluir do sistema</button>
                {!editing.active && <button type="button" onClick={() => reativar(editing)} className="btn-ghost">Reativar</button>}
              </div>
            )}
            <button type="button" onClick={() => { setModal(null); setEditing(null); }} className="btn-ghost">Cancelar</button>
            <button type="submit" className="btn-primary">{editing ? 'Salvar alterações' : 'Cadastrar produto'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!removendo} onClose={() => setRemovendo(null)} title="Excluir produto do sistema">
        {removendo && (
          <div className="space-y-4">
            <p className="text-[14px] leading-relaxed text-muted">
              <strong className="text-ink">{removendo.name}</strong> será <strong className="text-danger">apagado de vez</strong>, junto com o
              saldo{(removendo.totalStock ?? 0) > 0 ? <> (<strong className="text-ink">{qty(removendo.totalStock ?? 0)}</strong> hoje)</> : ''} e o
              histórico de entradas, saídas e transferências dele. Não dá para desfazer. Nas propostas antigas o item continua com a descrição,
              só sem o vínculo com o estoque. Se o produto já foi vendido no balcão, ele é apenas desativado.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRemovendo(null)} className="btn-ghost">Cancelar</button>
              <button type="button" onClick={remover} className="btn-danger">Excluir de vez</button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={modal === 'categorias'} onClose={() => setModal(null)} title="Categorias — peça ou equipamento" wide>
        <p className="mb-4 text-[13.5px] leading-relaxed text-muted">
          O relatório de compras filtra <b className="text-ink">Peças</b> (tubos, conexões, registros…) e <b className="text-ink">Equipamentos</b> (boilers, bombas, placas, aquecedores…) pela categoria do produto.
          A classificação inicial foi feita pelo nome; corrija aqui o que estiver errado. Produto sem categoria é classificado pelo próprio nome.
        </p>
        {cats.length === 0 ? <Empty title="Nenhuma categoria" body="As categorias nascem na importação das planilhas e das tabelas de fornecedor." /> : (
          <ul className="divide-y divide-line">
            {cats.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1 basis-[220px]">
                  <p className="text-[14px] font-medium">{c.name}</p>
                  <p className="font-mono text-[11.5px] text-faint">{c.codePrefix ? `${c.codePrefix}-… · ` : ''}{c.produtos} produto(s)</p>
                </div>
                <div role="radiogroup" aria-label={`Tipo da categoria ${c.name}`} className="flex gap-1">
                  {(['PECA', 'EQUIPAMENTO'] as TipoItem[]).map((t) => (
                    <button key={t} role="radio" aria-checked={c.kind === t} onClick={() => c.kind !== t && void mudarTipoCategoria(c, t)}
                      className={c.kind === t ? 'chip bg-brand/15 text-brand' : 'chip bg-line/60 text-muted hover:text-ink'}>
                      {t === 'PECA' ? 'Peça' : 'Equipamento'}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>

      <Modal open={modal === 'lote'} onClose={() => setModal(null)} title="Importar lista de produtos" wide>
        <form onSubmit={importarLote} className="space-y-4">
          <p className="rounded-xl bg-raised p-3.5 text-[13px] leading-relaxed text-muted">
            Cole uma linha por produto, separando os campos por <b>ponto e vírgula</b>:
            <br />
            <code className="mt-1.5 block font-mono text-[12.5px] text-brand">
              SKU;Nome;CodigoBarras;Unidade;Custo;PrecoVenda;EstoqueMinimo
            </code>
          </p>
          <Field label="Lista de produtos" required>
            <textarea
              name="csv"
              required
              rows={10}
              className="field h-auto py-3 font-mono text-[13px]"
              placeholder={'SKU-9001;Palete Plástico;7891234567890;UN;120;219;10\nSKU-9002;Fita Crepe 48mm;;UN;3.5;8.9;50'}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModal(null)} className="btn-ghost">Cancelar</button>
            <button type="submit" className="btn-primary gap-2"><Upload size={16} /> Importar</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
