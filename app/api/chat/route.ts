import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { buildChatMessages } from '@/lib/ai';
import { getSessionUser } from '@/lib/auth';
import { getModule, isModuleId, type ModuleId } from '@/lib/catalog';
import { getDb } from '@/lib/db';
import { localChat, type LocalAttachment, type LocalSource, type TraceStep } from '@/lib/engine/local';
import { assertSameOrigin, fail, parseBody, rateLimit } from '@/lib/http';
import { providerErrorSummary, resolveProfile, streamProvider, type ProfileInfo } from '@/lib/providers';
import { hasWebSearch, searchWeb } from '@/lib/research';
import { addAudit, addRun, addUsage, cleanTitle, getSettings, getTodayTokens, retrieveMemories } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const schema = z.object({
  conversationId: z.string().min(8).max(80).optional().nullable(),
  module: z.string().refine(isModuleId, 'Módulo inválido.'),
  content: z.string().trim().min(1, 'Escreva uma mensagem.').max(12_000, 'Mensagem muito longa (máximo 12.000 caracteres).'),
  attachmentIds: z.array(z.string().min(8).max(80)).max(4, 'Anexe no máximo 4 arquivos.').optional().default([]),
});

interface DbMessageRow {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  created_at: number;
}

interface ArtifactRow {
  id: string;
  name: string;
  kind: string;
  mime: string;
  content: string;
}

