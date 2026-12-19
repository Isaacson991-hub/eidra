import type { LocalSource } from './engine/local';

export function hasWebSearch(): boolean {
  return Boolean(process.env.TAVILY_API_KEY);
}

/** Busca web real e limitada. Retorna [] se não houver chave ou se a busca falhar. */
export async function searchWeb(query: string, maxResults = 4): Promise<LocalSource[]> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return [];
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: key,
        query: query.slice(0, 400),
        max_results: Math.min(Math.max(maxResults, 1), 6),
        search_depth: 'basic',
        include_answer: false,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: { title?: string; url?: string; content?: string }[] };
    return (data.results ?? [])
      .filter((r): r is { title?: string; url: string; content?: string } => typeof r.url === 'string' && /^https?:\/\//i.test(r.url))
      .map((r) => ({
        title: (r.title ?? 'Fonte').replace(/\s+/g, ' ').trim().slice(0, 140) || 'Fonte',
        url: r.url,
        snippet: (r.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 700),
      }));
  } catch {
    return [];
  }
}
