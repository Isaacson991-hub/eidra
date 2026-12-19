import type { Metadata } from 'next';
import { ChatView, type ConversationSummary } from '@/components/ChatView';
import { requireUser } from '@/lib/auth';
import { isModuleId } from '@/lib/catalog';
import { getDb } from '@/lib/db';
import { resolveProfile } from '@/lib/providers';
import { getSettings } from '@/lib/store';

export const metadata: Metadata = { title: 'Nova conversa' };
export const dynamic = 'force-dynamic';

export default async function NewChatPage({ searchParams }: { searchParams: Promise<{ module?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const module = isModuleId(sp.module) ? sp.module : 'core';
  const settings = getSettings(user.id);
  const { profile, fallbackFrom } = resolveProfile(settings);
  const engineLabel = profile.kind === 'local' ? (fallbackFrom ? 'Motor local (provedor não configurado)' : 'Motor local') : `${profile.name}`;
  const conversations = getDb()
    .prepare('SELECT id, title, module, updated_at FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 50')
    .all(user.id) as ConversationSummary[];
  const firstName = user.name.split(/\s+/)[0] || user.name;

  return (
    <ChatView
      initialConversations={conversations}
      initialModule={module}
      engineLabel={engineLabel}
      firstName={firstName}
    />
  );
}
