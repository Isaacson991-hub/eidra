'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ArrowRight, Loader2, ShieldCheck } from 'lucide-react';

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const isRegister = mode === 'register';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`/api/auth/${isRegister ? 'register' : 'login'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isRegister ? { name, email, password } : { email, password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Não foi possível continuar. Tente novamente.');
        setLoading(false);
        return;
      }
      router.push('/app');
      router.refresh();
    } catch {
      setError('Sem conexão com o servidor. Tente novamente.');
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {isRegister && (
        <div>
          <label htmlFor="name" className="label">
            Como você quer ser chamado?
          </label>
          <input
            id="name"
            name="name"
            type="text"
            autoComplete="name"
            required
            minLength={2}
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Seu nome"
            className="field"
          />
        </div>
      )}

      <div>
        <label htmlFor="email" className="label">
          E-mail
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={140}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="voce@exemplo.com"
          className="field"
        />
      </div>

      <div>
        <label htmlFor="password" className="label">
          Senha
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete={isRegister ? 'new-password' : 'current-password'}
          required
          minLength={isRegister ? 8 : 1}
          maxLength={200}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={isRegister ? 'Mínimo de 8 caracteres' : 'Sua senha'}
          className="field"
        />
        {isRegister && <p className="mt-2 text-[12px] text-faint">A senha é guardada com hash scrypt. Nunca a compartilho.</p>}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose/25 bg-rose/[0.08] px-3.5 py-2.5 text-[13px] text-[#ffb3bc]">
          {error}
        </div>
      )}

      <button type="submit" disabled={loading} className="btn btn-primary w-full py-3">
        {loading ? <Loader2 size={16} className="spin" /> : null}
        {loading ? (isRegister ? 'Criando conta...' : 'Entrando...') : isRegister ? 'Criar minha conta' : 'Entrar na EIDRA'}
        {!loading && <ArrowRight size={16} />}
      </button>

      <div className="flex items-center gap-2 rounded-xl border border-line bg-white/[0.02] px-3.5 py-2.5 text-[12px] text-muted">
        <ShieldCheck size={15} className="shrink-0 text-signal" />
        Seus dados ficam no banco desta instalação. Nada é usado para treinar modelos.
      </div>

      <p className="pt-1 text-center text-[13px] text-muted">
        {isRegister ? (
          <>
            Já tem uma conta?{' '}
            <Link href="/login" className="text-signal underline underline-offset-4 hover:text-white">
              Entrar
            </Link>
          </>
        ) : (
          <>
            Ainda não tem conta?{' '}
            <Link href="/register" className="text-signal underline underline-offset-4 hover:text-white">
              Começar agora
            </Link>
          </>
        )}
      </p>
    </form>
  );
}
