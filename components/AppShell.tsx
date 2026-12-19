'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  ArrowUpRight,
  Brain,
  FolderOpen,
  Home,
  LayoutGrid,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  Plus,
  ScrollText,
  SlidersHorizontal,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { Wordmark } from '@/components/Brand';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;
}

const MAIN_NAV: { title: string; items: NavItem[] }[] = [
  {
    title: 'Trabalho',
    items: [
      { href: '/app', label: 'Visão geral', icon: Home },
      { href: '/app/conversations', label: 'Conversas', icon: MessageSquare },
      { href: '/app/threads', label: 'Fios de Intenção', icon: Workflow },
      { href: '/app/agents', label: 'Agentes', icon: Users },
    ],
  },
  {
    title: 'Conhecimento',
    items: [
      { href: '/app/memory', label: 'Memória', icon: Brain },
      { href: '/app/files', label: 'Arquivos', icon: FolderOpen },
    ],
  },
  {
    title: 'Sistema',
    items: [
      { href: '/app/models', label: 'Modelos', icon: SlidersHorizontal },
      { href: '/app/audit', label: 'Auditoria', icon: ScrollText },
    ],
  },
];

const MOBILE_NAV: NavItem[] = [
  { href: '/app', label: 'Início', icon: Home },
  { href: '/app/conversations', label: 'Conversas', icon: MessageSquare },
  { href: '/app/threads', label: 'Fios', icon: Workflow },
  { href: '/app/memory', label: 'Memória', icon: Brain },
];

function isActive(href: string, pathname: string): boolean {
  if (href === '/app') return pathname === '/app';
  if (href === '/app/conversations') return pathname === '/app/conversations' || pathname.startsWith('/app/chat');
  return pathname === href || pathname.startsWith(`${href}/`);
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || 'E';
}

