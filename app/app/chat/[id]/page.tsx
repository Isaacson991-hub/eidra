import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ChatView, type ChatAttachment, type ChatMessage, type ConversationSummary } from '@/components/ChatView';
import { requireUser } from '@/lib/auth';
import { isModuleId } from '@/lib/catalog';
import { getDb } from '@/lib/db';
import type { TraceStep } from '@/lib/engine/local';
import { safeJsonParse } from '@/lib/http';
import { resolveProfile } from '@/lib/providers';
import { getSettings } from '@/lib/store';

export const metadata: Metadata = { title: 'Conversa' };
export const dynamic = 'force-dynamic';

interface MessageRow {
  id: string;
  role: string;
  content: string;
  module: string | null;
  profile: string | null;
  model: string | null;
  trace: string | null;
  attachments: string | null;
  tokens_in: number;
  tokens_out: number;
  feedback: 'up' | 'down' | null;
  correction: string | null;
  created_at: number;
}

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const db = getDb();
  const conversation = db.prepare('SELECT id, title, module FROM conversations WHERE id = ? AND user_id = ?').get(id, user.id) as
    | { id: string; title: string; module: string }
    | undefined;
  if (!conversation) notFound();

  const rows = db
    .prepare(
      `SELECT id, role, content, module, profile, model, trace, attachments, tokens_in, tokens_out, feedback, correction, created_at
       FROM messages WHERE conversation_id = ? AND role IN ('user','assistant') ORDER BY created_at ASC, rowid ASC`,
    )
    .all(id) as MessageRow[];

  const messages: ChatMessage[] = rows.map((row) => ({
    id: row.id,
    role: row.role === 'user' ? 'user' : 'assistant',
    content: row.content,
    module: row.module,
    profile: row.profile,
    model: row.model,
    trace: safeJsonParse<TraceStep[] | null>(row.trace, null),
    attachments: safeJsonParse<ChatAttachment[] | null>(row.attachments, null),
    tokens_in: row.tokens_in,
    tokens_out: row.tokens_out,
    feedback: row.feedback,
    correction: row.correction,
    created_at: row.created_at,
  }));

  const conversations = db
    .prepare('SELECT id, title, module, updated_at FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 50')
    .all(user.id) as ConversationSummary[];

  const settings = getSettings(user.id);
  const { profile, fallbackFrom } = resolveProfile(settings);
  const engineLabel = profile.kind === 'local' ? (fallbackFrom ? 'Motor local (provedor não configurado)' : 'Motor local') : `${profile.name}`;
  const firstName = user.name.split(/\s+/)[0] || user.name;

  return (
    <ChatView
      conversationId={conversation.id}
      initialTitle={conversation.title}
      initialMessages={messages}
      initialModule={isModuleId(conversation.module) ? conversation.module : 'core'}
      initialConversations={conversations}
      engineLabel={engineLabel}
      firstName={firstName}
    />
  );
}
