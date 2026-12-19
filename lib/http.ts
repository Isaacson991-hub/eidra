import { NextResponse } from 'next/server';
import type { ZodType } from 'zod';

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function fail(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

const MAX_JSON_BODY_CHARS = 200_000;

export async function parseBody<T>(req: Request, schema: ZodType<T>): Promise<{ data: T } | { response: NextResponse }> {
  let text: string;
  try {
    text = await req.text();
  } catch {
    return { response: fail('Corpo da requisição inválido.', 400) };
  }
  if (text.length > MAX_JSON_BODY_CHARS) {
    return { response: fail('Corpo da requisição muito grande.', 413) };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { response: fail('Corpo da requisição inválido.', 400) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { response: fail(parsed.error.issues[0]?.message ?? 'Dados inválidos.', 422) };
  }
  return { data: parsed.data };
}

/**
 * Proteção básica contra CSRF: mutações feitas pelo navegador devem vir da mesma origem.
 * Requisições sem cabeçalho Origin (curl, testes) são aceitas.
 */
function normalizeHost(value: string): string {
  return value.trim().toLowerCase().replace(/:(80|443)$/, '');
}

export function assertSameOrigin(req: Request): NextResponse | null {
  const fetchSite = req.headers.get('sec-fetch-site');
  if (fetchSite === 'cross-site') return fail('Origem não permitida.', 403);

  const origin = req.headers.get('origin');
  if (!origin) return null;
  try {
    const originUrl = new URL(origin);
    if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
      return fail('Origem inválida.', 403);
    }
    // O navegador garante que "same-origin" veio do próprio site.
    if (fetchSite === 'same-origin' || fetchSite === 'none') return null;

    // Para "same-site" (subdomínios) ou ausência do cabeçalho, exigimos host igual.
    const originHost = normalizeHost(originUrl.host);
    const candidates = [req.headers.get('x-forwarded-host'), req.headers.get('host')]
      .filter((value): value is string => Boolean(value))
      .flatMap((value) => value.split(','))
      .map(normalizeHost)
      .filter(Boolean);
    if (candidates.length > 0 && !candidates.includes(originHost)) {
      return fail('Origem não permitida.', 403);
    }
  } catch {
    return fail('Origem inválida.', 403);
  }
  return null;
}

const buckets = new Map<string, { count: number; resetAt: number }>();

/** Limite simples em memória por processo. Suficiente para uma instância. */
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  // Evita crescimento sem limites do mapa em processos de vida longa.
  if (buckets.size > 1000) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey);
    }
    if (buckets.size > 5000) buckets.clear();
  }
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= limit) return false;
  current.count += 1;
  return true;
}

export function todayKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function safeJsonParse<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
