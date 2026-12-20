// Servidor HTTP da EIDRA: painel de provedores, chat com streaming, módulos e Fios de Intenção.
// As chaves ficam somente no ambiente do servidor; o frontend nunca as recebe.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProviderError, redactSecrets } from './core/errors.ts';
import { listModels } from './core/registry.ts';
import type { ProviderId, RoutingMode } from './core/types.ts';
import { PROVIDER_IDS } from './core/types.ts';
import { ChatService } from './chat.ts';
import { IntentThreadService } from './intents.ts';
import { MODULE_IDS, MODULES } from './modules.ts';
import { Orchestrator } from './orchestrator.ts';
import { buildPanel, testProviderConnection } from './panel.ts';

const MAX_BODY_BYTES = 256 * 1024;

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new ProviderError('bad_request', 'Corpo da requisição muito grande.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new ProviderError('bad_request', 'JSON inválido.'));
      }
    });
    req.on('error', () => reject(new ProviderError('bad_request', 'Falha ao ler a requisição.')));
  });
}

function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && (PROVIDER_IDS as string[]).includes(value);
}

function isMode(value: unknown): value is RoutingMode {
  return value === 'auto' || isProviderId(value);
}

function errorPayload(error: unknown): { code: string; message: string; attempts?: unknown } {
  const pe =
    error instanceof ProviderError
      ? error
      : new ProviderError('server', error instanceof Error ? error.message : 'Erro interno.', {});
  return {
    code: pe.code,
    message: redactSecrets(pe.message, 300),
    ...(pe.attempts ? { attempts: pe.attempts } : {}),
  };
}

async function loadIndexHtml(): Promise<string> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'public/index.html'),
    path.resolve(here, '../../public/index.html'),
    path.resolve(here, '../public/index.html'),
  ];
  for (const candidate of candidates) {
    try {
      return await readFile(candidate, 'utf8');
    } catch {
      // tenta o próximo
    }
  }
  return '<!doctype html><meta charset="utf-8"><title>EIDRA</title><p>Painel não encontrado.</p>';
}

export interface EidraServer {
  server: http.Server;
  orchestrator: Orchestrator;
  chat: ChatService;
  intents: IntentThreadService;
}