function chunkText(text: string, target = 26): string[] {
  const tokens = text.split(/(?<=\s)/);
  const chunks: string[] = [];
  let current = '';
  for (const token of tokens) {
    if (current.length + token.length > target && current.length > 0) {
      chunks.push(current);
      current = token;
    } else {
      current += token;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function POST(req: Request) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;
  const user = await getSessionUser();
  if (!user) return fail('Faça login para continuar.', 401);
  if (!rateLimit(`chat:${user.id}`, 24, 60_000)) return fail('Muitas mensagens em pouco tempo. Aguarde um instante.', 429);

  const parsed = await parseBody(req, schema);
  if ('response' in parsed) return parsed.response;
  const module = parsed.data.module as ModuleId;
  const content = parsed.data.content;
  const mod = getModule(module);
  const db = getDb();
  const now = Date.now();

  // Conversa
  let conversationId = parsed.data.conversationId ?? null;
  let conversationTitle = cleanTitle(content);
  let isNew = false;
  if (conversationId) {
    const existing = db.prepare('SELECT id, title FROM conversations WHERE id = ? AND user_id = ?').get(conversationId, user.id) as { id: string; title: string } | undefined;
    if (!existing) return fail('Conversa não encontrada.', 404);
    conversationTitle = existing.title;
  } else {
    conversationId = randomUUID();
    isNew = true;
    db.prepare('INSERT INTO conversations (id, user_id, title, module, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(conversationId, user.id, conversationTitle, module, now, now);
  }

  // Histórico (memória de curto prazo) antes de inserir a nova mensagem
  const historyRows = db
    .prepare("SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? AND role IN ('user','assistant') ORDER BY created_at ASC, rowid ASC")
    .all(conversationId) as DbMessageRow[];
  const history = historyRows.slice(-12).map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

  // Anexos
  const attachmentIds = Array.from(new Set(parsed.data.attachmentIds));
  let attachmentRows: ArtifactRow[] = [];
  if (attachmentIds.length > 0) {
    const placeholders = attachmentIds.map(() => '?').join(',');
    attachmentRows = db
      .prepare(`SELECT id, name, kind, mime, content FROM artifacts WHERE user_id = ? AND id IN (${placeholders})`)
      .all(user.id, ...attachmentIds) as ArtifactRow[];
  }
  const localAttachments: LocalAttachment[] = attachmentRows.map((a) => ({
    name: a.name,
    kind: a.kind,
    mime: a.mime,
    ...(a.mime.startsWith('image/') || a.kind === 'image' ? { dataBase64: a.content } : { text: a.content }),
  }));
  const attachmentsMeta = attachmentRows.map((a) => ({ id: a.id, name: a.name, kind: a.kind }));

  // Mensagem do usuário
  const userMessageTime = Date.now();
  db.prepare(
    `INSERT INTO messages (id, conversation_id, role, content, module, attachments, created_at) VALUES (?, ?, 'user', ?, ?, ?, ?)`,
  ).run(randomUUID(), conversationId, content, module, attachmentsMeta.length ? JSON.stringify(attachmentsMeta) : null, userMessageTime);
  db.prepare('UPDATE conversations SET updated_at = ?, module = ? WHERE id = ?').run(userMessageTime, module, conversationId);

  const settings = getSettings(user.id);
  const memory = retrieveMemories(user.id, content, 5);
  const memories = memory.used.map((m) => ({ content: m.content }));
  const rememberMatch = content.match(/^\/lembrar(?:\s+([\s\S]+))?$/i);
  const rememberText = rememberMatch ? (rememberMatch[1] ?? '').trim() : null;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };

      try {
        let text = '';
        const initialResolved = resolveProfile(settings);
        let profileUsed: ProfileInfo = initialResolved.profile;
        let modelUsed = initialResolved.model;
        const trace: TraceStep[] = [];
        const startAll = performance.now();
        let inputTokens = 0;
        let outputTokens = 0;
        let fallback = false;
        let memorySaved = false;

        // Comando explícito de memória
        if (rememberText !== null) {
          send({ type: 'status', label: 'Ativando o Mnemo...', agent: 'curador' });
          const activeCount = (db.prepare('SELECT COUNT(*) AS total FROM memories WHERE user_id = ? AND active = 1').get(user.id) as { total: number }).total;
          if (!rememberText) {
            text = 'Use `/lembrar` seguido do que você quer guardar. Exemplo: `/lembrar prefiro respostas curtas e exemplos em TypeScript`.';
          } else if (activeCount >= 200) {
            text = 'Sua memória já tem 200 itens ativos, o limite desta instalação. Apague algo em **Memória** antes de guardar um novo item.';
          } else {
            const memoryId = randomUUID();
            const memNow = Date.now();
            db.prepare(
              `INSERT INTO memories (id, user_id, content, kind, source, pinned, active, created_at, updated_at) VALUES (?, ?, ?, 'preference', 'chat', 0, 1, ?, ?)`,
            ).run(memoryId, user.id, rememberText.slice(0, 500), memNow, memNow);
            memorySaved = true;
            text = `Guardei na sua memória de longo prazo:\n\n> ${rememberText.slice(0, 500)}\n\nVou recuperar isso apenas quando for relevante para a conversa. Você pode ver, desativar ou apagar em **Memória** — ou ver o registro em **Auditoria**.`;
            trace.push({ agent: 'curador', title: 'Memória autorizada salva', detail: 'Comando explícito /lembrar', ms: 3, status: 'done' });
          }
          profileUsed = { ...profileUsed, id: 'eidra-local' };
          modelUsed = 'eidra-local-1';
          send({ type: 'status', label: 'Memória atualizada', agent: 'curador' });
        } else {
          const resolved = resolveProfile(settings);
          profileUsed = resolved.profile;
          modelUsed = resolved.model;
          let useProvider = resolved.profile.kind !== 'local';
          let fallbackReason = '';

          if (resolved.fallbackFrom) {
            fallbackReason = `O provedor ${resolved.fallbackFrom} não está configurado. Usei o EIDRA Local.`;
          } else if (useProvider && getTodayTokens(user.id) >= settings.daily_token_limit) {
            useProvider = false;
            fallbackReason = `Limite diário de ${settings.daily_token_limit.toLocaleString('pt-BR')} tokens atingido. Usei o EIDRA Local para não gerar custo.`;
          }

          let sources: LocalSource[] = [];

          if (useProvider) {
            // Caminho com provedor externo + streaming real
            send({ type: 'status', label: `Ativando ${mod.name} · consultando memória contextual...`, agent: 'curador' });
            trace.push({
              agent: 'curador',
              title: 'Memória contextual',
              detail: memory.memoryEnabled
                ? `${memory.used.length} memória(s) relevante(s) recuperada(s) de ${history.length} mensagem(ns) recentes`
                : 'Memória desativada nas configurações',
              ms: 2,
              status: 'done',
            });

            if (module === 'lens' && hasWebSearch()) {
              const searchStart = performance.now();
              send({ type: 'status', label: 'Consultando fontes na web...', agent: 'pesquisador' });
              sources = await searchWeb(content, 4);
              trace.push({
                agent: 'pesquisador',
                title: 'Busca web',
                detail: sources.length > 0 ? `${sources.length} fonte(s) encontrada(s)` : 'Nenhum resultado útil; seguindo sem fontes externas',
                ms: Math.round(performance.now() - searchStart),
                status: 'done',
              });
            }

            const promptMessages = buildChatMessages({
              userText: content,
              module,
              style: settings.response_style,
              history,
              memories,
              sources,
              attachments: attachmentRows.map((a) => ({
                name: a.name,
                kind: a.kind,
                mime: a.mime,
                text: a.mime.startsWith('image/') ? undefined : a.content,
                ...(a.mime.startsWith('image/') ? { dataBase64: a.content } : {}),
              })),
            });

            send({ type: 'status', label: `Redigindo com ${profileUsed.name} (${modelUsed})...`, agent: mod.agent });
            const genStart = performance.now();
            try {
              for await (const event of streamProvider(profileUsed, {
                model: modelUsed,
                messages: promptMessages,
                temperature: settings.temperature,
                maxTokens: 1800,
                signal: req.signal,
              })) {
                if (event.type === 'delta') {
                  text += event.text;
                  send({ type: 'delta', text: event.text });
                } else {
                  inputTokens = event.inputTokens;
                  outputTokens = event.outputTokens;
                }
              }
              if (!text.trim()) throw new Error('O provedor não retornou texto.');
              trace.push({
                agent: 'nucleo',
                title: 'Resposta gerada',
                detail: `${profileUsed.name} · ${modelUsed} · ${inputTokens + outputTokens} tokens`,
                ms: Math.round(performance.now() - genStart),
                status: 'done',
              });
            } catch (providerError) {
              if (req.signal.aborted) throw providerError;
              const reason = providerErrorSummary(providerError);
              if (!text.trim()) {
                // Falha antes de qualquer texto: fallback real para o motor local
                useProvider = false;
                fallback = true;
                fallbackReason = `O provedor ${profileUsed.name} falhou (${reason}). Respondi com o EIDRA Local.`;
                trace.push({ agent: 'nucleo', title: 'Provedor indisponível', detail: 'Fallback para o motor local', ms: Math.round(performance.now() - genStart), status: 'warning' });
                profileUsed = resolveProfile({ default_profile: 'eidra-local', default_model: '' }).profile;
                modelUsed = 'eidra-local-1';
                inputTokens = 0;
                outputTokens = 0;
              } else {
                const note = `\n\n> A conexão com ${profileUsed.name} foi interrompida antes do fim. A resposta acima está incompleta.`;
                text += note;
                send({ type: 'delta', text: note });
                trace.push({ agent: 'nucleo', title: 'Stream interrompido', detail: reason, status: 'warning' });
              }
            }
          }

          if (!useProvider) {
            send({ type: 'status', label: 'Ativando o motor EIDRA Local...', agent: mod.agent });
            if (fallbackReason) {
              trace.push({ agent: 'nucleo', title: 'Motor local ativado', detail: fallbackReason, status: 'warning' });
              fallback = true;
            }
            let localSources: LocalSource[] = sources;
            if (module === 'lens' && hasWebSearch()) {
              const searchStart = performance.now();
              send({ type: 'status', label: 'Consultando fontes na web...', agent: 'pesquisador' });
              localSources = await searchWeb(content, 4);
              trace.push({
                agent: 'pesquisador',
                title: 'Busca web',
                detail: localSources.length > 0 ? `${localSources.length} fonte(s) encontrada(s)` : 'Sem resultados; segue roteiro de pesquisa',
                ms: Math.round(performance.now() - searchStart),
                status: 'done',
              });
            }
            const answer = localChat({
              text: content,
              module,
              style: settings.response_style,
              attachments: localAttachments,
              memories,
              webContext: localSources.length > 0 ? localSources : undefined,
            });
            text = answer.text;
            trace.push(...answer.steps);
            profileUsed = resolveProfile({ default_profile: 'eidra-local', default_model: '' }).profile;
            modelUsed = 'eidra-local-1';
            inputTokens = 0;
            outputTokens = 0;
            send({ type: 'status', label: 'Verificação concluída · transmitindo resposta', agent: 'nucleo' });
          } else {
            // O streaming já enviou os deltas
            send({ type: 'status', label: 'Resposta concluída', agent: 'nucleo' });
          }
        }

        // Streaming simulado apenas para respostas locais/lembrar (o provedor já transmitiu)
        if (profileUsed.id === 'eidra-local' || rememberText !== null) {
          for (const chunk of chunkText(text)) {
            if (req.signal.aborted) return;
            send({ type: 'delta', text: chunk });
            await sleep(6);
          }
        }
        // Se o usuário parou a resposta, não grava uma entrega parcial como concluída.
        if (req.signal.aborted) return;

        text = text.trim();
        if (!text) throw new Error('Resposta vazia.');

        const assistantId = randomUUID();
        const finishTime = Date.now();
        db.prepare(
          `INSERT INTO messages (id, conversation_id, role, content, module, profile, model, trace, tokens_in, tokens_out, created_at)
           VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(assistantId, conversationId, text, module, profileUsed.id, modelUsed, JSON.stringify(trace), inputTokens, outputTokens, finishTime);
        db.prepare('UPDATE conversations SET updated_at = ?, module = ?, profile = ?, model = ? WHERE id = ?').run(finishTime, module, profileUsed.id, modelUsed, conversationId);

        if (inputTokens || outputTokens) addUsage(user.id, profileUsed.id, modelUsed, inputTokens, outputTokens);
        addRun({
          userId: user.id,
          projectId: null,
          agent: rememberText !== null ? 'curador' : mod.agent,
          module: rememberText !== null ? 'mnemo' : module,
          title: `Conversa · ${cleanTitle(content, 44)}`,
          status: 'done',
          input: content,
          output: text.slice(0, 1500),
          profile: profileUsed.id,
          model: modelUsed,
          tokensIn: inputTokens,
          tokensOut: outputTokens,
          durationMs: Math.round(performance.now() - startAll),
        });
        addAudit(user.id, 'chat.message', `Módulo ${mod.name} · ${profileUsed.name}${memorySaved ? ' · memória criada' : ''}${fallback ? ' · fallback local' : ''}`);

        send({
          type: 'done',
          conversationId,
          messageId: assistantId,
          conversationTitle,
          content: text,
          isNew,
          module,
          trace,
          profile: profileUsed.id,
          profileName: profileUsed.name,
          model: modelUsed,
          usage: { inputTokens, outputTokens },
          fallback,
          memorySaved,
        });
      } catch (error) {
        if (req.signal.aborted) return;
        console.error('chat error', error);
        send({ type: 'error', message: 'Não foi possível concluir a resposta agora. Tente novamente.' });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          // já fechado
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
