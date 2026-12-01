// Jarvis chat: conversations, sending, and connector tools. Lives outside React so
// a reply keeps running when you close the drawer or switch pages.
import { useSyncExternalStore } from 'react';
import { getSample, sampleError, type SampleTool } from './claude';
import { getMcp, mcpMessage, pull } from './sync';
import { todayStr } from './core';
import { getPlan } from './plan';
import { searchEmail } from './emailSearch';
import { WIDGET_PROMPT, sampleWidgets, widgetTool, type WidgetBlock } from './widgets';

export interface Step {
  label: string;
  state: 'running' | 'done' | 'error';
  detail?: string;
}
export interface Msg {
  role: 'user' | 'assistant';
  content: string;
  steps?: Step[];
  widgets?: WidgetBlock[];
  error?: string;
}
export interface Thread {
  id: string;
  title: string;
  updatedAt: number;
  messages: Msg[];
}
export type Tier = 'quick' | 'default' | 'complex';

const KEY = 'jarvis-chats';
const MAX_THREADS = 40;

// What each connector lets the chat do. `writes` refresh the plan afterwards.
export const CONNECTOR_TOOLS: Record<string, { tools: string[]; writes: string[]; label: string }> = {
  Jarvis: {
    label: 'Jarvis',
    tools: ['get_overview', 'get_schedule', 'search_tasks', 'get_task', 'add_tasks', 'update_task', 'complete_task', 'add_goal', 'add_milestone', 'get_calendar_events'],
    writes: ['add_tasks', 'update_task', 'complete_task', 'add_goal', 'add_milestone'],
  },
  'Microsoft 365': { label: 'Outlook', tools: ['outlook_email_search', 'read_resource', 'outlook_create_draft', 'outlook_create_reply_draft', 'outlook_calendar_search'], writes: [] },
  Gmail: { label: 'Gmail', tools: ['search_threads', 'get_thread', 'create_draft'], writes: [] },
};

const STEP_LABELS: Record<string, string> = {
  get_overview: 'Reading your plan',
  get_schedule: 'Checking your schedule',
  search_tasks: 'Searching tasks',
  get_task: 'Opening a task',
  add_tasks: 'Adding tasks',
  update_task: 'Updating a task',
  complete_task: 'Completing a task',
  add_goal: 'Adding a goal',
  add_milestone: 'Adding a milestone',
  get_calendar_events: 'Reading Apple Calendar',
  outlook_email_search: 'Searching Outlook',
  read_resource: 'Opening an email',
  outlook_create_draft: 'Drafting in Outlook',
  outlook_create_reply_draft: 'Drafting a reply in Outlook',
  outlook_calendar_search: 'Checking Outlook calendar',
  search_threads: 'Searching Gmail',
  get_thread: 'Opening an email',
  create_draft: 'Drafting in Gmail',
};

// ---------- state ----------
interface State {
  threads: Thread[];
  activeId: string;
  running: string | null; // thread id with a reply in progress
  tier: Tier;
  drawerOpen: boolean;
}

function load(): Pick<State, 'threads' | 'tier'> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && Array.isArray(raw.threads)) return { threads: raw.threads, tier: raw.tier ?? 'default' };
  } catch {
    /* storage may be unavailable */
  }
  return { threads: [], tier: 'default' };
}

const loaded = load();
let state: State = { ...loaded, activeId: loaded.threads[0]?.id ?? '', running: null, drawerOpen: false };
const subs = new Set<() => void>();
let abort: AbortController | null = null;

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ threads: state.threads.slice(0, MAX_THREADS), tier: state.tier }));
  } catch {
    /* ignore */
  }
}
function setState(patch: Partial<State>, persist = false) {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
  if (persist) save();
}

export function useChat(): State {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state,
  );
}

const uid = () => Math.random().toString(36).slice(2, 10);

