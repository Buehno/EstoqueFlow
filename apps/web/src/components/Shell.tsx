import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight, ChevronDown, ClipboardCheck, CreditCard, LayoutDashboard, Menu, Moon, Sun,
  FileText, Package, PackageMinus, PackagePlus, PlugZap, ScrollText, ShoppingBasket, ShoppingCart, TrendingUp,
  Users, Warehouse, X,
} from 'lucide-react';
import logo from '../assets/jund-aquece.png';
import { cx, useTheme } from '../lib/ui';
import { useAuth } from '../App';
import { api, type Capacidade } from '../lib/api';

type ItemNav = { to: string; label: string; icon: typeof ShoppingCart; end?: boolean; caps: Capacidade[] };

/**
 * Operação do dia a dia — é isso que o time usa o tempo todo. Cada item só
 * aparece para quem tem a capacidade (papel + liga/desliga por pessoa).
 */
export const NAV: ItemNav[] = [
  { to: '/app/pdv', label: 'Saída Balcão', icon: ShoppingCart, caps: ['VENDER_BALCAO'] },
  { to: '/app/propostas', label: 'Propostas', icon: FileText, caps: ['GERENCIAR_PROPOSTAS'] },
  { to: '/app/movimentacoes/entrada', label: 'Entrada', icon: PackagePlus, caps: ['MOVIMENTAR_ESTOQUE'] },
  { to: '/app/movimentacoes/saida', label: 'Saída', icon: PackageMinus, caps: ['MOVIMENTAR_ESTOQUE'] },
  { to: '/app/movimentacoes/transferencia', label: 'Transferência', icon: ArrowLeftRight, caps: ['MOVIMENTAR_ESTOQUE'] },
  { to: '/app/movimentacoes', end: true, label: 'Histórico', icon: ScrollText, caps: ['MOVIMENTAR_ESTOQUE', 'VER_RELATORIO_COMPLETO'] },
  { to: '/app/compras', label: 'Compras', icon: ShoppingBasket, caps: ['VER_ALERTAS', 'VER_RELATORIO_COMPLETO'] },
];

/** Cadastros e gestão — fora do caminho, mas a um clique. */
export const NAV_GESTAO: ItemNav[] = [
  { to: '/app/painel', label: 'Painel', icon: LayoutDashboard, caps: ['VER_RELATORIO_RESUMIDO', 'VER_RELATORIO_COMPLETO', 'VER_ALERTAS'] },
  { to: '/app/produtos', label: 'Produtos', icon: Package, caps: ['GERENCIAR_CADASTROS', 'EDITAR_PRODUTOS', 'MOVIMENTAR_ESTOQUE', 'GERENCIAR_PROPOSTAS'] },
  { to: '/app/depositos', label: 'Depósitos', icon: Warehouse, caps: ['MOVIMENTAR_ESTOQUE', 'GERENCIAR_INVENTARIO', 'VER_RELATORIO_COMPLETO'] },
  { to: '/app/inventario', label: 'Inventário', icon: ClipboardCheck, caps: ['GERENCIAR_INVENTARIO'] },
  { to: '/app/relatorios', label: 'Relatórios', icon: TrendingUp, caps: ['VER_RELATORIO_COMPLETO'] },
  { to: '/app/cartoes', label: 'Cartões', icon: CreditCard, caps: ['GERENCIAR_CARTOES'] },
  { to: '/app/integracoes', label: 'Configurações', icon: PlugZap, caps: ['GERENCIAR_REGRAS_ALERTA'] },
  { to: '/app/equipe', label: 'Equipe', icon: Users, caps: ['GERENCIAR_EQUIPE'] },
];

/** Primeira tela que a pessoa pode abrir — para o index e para quem cai numa rota proibida. */
export function primeiraRota(pode: (...caps: Capacidade[]) => boolean): string {
  const item = [...NAV, ...NAV_GESTAO].find((n) => pode(...n.caps));
  return item?.to ?? '/app/painel';
}

