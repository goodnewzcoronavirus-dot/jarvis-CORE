// Needs-reply inbox (inside Claude): every email waiting on you, one at a time.
import { useEffect, useMemo, useState } from 'react';
import { markHandled, readEmail, refreshInbox, saveDraft, setTriage, unhandle, useInbox, visibleEmails, writeReply, type Email } from '../lib/inbox';
import { addDays } from '../lib/schedule';
import { todayStr } from '../lib/core';
import { bedtimeInfo } from '../lib/bedtime';
import { usePlan } from '../lib/plan';
import type { CSSProperties } from 'react';

const NEUTRAL = '#5b6f87';
function useBucketOf() {
  const plan = usePlan();
  const inbox = useInbox();
  return (e: Email) => {
    const b = plan.buckets.find((x) => x.id === inbox.triage[e.key]?.bucketId);
    return { id: b?.id ?? '', name: b?.name ?? 'Unsorted', color: b?.color ?? NEUTRAL };
  };
}
const tint = (c: string) => ({ '--c': c }) as CSSProperties;

const SRC = { outlook: 'Outlook', gmail: 'Gmail' };

function waited(iso: string) {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '';
  const m = ms / 6e4;
  if (m < 2) return 'just now';
  if (m < 60) return `${Math.floor(m)}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

function Detail({ e, onNext }: { e: Email; onNext: () => void }) {
  const inbox = useInbox();
  const plan = usePlan();
  const bucket = useBucketOf()(e);
  const t = inbox.triage[e.key];
  const [body, setBody] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ to?: string; subject?: string }>({});
  const [loadErr, setLoadErr] = useState('');
  const [mode, setMode] = useState<'read' | 'reply'>('read');
  const [ask, setAsk] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<'' | 'writing' | 'saving'>('');
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    setBody(null);
    setLoadErr('');
    setMode('read');
    setDraft('');
    setAsk('');
    setErr('');
    readEmail(e)
      .then((r) => {
        if (!live) return;
        setBody(r.body || e.snippet);
        setMeta({ to: r.to, subject: r.subject });
      })
      .catch((x) => live && (setLoadErr((x as Error).message || 'Could not open this email.'), setBody(e.snippet)));
    return () => {
      live = false;
    };
  }, [e]);

  const write = async () => {
    setMode('reply');
    setBusy('writing');
    setErr('');
    try {
      setDraft(await writeReply(e, body ?? e.snippet, ask));
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy('');
    }
  };
  const save = async () => {
    setBusy('saving');
    setErr('');
    try {
      const link = await saveDraft(e, draft, meta.to, meta.subject);
      markHandled(e.key, { state: 'drafted', link, preview: draft.slice(0, 280), to: e.fromName });
      onNext();
    } catch (x) {
      setErr((x as Error).message || 'Could not save the draft.');
    } finally {
      setBusy('');
    }
  };

  // Keyboard: R reply, E done, S snooze.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const el = ev.target as HTMLElement;
      if (el.closest('input, textarea, select, .modal') || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key === 'r' && mode === 'read') {
        ev.preventDefault();
        write();
      } else if (ev.key === 'e') markHandled(e.key, { state: 'done' }), onNext();
      else if (ev.key === 'n') markHandled(e.key, { state: 'noreply' }), onNext();
      else if (ev.key === 's') markHandled(e.key, { state: 'snoozed', until: addDays(todayStr(), 1) }), onNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <article className="mail-detail" key={e.key} style={tint(bucket.color)}>
      <header className="mail-head">
        <div className="mail-from">
          <label className="bucket-pick" title="Which part of your life this belongs to">
            <span className="bucket-swatch" />
            <select value={bucket.id} onChange={(x) => setTriage(e.key, { bucketId: x.target.value || undefined })}>
              <option value="">Unsorted</option>
              {plan.buckets.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <strong>{e.fromName}</strong>
          <span className="muted">{e.from}</span>
        </div>
        <h2>{e.subject}</h2>
        <div className="mail-meta">
          <span>
            {SRC[e.source]} · {new Date(e.date).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · waiting {waited(e.date)}
          </span>
          {t?.why && <span className={`why ${t.priority}`}>{t.why}</span>}
          {e.link && (
            <a className="link small" href={e.link} target="_blank" rel="noreferrer">
              Open in {SRC[e.source]} ↗
            </a>
          )}
        </div>
      </header>

      {mode === 'read' ? (
        <>
          <div className="mail-body">{body === null ? <span className="muted">Opening…</span> : body}</div>
          {loadErr && <p className="danger small-text">{loadErr}</p>}
          <div className="mail-actions">
            <input className="ask-input" value={ask} onChange={(x) => setAsk(x.target.value)} onKeyDown={(x) => x.key === 'Enter' && write()} placeholder="What do you want to say? (optional, e.g. yes, Thursday works)" />
            <button className="btn" onClick={write}>
              Write reply <kbd>R</kbd>
            </button>
            <button className="btn ghost" onClick={() => (markHandled(e.key, { state: 'noreply' }), onNext())} title="This doesn't need a response">
              No response <kbd>N</kbd>
            </button>
            <button className="btn ghost" onClick={() => (markHandled(e.key, { state: 'done' }), onNext())} title="Already replied somewhere else">
              Replied <kbd>E</kbd>
            </button>
            <button className="btn ghost subtle" onClick={() => (markHandled(e.key, { state: 'snoozed', until: addDays(todayStr(), 1) }), onNext())}>
              Tomorrow <kbd>S</kbd>
            </button>
          </div>
        </>
      ) : (
        <div className="reply-box">
          <div className="letter">
            <div className="letter-head">
              <div className="letter-row">
                <span className="letter-k">To</span>
                <span>
                  {e.fromName} <span className="muted">&lt;{(meta.to ?? e.from).match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? e.from}&gt;</span>
                </span>
              </div>
              <div className="letter-row">
                <span className="letter-k">Subject</span>
                <span>{/^re:/i.test(meta.subject ?? e.subject) ? (meta.subject ?? e.subject) : `Re: ${meta.subject ?? e.subject}`}</span>
              </div>
              <div className="letter-row">
                <span className="letter-k">Via</span>
                <span className="muted">
                  {SRC[e.source]} drafts · {bucket.name}
                </span>
              </div>
            </div>
            {busy === 'writing' ? (
              <div className="letter-skeleton" aria-label="Writing">
                <i style={{ width: '38%' }} />
                <i style={{ width: '92%' }} />
                <i style={{ width: '86%' }} />
                <i style={{ width: '64%' }} />
                <i style={{ width: '30%' }} />
              </div>
            ) : (
              <textarea className="letter-body" value={draft} onChange={(x) => setDraft(x.target.value)} rows={11} spellCheck />
            )}
            <div className="letter-foot">
              <span className="muted small-text">{draft ? `${draft.trim().split(/\s+/).length} words` : ''}</span>
              <span className="muted small-text">Saved as a draft. Jarvis never sends.</span>
            </div>
          </div>
          {err && <p className="danger small-text">{err}</p>}
          <div className="mail-actions">
            <button className="btn" onClick={save} disabled={!draft.trim() || busy !== ''}>
              {busy === 'saving' ? 'Saving…' : `Save to ${SRC[e.source]}`}
            </button>
            <input className="ask-input" value={ask} onChange={(x) => setAsk(x.target.value)} onKeyDown={(x) => x.key === 'Enter' && write()} placeholder="Change it: shorter, more formal, say no politely…" />
            <button className="btn ghost" onClick={write} disabled={busy !== ''}>
              Rewrite
            </button>
            <button className="link small" onClick={() => setMode('read')}>
              Back
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

export function InboxPage() {
  const inbox = useInbox();
  const bucketOf = useBucketOf();
  const { needs, skipped, doneToday } = useMemo(() => visibleEmails(inbox), [inbox]);
  const [sel, setSel] = useState('');
  const [showSkipped, setShowSkipped] = useState(false);
  const [now, setNow] = useState(Date.now());
  const recent = Object.entries(inbox.handled)
    .filter(([, h]) => h.day === todayStr() && h.state === 'drafted')
    .map(([k, h]) => ({ e: inbox.emails.find((x) => x.key === k), h }))
    .filter((x) => x.e);

  useEffect(() => {
    if (Date.now() - inbox.lastLoaded > 5 * 60 * 1000) refreshInbox();
    const t = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = needs.find((e) => e.key === sel) ?? skipped.find((e) => e.key === sel) ?? needs[0];
  const next = () => {
    const i = needs.findIndex((e) => e.key === selected?.key);
    setSel(needs[i + 1]?.key ?? needs[i - 1]?.key ?? '');
  };

  // J/K to move through the list.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const el = ev.target as HTMLElement;
      if (el.closest('input, textarea, select, .modal') || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const i = needs.findIndex((e) => e.key === selected?.key);
      if (ev.key === 'j' || ev.key === 'ArrowDown') setSel(needs[Math.min(needs.length - 1, i + 1)]?.key ?? '');
      else if (ev.key === 'k' || ev.key === 'ArrowUp') setSel(needs[Math.max(0, i - 1)]?.key ?? '');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const bed = bedtimeInfo(inbox.prefs.bedtime, now);
  const total = needs.length + doneToday;
  const pct = total ? Math.round((doneToday / total) * 100) : 100;

  return (
    <div className="inbox-page">
      <header className="inbox-head">
        <div>
          <h1>Inbox</h1>
          <p className="muted">
            {needs.length === 0 ? 'Nothing waiting on you.' : `${needs.length} waiting on a reply`}
            {inbox.triaging && ' · sorting…'}
          </p>
        </div>
        <div className="bed-meter" title="Emails addressed today">
          <div className="bed-row">
            <span className="bed-label">Before bed · {bed.label}</span>
            <span className="mono">{needs.length === 0 ? 'clear' : bed.passed ? 'past bedtime' : `${bed.left} left`}</span>
          </div>
          <div className="bed-bar">
            <i style={{ width: `${pct}%` }} />
          </div>
          <span className="muted mono small-text">
            {doneToday} done today · {needs.length} to go
          </span>
        </div>
        <button className="btn ghost small" onClick={() => refreshInbox()} disabled={inbox.loading}>
          {inbox.loading ? 'Checking…' : 'Refresh'}
        </button>
      </header>

      {(inbox.errors.outlook || inbox.errors.gmail) && (
        <div className="src-errors">
          {inbox.errors.outlook && <span>Outlook: {inbox.errors.outlook}</span>}
          {inbox.errors.gmail && <span>Gmail: {inbox.errors.gmail}</span>}
        </div>
      )}

      <div className="inbox-body">
        <aside className="mail-list">
          {needs.length === 0 && !inbox.loading && (
            <div className="inbox-clear">
              <div className="big-num">0</div>
              <p>Inbox addressed. Go to sleep.</p>
            </div>
          )}
          {inbox.loading && inbox.emails.length === 0 && <p className="muted pad">Checking Outlook and Gmail…</p>}
          <ul>
            {needs.map((e) => {
              const t = inbox.triage[e.key];
              const b = bucketOf(e);
              return (
                <li key={e.key}>
                  <button className={`mail-row ${selected?.key === e.key ? 'on' : ''} ${t?.priority === 'high' ? 'hi' : ''}`} style={tint(b.color)} onClick={() => setSel(e.key)}>
                    <span className="mail-row-main">
                      <span className="mail-row-top">
                        <span className="mail-row-from">{e.fromName}</span>
                        <span className="mail-row-age" title={new Date(e.date).toLocaleString()}>
                          {waited(e.date)}
                        </span>
                      </span>
                      <span className="mail-row-subj">{e.subject}</span>
                      <span className="mail-row-tags">
                        <span className="mail-bucket">{b.name}</span>
                        <span className={`src-tag ${e.source}`}>{SRC[e.source]}</span>
                        {t?.why && <span className="mail-row-why">{t.why}</span>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {recent.length > 0 && (
            <div className="drafted">
              <div className="label">Drafted today · open to send</div>
              {recent.map(({ e, h }) => {
                const b = bucketOf(e!);
                return (
                  <div key={e!.key} className="draft-card" style={tint(b.color)}>
                    <div className="draft-card-top">
                      <span className="draft-to">To {h.to ?? e!.fromName}</span>
                      <span className="mail-bucket">{b.name}</span>
                    </div>
                    <div className="draft-subj">Re: {e!.subject.replace(/^re:\s*/i, '')}</div>
                    {h.preview && <p className="draft-preview">{h.preview.replace(/\s*\n\s*/g, " ")}</p>}
                    <div className="draft-actions">
                      {h.link ? (
                        <a className="link small" href={h.link} target="_blank" rel="noreferrer">
                          Open in {SRC[e!.source]} to send ↗
                        </a>
                      ) : (
                        <span className="muted small-text">In your {SRC[e!.source]} drafts</span>
                      )}
                      <button className="link small muted-link" onClick={() => unhandle(e!.key)}>
                        Undo
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {skipped.length > 0 && (
            <div className="skipped">
              <button className="link small" onClick={() => setShowSkipped(!showSkipped)}>
                {showSkipped ? 'Hide' : 'Show'} {skipped.length} that don’t need a reply
              </button>
              {showSkipped &&
                skipped.map((e) => (
                  <div key={e.key} className="skipped-row">
                    <span>
                      {e.fromName}: {e.subject}
                    </span>
                    <button className="link small" onClick={() => setTriage(e.key, { needsReply: true, why: 'You flagged this' })}>
                      Needs reply
                    </button>
                  </div>
                ))}
            </div>
          )}
        </aside>
        <section className="mail-pane">{selected ? <Detail e={selected} onNext={next} /> : <div className="empty"><p>Pick an email.</p></div>}</section>
      </div>
    </div>
  );
}
