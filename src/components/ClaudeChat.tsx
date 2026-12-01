// Jarvis chat UI: the full page (with past chats) and a drawer that opens over any screen.
import { useEffect, useRef, useState } from 'react';
import { connectedSources, deleteThread, newThread, openThread, retryLast, send, setDrawer, setTier, stop, useChat, type Msg, type Tier } from '../lib/chatStore';
import { Markdown } from './Markdown';
import { Widget } from './widgets/Widgets';

const SUGGESTIONS = ['What should I focus on today?', 'Show my day as a timeline', 'Which emails need a reply?', 'How are my goals going?', '/widgets'];
const TIERS: [Tier, string][] = [
  ['quick', 'Fast'],
  ['default', 'Balanced'],
  ['complex', 'Deep'],
];

function Steps({ steps }: { steps: NonNullable<Msg['steps']> }) {
  if (!steps.length) return null;
  return (
    <ul className="steps-run">
      {steps.map((s, i) => (
        <li key={i} className={`st-${s.state}`}>
          <span className="st-mark" aria-hidden="true" />
          {s.label}
          {s.detail && <span className="st-detail">{s.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

function Message({ m, live, last, page }: { m: Msg; live: boolean; last: boolean; page: string }) {
  const [copied, setCopied] = useState(false);
  if (m.role === 'user')
    return (
      <div className="msg user">
        <div className="bubble">{m.content}</div>
      </div>
    );
  return (
    <div className="msg assistant">
      <div className="reply">
        <Steps steps={m.steps ?? []} />
        {m.widgets && m.widgets.length > 0 && (
          <div className="wg-stack">
            {m.widgets.map((w, k) => (
              <Widget key={k} w={w} ask={(q) => send(q, page)} />
            ))}
          </div>
        )}
        {m.content ? <Markdown text={m.content} /> : live && !m.widgets?.length && <span className="typing" aria-label="Thinking"><i /><i /><i /></span>}
        {m.error && <p className="reply-error">{m.error}</p>}
        {!live && !!(m.content || m.error || m.widgets?.length) && (
          <div className="reply-actions">
            {m.content && (
              <button
                className="link small"
                onClick={() => {
                  navigator.clipboard?.writeText(m.content).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1200);
                  });
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            )}
            {last && (
              <button className="link small" onClick={() => retryLast(page)}>
                Retry
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function ChatView({ page, compact = false, autoFocus = false }: { page: string; compact?: boolean; autoFocus?: boolean }) {
  const chat = useChat();
  const thread = chat.threads.find((t) => t.id === chat.activeId);
  const messages = thread?.messages ?? [];
  const busy = chat.running !== null;
  const liveHere = chat.running === thread?.id;
  const [input, setInput] = useState('');
  const [sources, setSources] = useState<string[] | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const lastLen = (messages[messages.length - 1]?.content.length ?? 0) + (messages[messages.length - 1]?.widgets?.length ?? 0) * 100000;

  useEffect(() => {
    connectedSources().then(setSources);
  }, []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, lastLen, chat.activeId]);
  useEffect(() => {
    if (autoFocus) boxRef.current?.focus();
  }, [autoFocus, chat.activeId]);

  const submit = (text = input) => {
    if (!text.trim() || busy) return;
    setInput('');
    send(text, page);
  };

  return (
    <div className={`chatview ${compact ? 'compact' : ''}`}>
      <div className="messages">
        {messages.length === 0 && (
          <div className="empty">
            <h2>What should Jarvis do?</h2>
            <p>{sources === null ? 'Connecting…' : sources.length ? `Jarvis can use ${sources.join(', ')}. It can change tasks and write drafts, never sends.` : 'Allow the connectors when Claude asks, so Jarvis can see your plan and email.'}</p>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="chip" onClick={() => submit(s)} disabled={busy}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <Message key={i} m={m} live={liveHere && i === messages.length - 1} last={i === messages.length - 1} page={page} />
        ))}
        <div ref={endRef} />
      </div>

      <div className="composer">
        <div className="input-row">
          <textarea
            ref={boxRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={busy && !liveHere ? 'Jarvis is answering in another chat…' : 'Ask Jarvis to plan, find, draft…'}
            rows={1}
          />
          {liveHere ? (
            <button className="btn ghost" onClick={stop}>
              Stop
            </button>
          ) : (
            <button className="btn" onClick={() => submit()} disabled={!input.trim() || busy}>
              Send
            </button>
          )}
        </div>
        <div className="composer-foot">
          <div className="seg tiny" role="radiogroup" aria-label="Thinking depth">
            {TIERS.map(([id, label]) => (
              <button key={id} className={chat.tier === id ? 'on' : ''} onClick={() => setTier(id)} role="radio" aria-checked={chat.tier === id}>
                {label}
              </button>
            ))}
          </div>
          <span className="muted mono">Runs on your Claude plan · Enter to send</span>
        </div>
      </div>
    </div>
  );
}

function ago(ts: number) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.round(m / 60)}h`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function ThreadList() {
  const chat = useChat();
  return (
    <aside className="threads">
      <button className="btn new-chat" onClick={() => newThread()} disabled={chat.running !== null}>
        + New chat
      </button>
      <ul>
        {chat.threads
          .filter((t) => t.messages.length > 0)
          .map((t) => (
            <li key={t.id} className={t.id === chat.activeId ? 'on' : ''}>
              <button className="thread" onClick={() => openThread(t.id)}>
                <span className="thread-title">{t.title}</span>
                <span className="thread-time">{chat.running === t.id ? '…' : ago(t.updatedAt)}</span>
              </button>
              <button className="thread-x" onClick={() => deleteThread(t.id)} aria-label={`Delete chat ${t.title}`}>
                ✕
              </button>
            </li>
          ))}
      </ul>
    </aside>
  );
}

// Full page.
export function ClaudeChat() {
  return (
    <div className="chat-page">
      <ThreadList />
      <section className="chat-main">
        <header className="page-head">
          <h1>Ask Jarvis</h1>
        </header>
        <ChatView page="Ask Jarvis" autoFocus />
      </section>
    </div>
  );
}

// Drawer over any screen (Ctrl/⌘ K).
export function ChatDrawer({ page, onExpand }: { page: string; onExpand: () => void }) {
  const chat = useChat();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && chat.drawerOpen) setDrawer(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chat.drawerOpen]);
  if (!chat.drawerOpen) return null;
  return (
    <aside className="chat-drawer" aria-label="Ask Jarvis">
      <header>
        <span className="drawer-title">Ask Jarvis</span>
        <div className="drawer-actions">
          <button className="link small" onClick={() => newThread()} disabled={chat.running !== null}>
            New
          </button>
          <button className="link small" onClick={onExpand}>
            Expand
          </button>
          <button className="icon-btn" onClick={() => setDrawer(false)} aria-label="Close">
            ✕
          </button>
        </div>
      </header>
      <ChatView page={page} compact autoFocus />
    </aside>
  );
}