export default function Shell() {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const { me, logout, reload, pode } = useAuth();
  const { dark, toggle } = useTheme();
  const navVisivel = NAV.filter((n) => pode(...n.caps));
  const navGestaoVisivel = NAV_GESTAO.filter((n) => pode(...n.caps));
  // Abre "Cadastros e gestão" sozinho quando a tela atual é de lá.
  const emGestao = NAV_GESTAO.some((n) => loc.pathname.startsWith(n.to));
  const [gestao, setGestao] = useState(emGestao);
  const nav = useNavigate();

  const refazerTutorial = async () => {
    await api.patch('/auth/me/tutorial', { step: 0, done: false });
    await reload();
    nav('/app/pdv');
  };

  const itemClass = ({ isActive }: { isActive: boolean }) =>
    cx(
      'flex min-h-[44px] items-center gap-[11px] rounded-xl px-3 text-[14.5px] leading-tight transition-colors duration-150',
      isActive ? 'bg-brand font-bold text-brand-ink' : 'font-medium text-ink hover:bg-bg',
    );

  return (
    <div className="flex h-full">
      {/* ───── Menu lateral ───── */}
      <aside
        className={cx(
          'fixed inset-y-0 left-0 z-50 flex w-[264px] flex-col border-r border-line bg-surface transition-transform duration-200 lg:static lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex shrink-0 items-start px-6 pb-3 pt-5">
          <img src={logo} alt="Jund Aquece, Sistemas de Aquecimento" width={176} height={83} className="block h-[83px] w-[176px] rounded-lg bg-white" />
          <button onClick={() => setOpen(false)} className="ml-auto grid h-11 w-11 place-items-center rounded-xl text-muted lg:hidden" aria-label="Fechar menu">
            <X size={20} />
          </button>
        </div>

        <nav aria-label="Menu" className="flex-1 overflow-y-auto px-3 pb-3">
          <ul className="space-y-0.5">
            {navVisivel.map((n) => (
              <li key={n.to}>
                <NavLink to={n.to} end={n.end} onClick={() => setOpen(false)} className={itemClass}>
                  <n.icon size={20} strokeWidth={1.8} className="shrink-0" aria-hidden />
                  <span>{n.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>

          {navGestaoVisivel.length > 0 && (
          <div className="mt-2.5 border-t border-line">
            <button
              onClick={() => setGestao((g) => !g)}
              aria-expanded={gestao}
              className="flex min-h-[44px] w-full items-center gap-2 px-3 text-[13px] font-medium text-muted transition-colors hover:text-ink"
            >
              Cadastros e gestão
              <ChevronDown size={15} className={cx('ml-auto transition-transform duration-200', gestao && 'rotate-180')} aria-hidden />
            </button>
            {gestao && (
              <ul className="space-y-0.5">
                {navGestaoVisivel.map((n) => (
                  <li key={n.to}>
                    <NavLink to={n.to} end={n.end} onClick={() => setOpen(false)} className={itemClass}>
                      <n.icon size={20} strokeWidth={1.8} className="shrink-0" aria-hidden />
                      <span className="truncate">{n.label}</span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            )}
          </div>
          )}
        </nav>

        <div className="p-3">
          <div className="flex items-center gap-2.5 rounded-xl bg-bg px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-bold leading-tight">{me?.user.name}</p>
              <p className="truncate text-[12px] text-muted">{me?.user.roleLabel ?? me?.user.role}</p>
            </div>
            <button onClick={toggle} aria-pressed={dark} aria-label={dark ? 'Mudar para o modo claro' : 'Mudar para o modo escuro'} title={dark ? 'Modo claro' : 'Modo escuro'}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink hover:bg-surface">
              {dark ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
            </button>
            <button onClick={refazerTutorial} className="min-h-[32px] text-[14px] text-ink underline hover:text-brand">Tutorial</button>
            <button onClick={logout} className="min-h-[32px] text-[14px] text-ink underline hover:text-brand">Sair</button>
          </div>
        </div>
      </aside>

      {open && <div className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={() => setOpen(false)} aria-hidden />}

      {/* ───── Conteúdo ───── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Só no celular: a barra que abre o menu. No computador não há barra superior. */}
        <header className="no-print flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-3 lg:hidden">
          <button onClick={() => setOpen(true)} className="grid h-11 w-11 place-items-center rounded-xl text-ink" aria-label="Abrir menu">
            <Menu size={22} />
          </button>
          <img src={logo} alt="Jund Aquece" width={93} height={44} className="h-11 w-auto rounded-md bg-white" />
          <button onClick={toggle} aria-pressed={dark} aria-label={dark ? 'Mudar para o modo claro' : 'Mudar para o modo escuro'} className="ml-auto grid h-11 w-11 place-items-center rounded-xl text-ink">
            {dark ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />}
          </button>
        </header>

        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-6 lg:px-8 lg:pb-10 lg:pt-[26px]">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
