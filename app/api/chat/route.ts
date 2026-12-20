import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { buildChatMessages } from '@/lib/ai';
import { getSessionUser } from '@/lib/auth';
import { getModule, isModuleId, type ModuleId } from '@/lib/catalog';
import { getDb } from '@/lib/db';
import { type LocalAttachment, type LocalSource, type TraceStep } from '@/lib/engine/local';
import { assertSameOrigin, fail, parseBody, rateLimit } from '@/lib/http';
import {
  getOrchestrator,
  providerErrorSummary,
  resolveSelection,
  toCoreModule,
} from '@/lib/intelligence';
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

  // Anexos (sempre filtrados pela conta)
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
  const promptAttachments = attachmentRows.map((a) => ({
    name: a.name,
    kind: a.kind,
    mime: a.mime,
    text: a.mime.startsWith('image/') || a.kind === 'image' ? undefined : a.content,
    ...(a.mime.startsWith('image/') || a.kind === 'image' ? { dataBase64: a.content } : {}),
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
        let profileUsedId = 'eidra-local';
        let providerName = 'EIDRA Local';
        let modelUsed = 'eidra-local-1';
        let trace: TraceStep[] = [];
        const startAll = performance.now();
        let inputTokens = 0;
        let outputTokens = 0;
        let fallback = false;
        let memorySaved = false;
        let streamedByProvider = false;

        // Comando explícito de memória (continua local e determinístico)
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
          send({ type: 'status', label: 'Memória atualizada', agent: 'curador' });
        } else {
          const selection = resolveSelection(settings);
          let sources: LocalSource[] = [];

          // Limite diário de tokens externos: usa o EIDRA Local (modelo local), sem custo.
          let forcedLocal = false;
          let fallbackReason = '';
          if (selection.mode !== 'local' && getTodayTokens(user.id) >= settings.daily_token_limit) {
            forcedLocal = true;
            fallbackReason = `Limite diário de ${settings.daily_token_limit.toLocaleString('pt-BR')} tokens atingido. Usei o EIDRA Local para não gerar custo.`;
          }
          const effectiveMode = (forcedLocal ? 'local' : selection.mode) as typeof selection.mode;
          const effectiveModel = effectiveMode === 'local' ? undefined : selection.model;
          const hasImageAttachment = attachmentRows.some((a) => a.mime.startsWith('image/') || a.kind === 'image');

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
          if (selection.legacyProfile) {
            trace.push({
              agent: 'nucleo',
              title: 'Perfil legado convertido',
              detail: 'O perfil salvo usava um provedor antigo (OpenAI/Anthropic). O roteador automático gratuito assumiu.',
              ms: 0,
              status: 'warning',
            });
          }

          // Privacidade: no modo Local nenhuma consulta sai para a web nem para APIs externas.
          if (module === 'lens' && hasWebSearch() && effectiveMode !== 'local') {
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

          if (forcedLocal) {
            trace.push({ agent: 'nucleo', title: 'Modelo local ativado', detail: fallbackReason, status: 'warning' });
          }
          if (effectiveMode === 'local' && hasImageAttachment) {
            // Limite real do modelo local (texto). Não sai para provedor externo nem finge visão.
            const imageName = attachmentRows.find((a) => a.mime.startsWith('image/') || a.kind === 'image')?.name ?? 'imagem';
            text = `Recebi a imagem **${imageName}**, mas o **EIDRA Local** (modelo de texto Qwen2.5 1.5B) não interpreta imagens. Nenhuma imagem foi enviada para fora.\n\nPara descrever ou extrair texto da imagem, selecione em **Modelos** um provedor com suporte a visão (Gemini ou OpenRouter) e envie novamente. Enquanto isso, posso ajudar se você colar o texto relevante da imagem.`;
            trace.push({ agent: 'nucleo', title: 'Limite do modelo local', detail: 'Imagem não é processada por modelo textual; nada foi enviado para fora', ms: 1, status: 'warning' });
            profileUsedId = 'eidra-local';
            providerName = 'EIDRA Local';
            modelUsed = 'eidra-local-1';
            fallback = false;
            send({ type: 'status', label: 'Limite de imagem informado pelo modelo local', agent: 'nucleo' });
          } else {
            // Roteamento inteligente da infraestrutura compartilhada (nunca usa modelo pago).
            // O EIDRA Local generativo participa como provedor de primeira classe.
            const promptMessages = buildChatMessages({
              userText: content,
              module,
              style: settings.response_style,
              history,
              memories,
              sources,
              attachments: promptAttachments,
            });
            const statusLabel = effectiveMode === 'auto'
              ? `Roteando com a infraestrutura gratuita (${mod.name})...`
              : effectiveMode === 'local'
                ? `Gerando com o EIDRA Local no servidor (${mod.name})...`
                : `Redigindo com ${selection.providerLabel}${selection.model ? ` (${selection.model})` : ''}...`;
            send({ type: 'status', label: statusLabel, agent: mod.agent });
            const genStart = performance.now();
            try {
              const response = await getOrchestrator().complete({
                messages: promptMessages,
                mode: effectiveMode,
                ...(effectiveModel ? { model: effectiveModel } : {}),
                moduleId: toCoreModule(module),
                temperature: settings.temperature,
                // No modelo local 1.5B, limita a saída do chat para caber no timeout e evitar textos longos demais.
                maxTokens: effectiveMode === 'local' ? 420 : 1800,
                signal: req.signal,
                onDelta: (delta) => {
                  streamedByProvider = true;
                  send({ type: 'delta', text: delta });
                },
                context: {
                  originalModule: module,
                  style: settings.response_style,
                  originalText: content,
                  attachments: localAttachments,
                  memories,
                  ...(sources.length > 0 ? { webContext: sources } : {}),
                },
              });
              text = response.text;
              profileUsedId = response.provider === 'local' ? 'eidra-local' : response.provider;
              providerName = response.providerLabel;
              modelUsed = response.model;
              inputTokens = response.usage?.promptTokens ?? 0;
              outputTokens = response.usage?.completionTokens ?? 0;
              fallback = response.usedFallback || forcedLocal;
              if (response.usedFallback) {
                const failed = response.attempts.filter((a) => !a.ok).map((a) => `${a.provider}: ${a.errorCode ?? 'erro'}`).join(', ');
                trace.push({
                  agent: 'nucleo',
                  title: 'Fallback automático gratuito',
                  detail: failed || 'Provedor preferido indisponível; outro provedor gratuito respondeu.',
                  ms: Math.round(performance.now() - genStart),
                  status: 'warning',
                });
              }
              trace.push({
                agent: 'nucleo',
                title: response.provider === 'local' ? 'Resposta gerada pelo modelo local' : 'Resposta gerada',
                detail: response.provider === 'local'
                  ? `${providerName} · ${modelUsed} · modelo local llama.cpp · ${inputTokens + outputTokens} tokens`
                  : `${providerName} · ${modelUsed} · ${inputTokens + outputTokens} tokens`,
                ms: Math.round(performance.now() - genStart),
                status: 'done',
              });
            } catch (providerError) {
              if (req.signal.aborted) throw providerError;
              const reason = providerErrorSummary(providerError);
              if (effectiveMode === 'local') {
                // Modo Local: nunca troca para provedor externo nem simula resposta com regras.
                text = `O **EIDRA Local** está indisponível agora: ${reason}\n\nNenhum provedor externo foi acionado e sua conversa foi preservada. Inicie o runtime do modelo local no servidor (\`npm run local:start\`) e tente novamente.`;
                trace.push({ agent: 'nucleo', title: 'Runtime local indisponível', detail: reason, ms: Math.round(performance.now() - genStart), status: 'warning' });
                profileUsedId = 'eidra-local';
                providerName = 'EIDRA Local';
                modelUsed = 'eidra-local-1';
                inputTokens = 0;
                outputTokens = 0;
                fallback = false;
                send({ type: 'status', label: 'Modelo local indisponível · nenhum provedor externo acionado', agent: 'nucleo' });
              } else if (!streamedByProvider && !text.trim()) {
                text = `Nenhum provedor gratuito conseguiu responder agora (${reason}). Sua conversa foi preservada. Tente novamente em instantes.`;
                trace.push({ agent: 'nucleo', title: 'Provedores indisponíveis', detail: reason, ms: Math.round(performance.now() - genStart), status: 'warning' });
                profileUsedId = selection.mode === 'auto' ? 'auto' : selection.profile;
                providerName = selection.mode === 'auto' ? 'Automático' : selection.providerLabel;
                modelUsed = selection.model ?? 'indisponivel';
                inputTokens = 0;
                outputTokens = 0;
                fallback = false;
              } else {
                const note = `\n\n> A conexão com o provedor foi interrompida antes do fim (${reason}). A resposta acima está incompleta.`;
                text = `${text}${note}`;
                send({ type: 'delta', text: note });
                trace.push({ agent: 'nucleo', title: 'Stream interrompido', detail: reason, status: 'warning' });
                profileUsedId = selection.mode === 'auto' ? 'auto' : selection.profile;
                providerName = selection.mode === 'auto' ? 'Automático' : selection.providerLabel;
                modelUsed = selection.model ?? 'parcial';
              }
            }
          }
          if (!(profileUsedId === 'eidra-local' && streamedByProvider)) {
            send({ type: 'status', label: 'Resposta concluída', agent: 'nucleo' });
          }
        }

        // Streaming simulado apenas para respostas locais ainda não transmitidas.
        if (!streamedByProvider && (profileUsedId === 'eidra-local' || rememberText !== null)) {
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
        ).run(assistantId, conversationId, text, module, profileUsedId, modelUsed, JSON.stringify(trace), inputTokens, outputTokens, finishTime);
        db.prepare('UPDATE conversations SET updated_at = ?, module = ?, profile = ?, model = ? WHERE id = ?').run(finishTime, module, profileUsedId, modelUsed, conversationId);

        if (inputTokens || outputTokens) addUsage(user.id, profileUsedId, modelUsed, inputTokens, outputTokens);
        addRun({
          userId: user.id,
          projectId: null,
          agent: rememberText !== null ? 'curador' : mod.agent,
          module: rememberText !== null ? 'mnemo' : module,
          title: `Conversa · ${cleanTitle(content, 44)}`,
          status: 'done',
          input: content,
          output: text.slice(0, 1500),
          profile: profileUsedId,
          model: modelUsed,
          tokensIn: inputTokens,
          tokensOut: outputTokens,
          durationMs: Math.round(performance.now() - startAll),
        });
        addAudit(user.id, 'chat.message', `Módulo ${mod.name} · ${providerName}${memorySaved ? ' · memória criada' : ''}${fallback ? ' · fallback local' : ''}`);

        send({
          type: 'done',
          conversationId,
          messageId: assistantId,
          conversationTitle,
          content: text,
          isNew,
          module,
          trace,
          profile: profileUsedId,
          profileName: providerName,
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