export function newThread(): string {
  if (state.running) return state.activeId;
  const empty = state.threads.find((t) => t.messages.length === 0);
  if (empty) {
    setState({ activeId: empty.id });
    return empty.id;
  }
  const t: Thread = { id: uid(), title: 'New chat', updatedAt: Date.now(), messages: [] };
  setState({ threads: [t, ...state.threads], activeId: t.id }, true);
  return t.id;
}
export const openThread = (id: string) => setState({ activeId: id });
export function deleteThread(id: string) {
  if (state.running === id) stop();
  const threads = state.threads.filter((t) => t.id !== id);
  setState({ threads, activeId: state.activeId === id ? (threads[0]?.id ?? '') : state.activeId }, true);
}
export const setTier = (tier: Tier) => setState({ tier }, true);
export const setDrawer = (drawerOpen: boolean) => setState({ drawerOpen });
export const toggleDrawer = () => setState({ drawerOpen: !state.drawerOpen });
export const stop = () => abort?.abort();

function patchThread(id: string, f: (t: Thread) => Thread, persist = false) {
  setState({ threads: state.threads.map((t) => (t.id === id ? f(t) : t)) }, persist);
}
function patchLast(id: string, f: (m: Msg) => Msg, persist = false) {
  patchThread(id, (t) => ({ ...t, messages: [...t.messages.slice(0, -1), f(t.messages[t.messages.length - 1])] }), persist);
}

// ---------- tools ----------
type McpLike = {
  callTool: (s: string, t: string, i?: unknown, o?: unknown) => Promise<{ payload?: unknown }>;
  describeTool?: (s: string, t: string) => Promise<{ description: string; inputSchema: unknown }>;
  listTools?: () => Promise<{ servers: { server: string }[] }>;
};
const LOOSE = { type: 'object', additionalProperties: true };
const cap = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 9000 ? s.slice(0, 9000) + '…(cut)' : s;
};

let toolDefs: Promise<{ server: string; name: string; description: string; inputSchema: unknown }[]> | null = null;
function describeAll() {
  toolDefs ??= (async () => {
    const mcp = (await getMcp()) as unknown as McpLike | null;
    if (!mcp) return [];
    const listed = await mcp.listTools?.().catch(() => null);
    const out: { server: string; name: string; description: string; inputSchema: unknown }[] = [];
    for (const [server, cfg] of Object.entries(CONNECTOR_TOOLS)) {
      if (listed && !listed.servers.some((s) => s.server === server)) continue;
      const ds = await Promise.all(cfg.tools.map((name) => mcp.describeTool?.(server, name).catch(() => null)));
      cfg.tools.forEach((name, i) => out.push({ server, name, description: ds[i]?.description || name.replace(/_/g, ' '), inputSchema: ds[i]?.inputSchema ?? LOOSE }));
    }
    return out;
  })();
  return toolDefs;
}

export async function connectedSources(): Promise<string[]> {
  const defs = await describeAll().catch(() => []);
  return [...new Set(defs.map((d) => CONNECTOR_TOOLS[d.server].label))];
}