export function createEidraServer(options: { orchestrator?: Orchestrator } = {}): EidraServer {
  const orchestrator = options.orchestrator ?? new Orchestrator();
  const chat = new ChatService(orchestrator);
  const intents = new IntentThreadService(orchestrator);

  const handler = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;
    const method = req.method ?? 'GET';

    try {
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const html = await loadIndexHtml();
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:",
        });
        res.end(html);
        return;
      }

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, service: 'eidra-intelligence' });
        return;
      }

      if (method === 'GET' && pathname === '/api/providers') {
        sendJson(res, 200, buildPanel(orchestrator));
        return;
      }

      if (method === 'GET' && pathname === '/api/models') {
        const filter = url.searchParams.get('provider');
        const providers = isProviderId(filter) ? [filter] : PROVIDER_IDS;
        // Atualiza catálogos remotos gratuitos (listagem não gera tokens de chat).
        await Promise.allSettled(
          providers.map(async (p) => {
            if (orchestrator.adapters[p].configured()) await orchestrator.adapters[p].listModels();
          }),
        );
        const models = providers.flatMap((p) =>
          listModels(p)
            .filter((m) => m.free)
            .map((m) => ({
              id: m.id,
              provider: m.provider,
              label: m.label,
              default: Boolean(m.default),
              qualityTier: m.qualityTier,
              latencyHint: m.latencyHint,
              capabilities: m.capabilities,
            })),
        );
        sendJson(res, 200, { models });
        return;
      }

      if (method === 'GET' && pathname === '/api/modules') {
        sendJson(res, 200, {
          modules: MODULE_IDS.map((id) => {
            const m = MODULES[id];
            return {
              id: m.id,
              name: m.name,
              role: m.role,
              responsibilities: m.responsibilities,
              criteria: m.criteria,
              defaultTaskType: m.defaultTaskType,
              requires: m.requires ?? [],
              sharedProviderNotice: 'Módulo com instruções próprias; usa a infraestrutura compartilhada de provedores.',
            };
          }),
        });
        return;
      }

      const testMatch = /^\/api\/providers\/([^/]+)\/test$/.exec(pathname);
      if (method === 'POST' && testMatch) {
        const providerId = decodeURIComponent(testMatch[1]);
        if (!isProviderId(providerId)) {
          sendJson(res, 404, { error: { code: 'not_found', message: 'Provedor desconhecido.' } });
          return;
        }
        const body = await readBody(req);
        const model = typeof body.model === 'string' && body.model.length > 0 ? body.model : undefined;
        const result = await testProviderConnection(orchestrator, providerId, { model });
        sendJson(res, 200, { result, panel: buildPanel(orchestrator) });
        return;
      }

      if (method === 'POST' && pathname === '/api/chat') {
        const body = await readBody(req);
        const headerAccount = req.headers['x-account-id'];
        const accountId =
          typeof body.accountId === 'string' && body.accountId.trim().length > 0
            ? body.accountId.trim()
            : typeof headerAccount === 'string'
              ? headerAccount.trim()
              : '';
        if (!accountId) {
          sendJson(res, 400, { error: { code: 'bad_request', message: 'accountId é obrigatório.' } });
          return;
        }
        const message = typeof body.message === 'string' ? body.message : '';
        if (!message.trim()) {
          sendJson(res, 400, { error: { code: 'bad_request', message: 'Mensagem vazia.' } });
          return;
        }
        const modeRaw = body.mode ?? 'auto';
        if (!isMode(modeRaw)) {
          sendJson(res, 400, { error: { code: 'bad_request', message: 'Modo de provedor inválido.' } });
          return;
        }
        const moduleRaw = body.moduleId;
        const moduleId =
          typeof moduleRaw === 'string' && (MODULE_IDS as string[]).includes(moduleRaw)
            ? (moduleRaw as (typeof MODULE_IDS)[number])
            : undefined;
        const model = typeof body.model === 'string' && body.model.length > 0 ? body.model : undefined;
        const conversationId =
          typeof body.conversationId === 'string' && body.conversationId.trim().length > 0
            ? body.conversationId.trim()
            : 'default';
        const streaming = body.stream !== false;
        const abort = new AbortController();
        req.on('close', () => {
          if (!res.writableEnded) abort.abort();
        });

        if (!streaming) {
          try {
            const response = await chat.send({
              accountId,
              conversationId,
              message,
              mode: modeRaw,
              model,
              moduleId,
              signal: abort.signal,
            });
            sendJson(res, 200, response);
          } catch (error) {
            sendJson(res, 502, { error: errorPayload(error) });
          }
          return;
        }

        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        const sendEvent = (payload: Record<string, unknown>) => {
          if (!res.writableEnded) res.write(`data: ${JSON.stringify(payload)}\n\n`);
        };
        sendEvent({ type: 'start', mode: modeRaw, moduleId: moduleId ?? null, conversationId });
        try {
          const response = await chat.send({
            accountId,
            conversationId,
            message,
            mode: modeRaw,
            model,
            moduleId,
            signal: abort.signal,
            onDelta: (delta) => sendEvent({ type: 'delta', text: delta }),
          });
          sendEvent({
            type: 'done',
            provider: response.provider,
            providerLabel: response.providerLabel,
            model: response.model,
            moduleId: response.moduleId ?? null,
            moduleName: response.moduleName ?? null,
            disclosure: response.disclosure,
            usedFallback: response.usedFallback,
            routingReason: response.routingReason,
            latencyMs: response.latencyMs,
            usage: response.usage ?? null,
            attempts: response.attempts,
          });
        } catch (error) {
          sendEvent({ type: 'error', error: errorPayload(error) });
        } finally {
          res.end();
        }
        return;
      }

      if (method === 'GET' && pathname === '/api/intents') {
        const accountId = (url.searchParams.get('accountId') ?? '').trim();
        if (!accountId) {
          sendJson(res, 400, { error: { code: 'bad_request', message: 'accountId é obrigatório.' } });
          return;
        }
        sendJson(res, 200, { threads: intents.list(accountId) });
        return;
      }

      if (method === 'POST' && pathname === '/api/intents') {
        const body = await readBody(req);
        const accountId = typeof body.accountId === 'string' ? body.accountId : '';
        const title = typeof body.title === 'string' ? body.title : '';
        const rawSteps = Array.isArray(body.steps) ? (body.steps as Array<Record<string, unknown>>) : [];
        const steps = rawSteps.map((s) => ({
          description: typeof s.description === 'string' ? s.description : '',
          moduleId: typeof s.moduleId === 'string' && (MODULE_IDS as string[]).includes(s.moduleId)
            ? (s.moduleId as (typeof MODULE_IDS)[number])
            : undefined,
          requiresApproval: Boolean(s.requiresApproval),
        }));
        try {
          const thread = intents.create(accountId, title, steps);
          sendJson(res, 201, { thread });
        } catch (error) {
          sendJson(res, 400, { error: errorPayload(error) });
        }
        return;
      }

      const intentAction = /^\/api\/intents\/([^/]+)(?:\/steps\/([^/]+)\/(approve|reject))?(?:\/(run))?$/.exec(pathname);
      if (method === 'POST' && intentAction) {
        const threadId = decodeURIComponent(intentAction[1]);
        const stepId = intentAction[2] ? decodeURIComponent(intentAction[2]) : undefined;
        const action = intentAction[3] ?? intentAction[4];
        const body = await readBody(req);
        const accountId = typeof body.accountId === 'string' ? body.accountId : '';
        try {
          if (action === 'approve' && stepId) {
            sendJson(res, 200, { thread: intents.approve(accountId, threadId, stepId) });
          } else if (action === 'reject' && stepId) {
            sendJson(res, 200, { thread: intents.reject(accountId, threadId, stepId) });
          } else if (action === 'run') {
            const mode = isMode(body.mode) ? body.mode : 'auto';
            const thread = await intents.run(accountId, threadId, { mode });
            sendJson(res, 200, { thread });
          } else {
            sendJson(res, 404, { error: { code: 'not_found', message: 'Ação desconhecida.' } });
          }
        } catch (error) {
          const pe = error instanceof ProviderError ? error : null;
          sendJson(res, pe?.code === 'not_found' ? 404 : 400, { error: errorPayload(error) });
        }
        return;
      }

      sendJson(res, 404, { error: { code: 'not_found', message: 'Rota não encontrada.' } });
    } catch (error) {
      sendJson(res, 500, { error: errorPayload(error) });
    }
  };

  const server = http.createServer((req, res) => {
    void handler(req, res);
  });
  return { server, orchestrator, chat, intents };
}

async function refreshCatalogs(orchestrator: Orchestrator): Promise<void> {
  await Promise.allSettled(
    PROVIDER_IDS.map(async (p) => {
      if (!orchestrator.adapters[p].configured()) return;
      await orchestrator.adapters[p].listModels();
      // Limites conhecidos (ex.: cota diária do OpenRouter) sem consumir chat.
      const probe = await orchestrator.adapters[p].probeAuth();
      if (probe.rateLimit) orchestrator.health.recordRateLimit(p, probe.rateLimit);
    }),
  );
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? '0.0.0.0';
  const { server, orchestrator } = createEidraServer();
  server.listen(port, host, () => {
    console.log(`EIDRA intelligence em http://${host}:${port}`);
    void refreshCatalogs(orchestrator).catch(() => undefined);
  });
  const stop = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
