// "Ask Jarvis" inside Claude: runs on the viewer's Claude plan (sample) and can
// use the Jarvis, Outlook and Gmail connectors as tools. No API key, no credits.
import { useEffect, useRef, useState } from 'react';
import { getSample, sampleError, type SampleTool } from '../lib/claude';
import { getMcp, mcpMessage, pull } from '../lib/sync';
import { todayStr } from '../lib/core';
import { getPlan } from '../lib/plan';

export const CONNECTOR_TOOLS: Record<string, { tools: string[]; writes: string[] }> = {
  Jarvis: {
    tools: ['get_overview', 'get_schedule', 'search_tasks', 'get_task', 'add_tasks', 'update_task', 'complete_task', 'add_goal', 'add_milestone', 'get_calendar_events'],
    writes: ['add_tasks', 'update_task', 'complete_task', 'add_goal', 'add_milestone'],
  },
  'Microsoft 365': { tools: ['outlook_email_search', 'read_resource', 'outlook_create_draft', 'outlook_calendar_search'], writes: [] },
  Gmail: { tools: ['search_threads', 'get_thread', 'create_draft'], writes: [] },
};

const LOOSE = { type: 'object', additionalProperties: true };
const cap = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 14000 ? s.slice(0, 14000) + '…(cut)' : s;
};

interface Msg {
  role: 'user' | 'assistant';
  content: string;
  steps?: string[];
}

async function buildTools(onStep: (s: string) => void): Promise<SampleTool[]> {
  const mcp = (await getMcp()) as unknown as {
    callTool: (s: string, t: string, i?: unknown, o?: unknown) => Promise<{ payload?: unknown }>;
    describeTool?: (s: string, t: string) => Promise<{ description: string; inputSchema: unknown }>;
    listTools?: () => Promise<{ servers: { server: string; tools: { name: string }[] }[] }>;
  } | null;
  if (!mcp) return [];
  const listed = await mcp.listTools?.().catch(() => null);
  const out: SampleTool[] = [];
  for (const [server, cfg] of Object.entries(CONNECTOR_TOOLS)) {
    const entry = listed?.servers.find((s) => s.server === server);
    if (listed && !entry) continue; // connector not added for this viewer
    for (const name of cfg.tools) {
      const d = await mcp.describeTool?.(server, name).catch(() => null);
      out.push({
        name: `${server.replace(/\W+/g, '_').toLowerCase()}__${name}`,
        description: `[${server}] ${d?.description || name.replace(/_/g, ' ')}`.slice(0, 1000),
        inputSchema: d?.inputSchema ?? LOOSE,
        execute: async (input) => {
          onStep(`${server}: ${name.replace(/_/g, ' ')}`);
          try {
            const r = await mcp.callTool(server, name, input ?? {}, { cache: false });
            if (server === 'Jarvis' && cfg.writes.includes(name)) pull();
            return cap(r.payload ?? r);
          } catch (e) {
            throw new Error(mcpMessage(e));
          }
        },
      });
    }
  }
  return out;
}

export function ClaudeChat() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [available, setAvailable] = useState<boolean | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<SampleTool[] | null>(null);

  useEffect(() => {
    getSample().then((s) => setAvailable(!!s));
  }, []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  const send = async (text = input) => {
    const q = text.trim();
    if (!q || busy) return;
    const sample = await getSample();
    if (!sample) return setError('Claude is not available in this view.');
    setInput('');
    setError('');
    const history: Msg[] = [...messages, { role: 'user', content: q }];
    setMessages([...history, { role: 'assistant', content: '', steps: [] }]);
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const patchLast = (f: (m: Msg) => Msg) => setMessages((ms) => [...ms.slice(0, -1), f(ms[ms.length - 1])]);
    try {
      toolsRef.current ??= await buildTools((s) => patchLast((m) => ({ ...m, steps: [...(m.steps ?? []), s] })));
      const plan = getPlan();
      const sys = `You are Jarvis, the user's planning assistant, running inside the Jarvis app. Today is ${todayStr(0, plan.prefs.timezone)} (${plan.prefs.timezone || 'local time'}).
Use the tools: jarvis__* reads and changes the plan (buckets > goals > milestones > tasks; Jarvis auto-schedules tasks, only set due for real deadlines). jarvis__get_calendar_events reads the Apple calendar. microsoft_365__* is Outlook (school/work email), gmail__* is Gmail.
Find tasks with search_tasks before changing them. After drafting an email for a task, note it on the task with update_task append_note; complete a task only when it's actually done. Never send email, only create drafts.
Answer briefly in plain sentences, no em dashes. Say what you changed.`;
      const turns = history.map((m, i) => ({ role: m.role, content: i === 0 ? `${sys}\n\n---\n\n${m.content}` : m.content || '(no reply)' }));
      const r = await sample(turns, {
        signal: ctrl.signal,
        cache: false,
        tools: toolsRef.current,
        onText: ({ text }) => {
          if (!/^Thinking(\.\.\.|…)$/.test(text)) patchLast((m) => ({ ...m, content: text }));
        },
      });
      patchLast((m) => ({ ...m, content: r.text }));
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(sampleError(e));
      setMessages((ms) => (ms[ms.length - 1]?.content === '' ? ms.slice(0, -1) : ms));
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const empty = messages.length === 0;

  return (
    <div className="chat">
      <header className="page-head">
        <h1>Ask Jarvis</h1>
        <span className="pill">On your Claude plan</span>
        {!empty && (
          <button className="btn small ghost" onClick={() => setMessages([])} disabled={busy}>
            New chat
          </button>
        )}
      </header>

      <div className="messages">
        {empty && (
          <div className="empty">
            <h2>What do you need to get done?</h2>
            <p>{available === false ? 'Claude is not available in this view. Open Jarvis from claude.ai or the Claude desktop app.' : 'Jarvis can see your plan, your Apple calendar and your inboxes, and can change tasks or draft emails.'}</p>
            <div className="suggestions">
              {['What should I focus on today?', 'Which emails need a reply this week?', 'Plan my week around my calendar', 'Draft the follow-ups my tasks need'].map((s) => (
                <button key={s} className="chip" onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.steps && m.steps.length > 0 && (
              <div className="tool-steps">
                {m.steps.map((s, j) => (
                  <span key={j}>{s}</span>
                ))}
              </div>
            )}
            <div className="bubble">{m.content || (busy && i === messages.length - 1 ? '…' : '')}</div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {error && <div className="banner error">{error}</div>}

      <div className="composer">
        <div className="input-row">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Ask Jarvis to plan, find, draft…"
            rows={1}
          />
          {busy ? (
            <button className="btn" onClick={() => abortRef.current?.abort()}>
              Stop
            </button>
          ) : (
            <button className="btn" onClick={() => send()} disabled={!input.trim()}>
              Send
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
