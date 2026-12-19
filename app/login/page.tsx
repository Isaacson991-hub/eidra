import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/auth/AuthForm';
import { Wordmark } from '@/components/Brand';
import { getSessionUser } from '@/lib/auth';

export const metadata: Metadata = { title: 'Entrar' };

export default async function LoginPage() {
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
          <p className="eyebrow mb-5">Inteligência original</p>
          <h1 className="text-[42px] font-medium leading-[1.05] tracking-[-0.04em] text-white">
            Da intenção <br />
            <span className="text-gradient">à execução.</span>
          </h1>
          <p className="mt-5 text-[15px] leading-relaxed text-muted">
            Entre para continuar suas conversas, executar Fios de Intenção e acompanhar o que a EIDRA aprendeu com a sua autorização.
          </p>
          <ul className="mt-8 space-y-3 text-[13.5px] text-muted">
            {['Memória em três camadas, com exclusão a qualquer momento', 'Agentes que planejam, executam e revisam', 'Motor local incluído — sem custo de tokens'].map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-signal" />
                {item}
              </li>
            ))}
          </ul>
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
          <p className="eyebrow mb-3">Bem-vindo de volta</p>
          <h1 className="text-[30px] font-medium tracking-[-0.035em] text-white">Entrar na EIDRA</h1>
          <p className="mb-7 mt-2 text-[14px] text-muted">Continue de onde parou.</p>
          <AuthForm mode="login" />
        </div>
      </main>
    </div>
  );
}
