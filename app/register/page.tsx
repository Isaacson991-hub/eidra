import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/auth/AuthForm';
import { Wordmark } from '@/components/Brand';
import { getSessionUser } from '@/lib/auth';

export const metadata: Metadata = { title: 'Criar conta' };

export default async function RegisterPage() {
  const user = await getSessionUser();
  if (user) redirect('/app');

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <aside className="relative hidden overflow-hidden border-r border-line bg-panel lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="glow-signal absolute -left-24 top-1/4 h-[420px] w-[420px]" />
        <div className="glow-violet absolute -bottom-24 right-0 h-[360px] w-[360px]" />
        <Link href="/" className="relative">
          <Wordmark size="md" />
        </Link>
        <div className="relative max-w-md">
          <p className="eyebrow mb-5">Comece em menos de um minuto</p>
          <h1 className="text-[42px] font-medium leading-[1.05] tracking-[-0.04em] text-white">
            Traga um objetivo. <br />
            <span className="text-gradient">Saia com um plano.</span>
          </h1>
          <p className="mt-5 text-[15px] leading-relaxed text-muted">
            A EIDRA divide a sua intenção em etapas, mostra quais agentes participam e só executa o que você autorizar.
          </p>
          <div className="panel-flat mt-8 space-y-3 p-5">
            {[
              ['01', 'Você escreve a intenção', 'Uma frase já basta.'],
              ['02', 'O conselho de agentes planeja', 'Estrategista propõe, Crítico revisa.'],
              ['03', 'Você autoriza e acompanha', 'Cada etapa vira uma entrega registrada.'],
            ].map(([n, title, desc]) => (
              <div key={n} className="flex gap-3">
                <span className="font-mono text-[11px] text-signal">{n}</span>
                <div>
                  <p className="text-[13.5px] font-medium text-ink">{title}</p>
                  <p className="text-[12.5px] text-faint">{desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
        <p className="relative text-[12px] text-faint">EIDRA · ideia em ação</p>
      </aside>

      <main className="flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-[400px] animate-fade-up">
          <div className="mb-8 flex items-center justify-between lg:hidden">
            <Link href="/">
              <Wordmark />
            </Link>
          </div>
          <p className="eyebrow mb-3">Sua conta</p>
          <h1 className="text-[30px] font-medium tracking-[-0.035em] text-white">Começar com a EIDRA</h1>
          <p className="mb-7 mt-2 text-[14px] text-muted">Sem cartão. O motor local já vem ativo.</p>
          <AuthForm mode="register" />
        </div>
      </main>
    </div>
  );
}