// Claude allows at most 16 tools per call. Email searches go through one fast
// search_email tool; rarely used Jarvis writes share one router tool; the rest are direct.
const REPLACED = ['outlook_email_search', 'search_threads'];
const ROUTED = ['complete_task', 'add_goal', 'add_milestone'];
async function buildTools(threadId: string): Promise<SampleTool[]> {
  const mcp = (await getMcp()) as unknown as McpLike | null;
  if (!mcp) return [];
  const defs = await describeAll();
  const step = (label: string, detail?: string) => {
    patchLast(threadId, (m) => ({ ...m, steps: [...(m.steps ?? []), { label, state: 'running', detail }] }));
    return (s: Step['state']) =>
      patchLast(threadId, (m) => {
        const steps = [...(m.steps ?? [])];
        for (let i = steps.length - 1; i >= 0; i--) if (steps[i].label === label && steps[i].state === 'running') { steps[i] = { ...steps[i], state: s }; break; }
        return { ...m, steps };
      });
  };
  const run = async (d: (typeof defs)[number], input: Record<string, unknown>) => {
    const detail = typeof input?.query === 'string' ? input.query : typeof input?.title === 'string' ? input.title : undefined;
    const finish = step(STEP_LABELS[d.name] ?? d.name.replace(/_/g, ' '), detail);
    try {
      const r = await mcp.callTool(d.server, d.name, input ?? {}, { cache: false });
      finish('done');
      if (CONNECTOR_TOOLS[d.server].writes.includes(d.name)) pull();
      return cap(r.payload ?? r);
    } catch (e) {
      finish('error');
      throw new Error(mcpMessage(e));
    }
  };
  const slug = (s: string) => s.replace(/\W+/g, '_').toLowerCase();
  const out: SampleTool[] = defs
    .filter((d) => !REPLACED.includes(d.name) && !ROUTED.includes(d.name))
    .map((d) => ({
      name: `${slug(d.server)}__${d.name}`,
      description: `[${d.server}] ${d.description}`.slice(0, 1000),
      inputSchema: d.inputSchema,
      execute: (input: Record<string, unknown>) => run(d, input),
    }));
  const mailServers = [...new Set(defs.filter((d) => REPLACED.includes(d.name)).map((d) => d.server))];
  if (mailServers.length)
    out.unshift({
      name: 'search_email',
      description: `Search ${mailServers.map((s) => CONNECTOR_TOOLS[s].label).join(' and ')} at once. Returns a short newest-first list (subject, from, to, date, preview, id) covering mail both from and to the person. Use this first for any email question. Query: a person's name, an email address, or a few keywords.`,
      inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      execute: async (input: Record<string, unknown>) => {
        const q = String(input?.query ?? '').trim();
        const finish = step('Searching email', q);
        try {
          const r = await searchEmail(mcp as never, q, mailServers);
          finish(r.count || !r.errors ? 'done' : 'error');
          return cap(r);
        } catch (e) {
          finish('error');
          throw new Error(mcpMessage(e));
        }
      },
    });
  const routed = defs.filter((d) => ROUTED.includes(d.name));
  if (routed.length)
    out.push({
      name: 'jarvis_more',
      description: `[Jarvis] Less common plan changes. Actions: ${routed.map((d) => d.name).join(', ')}. Pass { action, input }; inputs are under "jarvis_more actions" in the instructions.`,
      inputSchema: { type: 'object', properties: { action: { type: 'string', enum: routed.map((d) => d.name) }, input: { type: 'object', additionalProperties: true } }, required: ['action', 'input'] },
      execute: (x: Record<string, unknown>) => {
        const d = routed.find((s) => s.name === x.action);
        if (!d) throw new Error(`Unknown action: ${String(x.action)}`);
        return run(d, (x.input as Record<string, unknown>) ?? {});
      },
    });
  return out;
}

async function routedActionsPrompt(): Promise<string> {
  const defs = (await describeAll().catch(() => [])).filter((d) => ROUTED.includes(d.name));
  if (!defs.length) return '';
  return '\n\njarvis_more actions:\n' + defs.map((d) => `- ${d.name}: ${d.description.slice(0, 300)} Input: ${JSON.stringify(d.inputSchema).slice(0, 800)}`).join('\n');
}

function systemPrompt(page: string): string {
  const plan = getPlan();
  const tz = plan.prefs.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = new Date().toLocaleString('en-US', { timeZone: tz, weekday: 'long', hour: 'numeric', minute: '2-digit' });
  return `You are Jarvis, the user's personal assistant, running inside their Jarvis planning app. Today is ${todayStr(0, tz)} (${now}, ${tz}). They are on the ${page} screen.
Their buckets: ${plan.buckets.map((b) => b.name).join(', ') || 'none yet'}. Open tasks: ${plan.tasks.filter((t) => !t.done).length}.

Tools:
- jarvis__*: their plan (buckets > goals > milestones > tasks). Jarvis auto-schedules tasks; only set "due" for real deadlines, "do_date" only when they want a specific day. Find a task with search_tasks before changing it.
- jarvis__get_calendar_events: their Apple calendar. Check it before planning specific days.
- search_email: searches Outlook and Gmail together in one call. Start every email question here. For a person's history, search their name and use the previews; open a message (microsoft_365__read_resource with its uri, gmail__get_thread with its id) only when the preview isn't enough, and at most 3.
- microsoft_365__*: Outlook (school/work email). gmail__*: Gmail.

Rules:
- Do the work, don't just describe it. Use tools as needed, several in a row if useful.
- Never send email. Create drafts only, and say where the draft is.
- After drafting or researching for a task, record it on the task with update_task append_note. Complete a task only when it is actually done.
- Before deleting or making big changes to the plan, ask first.
- Reply short and direct, in Markdown. No em dashes. End by saying exactly what you changed, if anything.

${WIDGET_PROMPT}`;
}

