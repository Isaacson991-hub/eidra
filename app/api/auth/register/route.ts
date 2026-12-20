import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createSessionCookie, hashPassword } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { addAudit } from '@/lib/store';
import { assertSameOrigin, fail, ok, parseBody, rateLimit } from '@/lib/http';

export const runtime = 'nodejs';

const schema = z.object({
  name: z.string().trim().min(2, 'Informe seu nome (mínimo 2 caracteres).').max(60, 'Nome muito longo.'),
  email: z.string().trim().toLowerCase().max(140, 'E-mail muito longo.').email('E-mail inválido.'),
  password: z.string().min(8, 'A senha precisa de pelo menos 8 caracteres.').max(200, 'Senha muito longa.'),
});

const WELCOME = `## Bem-vindo(a) à EIDRA\n\nEu transformo intenção em execução. Você pode começar de três formas:\n\n1. **Conversar** — pergunte, peça uma revisão de código, envie um CSV ou rascunhe um texto. Escolha o módulo no topo da conversa.\n2. **Abrir um Fio de Intenção** — descreva um resultado que você quer e eu divido em etapas com agentes. Nada de maior impacto é executado sem a sua autorização.\n3. **Ensinar preferências** — use \\`/lembrar seu contexto\\` nesta conversa ou adicione itens em **Memória**. Você vê, desativa e apaga tudo quando quiser.\n\n**Transparência:** se nenhum provedor externo estiver configurado, eu respondo com o **EIDRA Local** — um motor determinístico que calcula, analisa CSV, revisa código e gera planos e protótipos, sem enviar seus dados para fora. Em **Modelos** você conecta Groq, Gemini ou OpenRouter — somente modelos gratuitos, com roteamento automático e fallback sem custo.\n\nO que você quer colocar em movimento?`;

export async function POST(req: Request) {
  const originError = assertSameOrigin(req);
  if (originError) return originError;

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  if (!rateLimit(`register:${ip}`, 8, 10 * 60 * 1000)) return fail('Muitas tentativas. Tente novamente em alguns minutos.', 429);

  const parsed = await parseBody(req, schema);
  if ('response' in parsed) return parsed.response;
  const { name, email, password } = parsed.data;

  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) return fail('Já existe uma conta com este e-mail. Tente entrar.', 409);

  const now = Date.now();
  const userId = randomUUID();
  const conversationId = randomUUID();

  const createUser = db.transaction(() => {
    db.prepare('INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, name, email, hashPassword(password), now);
    db.prepare(
      `INSERT INTO settings (user_id, default_profile, default_model, temperature, response_style, memory_enabled, daily_token_limit, created_at, updated_at)
       VALUES (?, 'auto', '', 0.7, 'balanced', 1, 200000, ?, ?)`,
    ).run(userId, now, now);
    db.prepare('INSERT INTO conversations (id, user_id, title, module, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(conversationId, userId, 'Boas-vindas à EIDRA', 'core', now, now);
    db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, module, profile, model, created_at) VALUES (?, ?, 'assistant', ?, 'core', 'eidra-local', 'eidra-local-1', ?)`,
    ).run(randomUUID(), conversationId, WELCOME, now);
  });

  try {
    createUser();
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'SQLITE_CONSTRAINT_UNIQUE' || (error instanceof Error && /UNIQUE constraint failed: users\.email/i.test(error.message))) {
      return fail('Já existe uma conta com este e-mail. Tente entrar.', 409);
    }
    console.error('register error', error);
    return fail('Não foi possível criar a conta agora.', 500);
  }

  addAudit(userId, 'auth.register', `Conta criada para ${email}`);
  await createSessionCookie(userId);
  return ok({ user: { id: userId, name, email } }, 201);
}