export function AppShell({
  user,
  usage,
  children,
}: {
  user: { name: string; email: string };
  usage: { tokensToday: number; tokenLimit: number };
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [moreOpen, setMoreOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const pct = usage.tokenLimit > 0 ? Math.min(100, Math.round((usage.tokensToday / usage.tokenLimit) * 100)) : 0;
  const barColor = pct >= 100 ? 'bg-rose' : pct >= 80 ? 'bg-amber' : 'bg-signal';

  async function logout() {
    setLoggingOut(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.push('/login');
      router.refresh();
    }
  }

  return (
    <div className="min-h-screen bg-bg">
      {/* Sidebar desktop */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[252px] flex-col border-r border-line bg-panel/80 backdrop-blur-xl lg:flex">
        <div className="flex items-center justify-between px-5 pb-2 pt-6">
          <Link href="/app" aria-label="EIDRA — Visão geral">
            <Wordmark />
          </Link>
        </div>

        <div className="px-4 pt-4">
          <Link href="/app/threads#novo" className="btn btn-primary w-full">
            <Plus size={16} strokeWidth={2.2} />
            Novo Fio de Intenção
          </Link>
          <a
            href="/app/chat"
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-[13px] text-muted transition-colors hover:bg-white/[0.04] hover:text-ink"
          >
            <MessageSquare size={15} />
            Nova conversa
          </a>
        </div>

        <nav className="mt-5 flex-1 overflow-y-auto px-3 pb-4">
          {MAIN_NAV.map((group) => (
            <div key={group.title} className="mb-5">
              <p className="px-3 pb-2 text-[10.5px] font-medium uppercase tracking-[0.16em] text-faint">{group.title}</p>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active = isActive(item.href, pathname);
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? 'page' : undefined}
                        className={`group flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13.5px] transition-colors ${
                          active ? 'bg-white/[0.07] font-medium text-white' : 'text-muted hover:bg-white/[0.035] hover:text-ink'
                        }`}
                      >
                        <Icon size={17} strokeWidth={1.8} className={active ? 'text-signal' : 'text-faint group-hover:text-muted'} />
                        {item.label}
                        {active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-signal" />}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-line px-4 py-4">
          <Link href="/app/models" className="block rounded-2xl border border-line bg-white/[0.025] p-3.5 transition-colors hover:border-line2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-faint">Consumo de hoje</span>
              <ArrowUpRight size={13} className="text-faint" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1 text-[13px] text-ink">
              <span className="font-mono text-[13px]">{usage.tokensToday.toLocaleString('pt-BR')}</span>
              <span className="text-faint">/ {usage.tokenLimit.toLocaleString('pt-BR')} tokens</span>
            </div>
            <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-white/[0.07]">
              <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
            </div>
          </Link>

          <div className="mt-4 flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-signal/80 to-teal/70 text-[12px] font-semibold text-[#0a0d07]">
              {initials(user.name)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-ink">{user.name}</p>
              <p className="truncate text-[11px] text-faint">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={logout}
              disabled={loggingOut}
              className="rounded-lg p-2 text-faint transition-colors hover:bg-white/[0.06] hover:text-ink"
              aria-label="Sair da conta"
              title="Sair"
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      {/* Header mobile */}
      <header className="fixed inset-x-0 top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-bg/85 px-4 backdrop-blur-xl lg:hidden">
        <Link href="/app" aria-label="EIDRA — Visão geral">
          <Wordmark size="sm" />
        </Link>
        <div className="flex items-center gap-1.5">
          <a href="/app/chat" className="rounded-xl border border-line bg-white/[0.04] p-2.5 text-ink" aria-label="Nova conversa">
            <MessageSquare size={17} />
          </a>
          <Link href="/app/threads#novo" className="btn btn-primary btn-sm">
            <Plus size={15} strokeWidth={2.2} />
            Novo Fio
          </Link>
        </div>
      </header>

      <main className="min-h-screen lg:pl-[252px]">
        <div className="pb-24 pt-14 lg:pb-0 lg:pt-0">{children}</div>
      </main>

      {/* Navegação inferior mobile */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/92 backdrop-blur-xl lg:hidden" aria-label="Navegação principal">
        <ul className="grid grid-cols-5">
          {MOBILE_NAV.map((item) => {
            const active = isActive(item.href, pathname);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex flex-col items-center gap-1 px-1 pb-2.5 pt-2.5 text-[10.5px] transition-colors ${active ? 'text-signal' : 'text-faint hover:text-muted'}`}
                >
                  <Icon size={19} strokeWidth={active ? 2.1 : 1.7} />
                  {item.label}
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              className={`flex w-full flex-col items-center gap-1 px-1 pb-2.5 pt-2.5 text-[10.5px] transition-colors ${moreOpen ? 'text-signal' : 'text-faint hover:text-muted'}`}
              aria-label="Abrir mais opções"
            >
              <MoreHorizontal size={19} strokeWidth={1.7} />
              Mais
            </button>
          </li>
        </ul>
      </nav>

      {/* Painel "Mais" mobile */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Mais opções">
          <button type="button" className="absolute inset-0 bg-black/65 backdrop-blur-sm" aria-label="Fechar" onClick={() => setMoreOpen(false)} />
          <div className="safe-bottom absolute inset-x-0 bottom-0 rounded-t-[26px] border-t border-line bg-panel p-5 pb-6 shadow-2xl animate-fade-up">
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/15" />
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-signal/80 to-teal/70 text-[13px] font-semibold text-[#0a0d07]">
                  {initials(user.name)}
                </div>
                <div>
                  <p className="text-[14px] font-medium text-ink">{user.name}</p>
                  <p className="text-[11.5px] text-faint">{user.email}</p>
                </div>
              </div>
              <button type="button" onClick={() => setMoreOpen(false)} className="rounded-xl p-2 text-faint hover:bg-white/[0.05] hover:text-ink" aria-label="Fechar">
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {[
                { href: '/app/agents', label: 'Agentes', icon: Users },
                { href: '/app/files', label: 'Arquivos', icon: FolderOpen },
                { href: '/app/models', label: 'Modelos', icon: SlidersHorizontal },
                { href: '/app/audit', label: 'Auditoria', icon: ScrollText },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    className="flex items-center gap-2.5 rounded-2xl border border-line bg-white/[0.03] px-4 py-3.5 text-[13.5px] text-ink active:bg-white/[0.07]"
                  >
                    <Icon size={17} className="text-signal" />
                    {item.label}
                  </Link>
                );
              })}
            </div>

            <button type="button" onClick={logout} disabled={loggingOut} className="btn btn-ghost mt-3 w-full">
              <LogOut size={15} />
              {loggingOut ? 'Saindo...' : 'Sair da conta'}
            </button>
            <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[11px] text-faint">
              <LayoutGrid size={12} />
              {usage.tokensToday.toLocaleString('pt-BR')} de {usage.tokenLimit.toLocaleString('pt-BR')} tokens usados hoje
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