// Past widgets go back to the model as compact JSON so follow-ups have context.
function withWidgets(m: Msg): string {
  if (!m.widgets?.length) return m.content;
  const w = m.widgets.map((x) => `${x.type}: ${JSON.stringify(x.props).slice(0, 1500)}`).join('\n');
  return `${m.content}\n\n[Widgets shown]\n${w}`.trim();
}

// ---------- sending ----------
export async function send(text: string, page = 'calendar') {
  const q = text.trim();
  if (!q || state.running) return;
  const id = state.activeId && state.threads.some((t) => t.id === state.activeId) ? state.activeId : newThread();
  const thread = state.threads.find((t) => t.id === id)!;
  if (q === '/widgets') {
    patchThread(id, (t) => ({ ...t, title: t.messages.length === 0 ? 'Widget gallery' : t.title, updatedAt: Date.now(), messages: [...t.messages, { role: 'user', content: q }, { role: 'assistant', content: 'Widget gallery. Sample data, so you can see every widget.', widgets: sampleWidgets() }] }), true);
    return;
  }
  const history: Msg[] = [...thread.messages.filter((m) => !m.error || m.content), { role: 'user', content: q }];
  patchThread(
    id,
    (t) => ({
      ...t,
      title: t.messages.length === 0 ? q.slice(0, 60) : t.title,
      updatedAt: Date.now(),
      messages: [...history, { role: 'assistant', content: '', steps: [] }],
    }),
    true,
  );
  // Most recent thread first.
  setState({ threads: [state.threads.find((t) => t.id === id)!, ...state.threads.filter((t) => t.id !== id)], running: id });

  const ctrl = new AbortController();
  abort = ctrl;
  try {
    const sample = await getSample();
    if (!sample) throw { code: 'not_granted' };
    const tools = [widgetTool((w) => patchLast(id, (m) => ({ ...m, widgets: [...(m.widgets ?? []), w] }))), ...(await buildTools(id))].slice(0, 16);
    const sys = systemPrompt(page) + (await routedActionsPrompt());
    const turns = history.map((m, i) => ({ role: m.role, content: i === 0 ? `${sys}\n\n---\n\n${m.content}` : withWidgets(m) || '(no reply)' }));
    const r = await sample(turns, {
      signal: ctrl.signal,
      cache: false,
      tools,
      modelTier: state.tier,
      onText: ({ text }) => {
        if (!/^Thinking(\.\.\.|…)$/.test(text)) patchLast(id, (m) => ({ ...m, content: text }));
      },
    });
    patchLast(id, (m) => ({ ...m, content: r.text || m.content }), true);
  } catch (e) {
    const aborted = ctrl.signal.aborted;
    patchLast(id, (m) => ({ ...m, error: aborted ? 'Stopped.' : sampleError(e) }), true);
  } finally {
    abort = null;
    setState({ running: null }, true);
  }
}

// Re-ask the last question (after an error or a bad answer).
export function retryLast(page?: string) {
  const t = state.threads.find((x) => x.id === state.activeId);
  if (!t || state.running) return;
  const lastUser = [...t.messages].reverse().find((m) => m.role === 'user');
  if (!lastUser) return;
  const idx = t.messages.lastIndexOf(lastUser);
  patchThread(t.id, (x) => ({ ...x, messages: x.messages.slice(0, idx) }), true);
  send(lastUser.content, page);
}
