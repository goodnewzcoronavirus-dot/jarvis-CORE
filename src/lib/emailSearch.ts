// One fast email search for the chat: Outlook and Gmail in parallel, trimmed to a
// short list so the model needs one turn instead of a chain of searches and opens.
type Result = { content?: { type: string; text?: string }[]; payload?: unknown; structuredContent?: unknown };
type Mcp = { callTool: (s: string, t: string, i?: unknown, o?: unknown) => Promise<Result> };

export interface Hit {
  source: 'outlook' | 'gmail';
  id: string; // Outlook: uri for read_resource. Gmail: thread id for get_thread.
  subject: string;
  from: string;
  to: string;
  date: string;
  snippet: string;
  messages?: number;
}

function blocks(r: Result): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const b of r.content ?? []) {
    if (b.type !== 'text' || !b.text) continue;
    try {
      const v = JSON.parse(b.text);
      if (Array.isArray(v)) out.push(...v);
      else out.push(v);
    } catch {
      /* not JSON */
    }
  }
  return out;
}
const clean = (s: unknown, n = 240) =>
  String(s ?? '')
    .replace(/[͏​-‏­]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);
const names = (v: unknown) =>
  (Array.isArray(v) ? v : [])
    .map((x) => (typeof x === 'string' ? x : (x as { name?: string; address?: string })?.name || (x as { address?: string })?.address || ''))
    .filter(Boolean)
    .join(', ')
    .slice(0, 160);

async function outlook(mcp: Mcp, query: string): Promise<Hit[]> {
  const r = await mcp.callTool('Microsoft 365', 'outlook_email_search', { query, limit: 25 }, { cache: false });
  const items = [...blocks(r), ...((((r.structuredContent ?? r.payload) as { value?: unknown[] })?.value as Record<string, unknown>[]) ?? [])];
  return items
    .filter((m) => typeof m.subject === 'string')
    .map((m) => ({
      source: 'outlook' as const,
      id: String(m.uri ?? m.id ?? ''),
      subject: clean(m.subject, 140),
      from: clean(m.senderName ? `${m.senderName} <${m.sender}>` : m.sender, 120),
      to: names(m.namedRecipients ?? m.recipients),
      date: String(m.receivedDateTime ?? m.sentDateTime ?? '').slice(0, 16),
      snippet: clean(m.summary ?? m.bodyPreview),
    }));
}

async function gmail(mcp: Mcp, query: string): Promise<Hit[]> {
  const r = await mcp.callTool('Gmail', 'search_threads', { query, pageSize: 15, view: 'THREAD_VIEW_SUMMARY' }, { cache: false });
  const data = (r.structuredContent ?? r.payload ?? blocks(r)[0] ?? {}) as { threads?: { id: string; messageCount?: number; messages?: Record<string, unknown>[] }[] };
  return (data.threads ?? []).map((t) => {
    const m = t.messages?.[t.messages.length - 1] ?? {};
    return {
      source: 'gmail' as const,
      id: t.id,
      subject: clean(m.subject, 140),
      from: clean(m.sender, 120),
      to: names(m.toRecipients),
      date: String(m.date ?? '').slice(0, 16),
      snippet: clean(m.snippet),
      messages: t.messageCount,
    };
  });
}

export async function searchEmail(mcp: Mcp, query: string, sources: string[]) {
  const [o, g] = await Promise.allSettled([sources.includes('Microsoft 365') ? outlook(mcp, query) : Promise.resolve([]), sources.includes('Gmail') ? gmail(mcp, query) : Promise.resolve([])]);
  const hits = [...(o.status === 'fulfilled' ? o.value : []), ...(g.status === 'fulfilled' ? g.value : [])].sort((a, b) => (a.date < b.date ? 1 : -1));
  const errors = [o, g].filter((x) => x.status === 'rejected').map((x) => String((x as PromiseRejectedResult).reason?.message ?? x));
  return {
    count: hits.length,
    note: 'Newest first. Snippets are previews; open one with outlook read_resource (uri) or gmail get_thread (id) only if you need the full text.',
    hits,
    ...(errors.length ? { errors } : {}),
  };
}
