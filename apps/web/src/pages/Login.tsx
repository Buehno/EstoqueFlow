import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api, setToken, ApiError } from '../lib/api';
import { Field, Input, useToast } from '../lib/ui';
import logo from '../assets/jund-aquece.png';

/**
 * Login limpo (identidade Jund Aquece): só a marca e o formulário. O texto de
 * venda do produto, a stack técnica e as credenciais de demonstração saíram
 * da tela de produção; o cadastro de empresa nova continua existindo na API.
 */
export default function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const f = new FormData(e.currentTarget);
    try {
      const res = await api.post<{ token: string }>('/auth/login', { email: f.get('email'), password: f.get('password') });
      setToken(res.token);
      await onDone();
      toast({ kind: 'ok', title: 'Bem-vindo de volta!' });
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível entrar.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="grid min-h-full place-items-center bg-brand px-4 py-10">
      <div className="w-full max-w-[420px] rounded-2xl bg-surface p-8">
        <img src={logo} alt="Jund Aquece, Sistemas de Aquecimento" width={232} height={110} className="mx-auto block h-[110px] w-[232px]" />
        <h1 className="mt-2 text-center font-sans text-[15px] font-normal text-muted">Estoque, balcão e propostas</h1>

        <form onSubmit={submit} className="mt-6 space-y-4">
          <Field label="E-mail" required>
            <Input name="email" type="email" required placeholder="voce@jundaquece.com.br" autoComplete="email" />
          </Field>
          <Field label="Senha" required>
            <Input name="password" type="password" required minLength={1} autoComplete="current-password" />
          </Field>

          {err && (
            <p role="alert" className="rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-[13.5px] font-medium text-danger">
              {err}
            </p>
          )}

          <button type="submit" disabled={busy} className="btn-accent w-full">
            {busy ? <Loader2 className="animate-spin" size={20} aria-hidden /> : null}
            Entrar
          </button>
        </form>
        <p className="mt-5 text-center text-[13px] text-muted">Esqueceu a senha? Peça para a gestora redefinir em Equipe.</p>
      </div>
    </main>
  );
}
