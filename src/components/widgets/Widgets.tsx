// Chat widgets. Each takes the props the model sent and renders a HUD-style card.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { usePlan } from '../../lib/plan';
import type { WidgetAction, WidgetBlock } from '../../lib/widgets';
import './widgets.css';

type P = Record<string, unknown>;
type Ask = (prompt: string) => void;
const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const n = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : Number(v) || 0);
const list = <T = P,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const i = (k: number): CSSProperties => ({ ['--i' as string]: k });

function useBucketColor() {
  const plan = usePlan();
  return (name?: string) => {
    if (!name) return 'var(--now)';
    const b = plan.buckets.find((x) => x.name.toLowerCase() === name.toLowerCase());
    return b?.color ?? 'var(--accent)';
  };
}

function fmtDate(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(v)) return v;
  const dt = new Date(v.slice(0, 10) + 'T12:00:00');
  const days = Math.round((dt.getTime() - new Date().setHours(12, 0, 0, 0)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days < 7) return dt.toLocaleDateString(undefined, { weekday: 'short' });
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

function useCount(target: number, ms = 900) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      setV(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

// ---------- shell ----------
function Shell({ kicker, title, tag, tone = 'accent', children, actions, ask }: { kicker: string; title?: string; tag?: ReactNode; tone?: 'accent' | 'now' | 'warn' | 'danger'; children: ReactNode; actions?: unknown; ask: Ask }) {
  const acts = list<WidgetAction>(actions).filter((a) => a?.label && a?.prompt).slice(0, 3);
  return (
    <section className={`wg tone-${tone}`}>
      <span className="wg-scan" aria-hidden="true" />
      <span className="wg-corner tl" aria-hidden="true" />
      <span className="wg-corner br" aria-hidden="true" />
      <header className="wg-head">
        <div className="wg-kicker">
          <span className="wg-pulse" aria-hidden="true" />
          {kicker}
        </div>
        {tag}
      </header>
      {title && <h3 className="wg-title">{title}</h3>}
      <div className="wg-body">{children}</div>
      {acts.length > 0 && (
        <footer className="wg-actions">
          {acts.map((a, k) => (
            <button key={k} className="wg-act" style={i(k)} onClick={() => ask(a.prompt)}>
              {a.label}
              <span aria-hidden="true">→</span>
            </button>
          ))}
        </footer>
      )}
    </section>
  );
}

function Ring({ value, size = 64, stroke = 5, color = 'var(--accent)', children }: { value: number; size?: number; stroke?: number; color?: string; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className="wg-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        <circle className="wg-ring-arc" cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} style={{ ['--c' as string]: c, ['--off' as string]: c * (1 - v) }} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <div className="wg-ring-in">{children}</div>
    </div>
  );
}

const SRC: Record<string, string> = { outlook: 'Outlook', gmail: 'Gmail' };
const STATUS: Record<string, [string, string]> = {
  needs_reply: ['Needs reply', 'warn'],
  waiting_on_them: ['Waiting on them', 'now'],
  done: ['Done', 'accent'],
  fyi: ['FYI', 'muted'],
};

// ---------- widgets ----------
function EmailThread({ p, ask }: { p: P; ask: Ask }) {
  const st = STATUS[s(p.status)];
  const msgs = list(p.messages);
  const asks = list<string>(p.asks);
  return (
    <Shell kicker={`Thread // ${SRC[s(p.source)] ?? 'Email'} // ${msgs.length} msg`} tone={st?.[1] === 'warn' ? 'warn' : 'accent'} tag={st && <span className={`wg-pill p-${st[1]}`}>{st[0]}</span>} actions={p.actions} ask={ask}>
      <div className="wg-mail-top">
        <div className="wg-hex">{initials(s(p.with) || s(p.subject))}</div>
        <div className="wg-min">
          <div className="wg-title sm">{s(p.subject)}</div>
          {p.with ? <div className="wg-sub">with {s(p.with)}</div> : null}
        </div>
      </div>
      <p className="wg-summary">{s(p.summary)}</p>
      <ol className="wg-thread">
        {msgs.map((m, k) => (
          <li key={k} className={`wg-row ${s(m.who) === 'me' ? 'me' : 'them'}`} style={i(k)}>
            <span className="wg-node" aria-hidden="true" />
            <span className="wg-who">{s(m.who) === 'me' ? 'You' : s(m.name) || 'Them'}</span>
            <span className="wg-gist">{s(m.gist)}</span>
            {m.date ? <span className="wg-date">{fmtDate(s(m.date))}</span> : null}
          </li>
        ))}
      </ol>
      {asks.length > 0 && (
        <div className="wg-asks">
          <span className="wg-label">Open asks</span>
          {asks.map((a, k) => (
            <span key={k} className="wg-ask" style={i(k + msgs.length)}>
              {a}
            </span>
          ))}
        </div>
      )}
    </Shell>
  );
}

const URG: Record<string, [string, number]> = { now: ['Now', 0], today: ['Today', 1], later: ['Later', 2], fyi: ['FYI', 3] };
function InboxTriage({ p, ask }: { p: P; ask: Ask }) {
  const emails = list(p.emails).sort((a, b) => (URG[s(a.urgency)]?.[1] ?? 9) - (URG[s(b.urgency)]?.[1] ?? 9));
  const hot = emails.filter((e) => s(e.urgency) === 'now' || s(e.urgency) === 'today').length;
  return (
    <Shell kicker={`Inbox // ${emails.length} scanned`} title={s(p.title) || 'Inbox'} tone={hot ? 'warn' : 'accent'} tag={<span className="wg-count">{hot}<small> need you</small></span>} actions={p.actions} ask={ask}>
      <ul className="wg-list">
        {emails.map((e, k) => (
          <li key={k} className={`wg-row wg-mailrow u-${s(e.urgency) || 'later'}`} style={i(k)}>
            <span className="wg-urg">{URG[s(e.urgency)]?.[0] ?? s(e.urgency)}</span>
            <div className="wg-min">
              <div className="wg-line">
                <b>{s(e.from)}</b>
                <span className="wg-dim">{s(e.subject)}</span>
              </div>
              {e.gist ? <div className="wg-sub">{s(e.gist)}</div> : null}
            </div>
            <span className="wg-date">
              {s(e.age)}
              {e.source ? <em>{SRC[s(e.source)] ?? s(e.source)}</em> : null}
            </span>
          </li>
        ))}
      </ul>
    </Shell>
  );
}

function TaskList({ p, ask }: { p: P; ask: Ask }) {
  const color = useBucketColor();
  const tasks = list(p.tasks);
  const done = tasks.filter((t) => s(t.status) === 'done').length;
  return (
    <Shell kicker={`Tasks // ${done}/${tasks.length} done`} title={s(p.title) || 'Tasks'} tag={<Ring value={tasks.length ? done / tasks.length : 0} size={34} stroke={3} />} actions={p.actions} ask={ask}>
      <ul className="wg-list">
        {tasks.map((t, k) => {
          const st = s(t.status) || 'open';
          return (
            <li key={k} className={`wg-row wg-task t-${st}`} style={{ ...i(k), ['--b' as string]: color(s(t.bucket) || undefined) }}>
              <span className="wg-check" aria-hidden="true" />
              <div className="wg-min">
                <div className="wg-line">
                  <span className="wg-ttl">{s(t.title)}</span>
                  {st === 'new' && <span className="wg-pill p-accent">New</span>}
                </div>
                {t.note ? <div className="wg-sub">{s(t.note)}</div> : null}
              </div>
              {t.bucket ? <span className="wg-bucket">{s(t.bucket)}</span> : null}
              {t.due ? <span className={`wg-date ${st === 'overdue' ? 'late' : ''}`}>{fmtDate(s(t.due))}</span> : null}
            </li>
          );
        })}
      </ul>
    </Shell>
  );
}

const mins = (hm: string) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hm);
  return m ? +m[1] * 60 + +m[2] : NaN;
};
function DayTimeline({ p, ask }: { p: P; ask: Ask }) {
  const color = useBucketColor();
  const items = list(p.items)
    .map((it): P & { a: number; b: number } => ({ ...it, a: mins(s(it.start)), b: mins(s(it.end)) }))
    .filter((it) => !isNaN(it.a))
    .sort((x, y) => x.a - y.a);
  const lo = Math.floor(Math.min(...items.map((x) => x.a), 8 * 60) / 60) * 60;
  const hi = Math.ceil(Math.max(...items.map((x) => (isNaN(x.b) ? x.a + 60 : x.b)), lo + 240) / 60) * 60;
  const span = hi - lo;
  const [today] = useState(() => new Date().toLocaleDateString('en-CA'));
  const isToday = !p.date || s(p.date) === today;
  const [nowM] = useState(() => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  });
  const hours: number[] = [];
  for (let h = lo; h <= hi; h += 60) hours.push(h);
  const pct = (m: number) => `${((m - lo) / span) * 100}%`;
  return (
    <Shell kicker={`Timeline // ${p.date ? fmtDate(s(p.date)) : 'Today'}`} tone="now" actions={p.actions} ask={ask}>
      <div className="wg-tl">
        <div className="wg-tl-axis">
          {hours.map((h) => (
            <span key={h} style={{ left: pct(h) }}>
              {String((h / 60) % 24).padStart(2, '0')}
            </span>
          ))}
        </div>
        <div className="wg-tl-track">
          {hours.map((h) => (
            <i key={h} className="wg-tl-grid" style={{ left: pct(h) }} />
          ))}
          {isToday && nowM > lo && nowM < hi && <i className="wg-tl-now" style={{ left: pct(nowM) }} />}
        </div>
        <ul className="wg-tl-items">
          {items.map((it, k) => {
            const b = isNaN(it.b) ? it.a + 30 : it.b;
            return (
              <li key={k} className={`wg-tl-item k-${s(it.kind) || 'event'}`} style={{ ...i(k), ['--b' as string]: s(it.kind) === 'free' ? 'var(--faint)' : color(s(it.bucket) || undefined) }}>
                <span className="wg-tl-time">
                  {s(it.start)}
                  {it.end ? `–${s(it.end)}` : ''}
                </span>
                <span className="wg-tl-bar">
                  <span className="wg-tl-fill" style={{ left: pct(it.a), width: `${Math.max(1.5, ((b - it.a) / span) * 100)}%` }} />
                </span>
                <span className="wg-tl-title">{s(it.title)}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </Shell>
  );
}

function Focus({ p, ask }: { p: P; ask: Ask }) {
  const color = useBucketColor();
  const c = color(s(p.bucket) || undefined);
  const prog = p.progress == null ? null : n(p.progress);
  return (
    <Shell kicker="Priority one // focus" actions={p.actions} ask={ask}>
      <div className="wg-focus" style={{ ['--b' as string]: c }}>
        <Ring value={prog ?? 1} size={92} stroke={6} color={c}>
          <span className="wg-ring-num">{prog == null ? '01' : `${Math.round(prog * 100)}%`}</span>
        </Ring>
        <div className="wg-min">
          <div className="wg-focus-title">{s(p.title)}</div>
          <div className="wg-meta">
            {p.bucket ? <span className="wg-bucket">{s(p.bucket)}</span> : null}
            {p.due ? <span className="wg-date">Due {fmtDate(s(p.due))}</span> : null}
          </div>
          {p.why ? <p className="wg-sub">{s(p.why)}</p> : null}
        </div>
      </div>
      <div className="wg-next">
        <span className="wg-label">Next step</span>
        <span>{s(p.next_step)}</span>
      </div>
    </Shell>
  );
}

function Draft({ p, ask }: { p: P; ask: Ask }) {
  const body = s(p.body);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let k = 0;
    const id = setInterval(() => {
      k = Math.min(body.length, k + Math.max(3, Math.ceil(body.length / 60)));
      setShown(k);
      if (k >= body.length) clearInterval(id);
    }, 16);
    return () => clearInterval(id);
  }, [body]);
  const saved = s(p.saved_in);
  return (
    <Shell kicker={`Draft // ${saved && saved !== 'not_saved' ? `saved in ${SRC[saved] ?? saved}` : 'not saved'}`} tone="now" tag={saved && saved !== 'not_saved' ? <span className="wg-pill p-accent">Saved</span> : <span className="wg-pill p-muted">Preview</span>} actions={p.actions} ask={ask}>
      <div className="wg-draft">
        {p.to ? (
          <div className="wg-field">
            <span>To</span>
            {s(p.to)}
          </div>
        ) : null}
        <div className="wg-field">
          <span>Subject</span>
          {s(p.subject)}
        </div>
        <pre className="wg-draft-body">
          {body.slice(0, shown)}
          {shown < body.length && <i className="wg-caret" />}
        </pre>
      </div>
    </Shell>
  );
}

function Person({ p, ask }: { p: P; ask: Ask }) {
  const items = list<string>(p.open_items);
  return (
    <Shell kicker="Contact // profile" actions={p.actions} ask={ask}>
      <div className="wg-person">
        <div className="wg-avatar">
          <span className="wg-orbit" aria-hidden="true" />
          {initials(s(p.name))}
        </div>
        <div className="wg-min">
          <div className="wg-focus-title">{s(p.name)}</div>
          <div className="wg-sub">{[s(p.role), s(p.org)].filter(Boolean).join(' · ')}</div>
          {p.email ? <div className="wg-mono">{s(p.email)}</div> : null}
        </div>
      </div>
      {p.context ? <p className="wg-summary">{s(p.context)}</p> : null}
      <div className="wg-kv">
        {p.last_contact ? (
          <div>
            <span className="wg-label">Last contact</span>
            {fmtDate(s(p.last_contact))}
          </div>
        ) : null}
        {items.length > 0 && (
          <div>
            <span className="wg-label">Open</span>
            <div className="wg-asks inline">
              {items.map((a, k) => (
                <span key={k} className="wg-ask" style={i(k)}>
                  {a}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </Shell>
  );
}

function Stat({ st, k }: { st: P; k: number }) {
  const target = n(st.value);
  const v = useCount(target);
  const dec = Number.isInteger(target) ? 0 : 1;
  return (
    <div className={`wg-stat tn-${s(st.tone) || 'neutral'}`} style={i(k)}>
      <span className="wg-label">{s(st.label)}</span>
      <span className="wg-stat-v">
        {v.toFixed(dec)}
        {st.unit ? <small>{s(st.unit)}</small> : null}
      </span>
      {st.delta ? <span className="wg-delta">{s(st.delta)}</span> : null}
      <span className="wg-spark" aria-hidden="true" />
    </div>
  );
}
function Stats({ p, ask }: { p: P; ask: Ask }) {
  const stats = list(p.stats).slice(0, 4);
  return (
    <Shell kicker={`Telemetry // ${s(p.title) || 'Now'}`} actions={p.actions} ask={ask}>
      <div className="wg-stats" style={{ gridTemplateColumns: `repeat(${Math.max(1, stats.length)}, minmax(0, 1fr))` }}>
        {stats.map((st, k) => (
          <Stat key={k} st={st} k={k} />
        ))}
      </div>
    </Shell>
  );
}

function Goals({ p, ask }: { p: P; ask: Ask }) {
  const color = useBucketColor();
  const goals = list(p.goals);
  return (
    <Shell kicker={`Goals // ${goals.length} tracked`} title={s(p.title) || undefined} actions={p.actions} ask={ask}>
      <ul className="wg-list">
        {goals.map((g, k) => {
          const v = Math.max(0, Math.min(1, n(g.progress)));
          return (
            <li key={k} className="wg-row wg-goal" style={{ ...i(k), ['--b' as string]: color(s(g.bucket) || undefined), ['--v' as string]: v }}>
              <div className="wg-line">
                <span className="wg-ttl">{s(g.title)}</span>
                <span className="wg-mono">{Math.round(v * 100)}%</span>
              </div>
              <div className="wg-bar">
                <span />
              </div>
              <div className="wg-meta">
                {g.bucket ? <span className="wg-bucket">{s(g.bucket)}</span> : null}
                {g.total ? <span className="wg-date">{n(g.done)}/{n(g.total)} milestones</span> : null}
                {g.target ? <span className="wg-date">Target {fmtDate(s(g.target))}</span> : null}
              </div>
            </li>
          );
        })}
      </ul>
    </Shell>
  );
}

const REGISTRY: Record<string, (x: { p: P; ask: Ask }) => ReactNode> = {
  email_thread: EmailThread,
  inbox_triage: InboxTriage,
  task_list: TaskList,
  day_timeline: DayTimeline,
  focus: Focus,
  draft: Draft,
  person: Person,
  stats: Stats,
  goals: Goals,
};

export function Widget({ w, ask }: { w: WidgetBlock; ask: Ask }) {
  const C = REGISTRY[w.type];
  if (!C) return null;
  return <C p={w.props ?? {}} ask={ask} />;
}
