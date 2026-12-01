import { useState } from 'react';
import { Ban, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { brl, Field, Input, Modal, useToast } from '../lib/ui';

export interface PropostaAlvo {
  id: string; number: number; clientName: string; status: string; totalValue: number;
}

const num = (n: number) => `#${String(n).padStart(4, '0')}`;

/**
 * Cancelar e apagar uma proposta — os mesmos dois diálogos na lista, no quadro e
 * dentro da proposta.
 *  - Cancelar: a proposta continua no histórico (com o motivo), só sai da negociação. Dá para reativar.
 *  - Apagar: some de vez, com itens e linha do tempo. Não tem volta, por isso pede confirmação.
 */
export function useAcoesProposta(aoConcluir: (acao: 'cancelada' | 'reativada' | 'apagada', alvo: PropostaAlvo) => void) {
  const toast = useToast();
  const [cancelar, setCancelar] = useState<PropostaAlvo | null>(null);
  const [apagar, setApagar] = useState<PropostaAlvo | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const erro = (titulo: string, err: unknown) =>
    toast({ kind: 'err', title: titulo, body: err instanceof ApiError ? err.message : undefined });

  const confirmarCancelar = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!cancelar) return;
    const motivo = String(new FormData(e.currentTarget).get('motivo') ?? '').trim();
    setOcupado(true);
    try {
      await api.post(`/proposals/${cancelar.id}/status`, { status: 'CANCELADA', message: motivo || 'Proposta cancelada' });
      toast({ kind: 'ok', title: `Proposta ${num(cancelar.number)} cancelada`, body: 'Ela continua no histórico e pode ser reativada.' });
      const alvo = cancelar; setCancelar(null); aoConcluir('cancelada', alvo);
    } catch (err) { erro('Não foi possível cancelar', err); } finally { setOcupado(false); }
  };

  const confirmarApagar = async () => {
    if (!apagar) return;
    setOcupado(true);
    try {
      await api.del(`/proposals/${apagar.id}`);
      toast({ kind: 'ok', title: `Proposta ${num(apagar.number)} apagada` });
      const alvo = apagar; setApagar(null); aoConcluir('apagada', alvo);
    } catch (err) { erro('Não foi possível apagar', err); } finally { setOcupado(false); }
  };

  const reativar = async (alvo: PropostaAlvo) => {
    try {
      await api.post(`/proposals/${alvo.id}/status`, { status: 'RASCUNHO', message: 'Proposta reativada' });
      toast({ kind: 'ok', title: `Proposta ${num(alvo.number)} reativada`, body: 'Voltou para Rascunho.' });
      aoConcluir('reativada', alvo);
    } catch (err) { erro('Não foi possível reativar', err); }
  };

  const modais = (
    <>
      <Modal open={!!cancelar} onClose={() => setCancelar(null)} title={cancelar ? `Cancelar a proposta ${num(cancelar.number)}?` : ''}>
        {cancelar && (
          <form onSubmit={confirmarCancelar} className="space-y-4">
            <p className="text-[14px] text-muted">
              <b className="text-ink">{cancelar.clientName}</b> · {brl(cancelar.totalValue)}. A proposta sai da negociação e dos totais em aberto,
              mas continua guardada no histórico. Você pode reativar depois.
            </p>
            {cancelar.status === 'ACEITA' && (
              <p className="rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-[13px]">
                Esta proposta já estava <b>aceita</b>. Cancelar tira o valor do total ganho.
              </p>
            )}
            <Field label="Motivo" hint="Opcional. Fica na linha do tempo da proposta.">
              <Input name="motivo" maxLength={200} placeholder="Cliente desistiu / fechou com outro / proposta duplicada…" autoFocus />
            </Field>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCancelar(null)} className="btn-ghost">Voltar</button>
              <button type="submit" disabled={ocupado} className="btn-danger gap-1.5"><Ban size={16} /> {ocupado ? 'Cancelando…' : 'Cancelar proposta'}</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!apagar} onClose={() => setApagar(null)} title={apagar ? `Apagar a proposta ${num(apagar.number)}?` : ''}>
        {apagar && (
          <div className="space-y-4">
            <p className="text-[14px] text-muted">
              <b className="text-ink">{apagar.clientName}</b> · {brl(apagar.totalValue)}. A proposta some de vez, com os itens e a linha do tempo.
              <b className="text-ink"> Não dá para desfazer.</b>
            </p>
            {apagar.status !== 'CANCELADA' && (
              <p className="rounded-xl border border-line bg-line/30 px-3 py-2 text-[13px] text-muted">
                Se a ideia é só tirar da negociação e manter o registro, prefira <b>Cancelar</b>.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setApagar(null)} className="btn-ghost" autoFocus>Voltar</button>
              <button type="button" onClick={confirmarApagar} disabled={ocupado} className="btn-danger gap-1.5"><Trash2 size={16} /> {ocupado ? 'Apagando…' : 'Apagar de vez'}</button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );

  return { pedirCancelar: setCancelar, pedirApagar: setApagar, reativar, modais };
}
