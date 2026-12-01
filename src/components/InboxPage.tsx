// Needs-reply inbox (inside Claude): every email waiting on you, one at a time.
import { useEffect, useMemo, useState } from 'react';
import { markHandled, readEmail, refreshInbox, saveDraft, setTriage, unhandle, useInbox, visibleEmails, writeReply, type Email } from '../lib/inbox';
import { addDays } from '../lib/schedule';
import { todayStr } from '../lib/core';
import { bedtimeInfo } from '../lib/bedtime';

const SRC = { outlook: 'Outlook', gmail: 'Gmail' };

function waited(iso: string) {
  const h = (Date.now() - new Date(iso).getTime()) / 36e5;
  if (h < 1) return 'just now';
  if (h < 24) return `${Math.floor(h)}h`;
  return `${Math.floor(h / 24)}d`;
}

function Detail({ e, onNext }: { e: Email; onNext: () => void }) {
  const inbox = useInbox();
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
      markHandled(e.key, { state: 'drafted', link });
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
      else if (ev.key === 's') markHandled(e.key, { state: 'snoozed', until: addDays(todayStr(), 1) }), onNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <article className="mail-detail" key={e.key}>
      <header className="mail-head">
        <div className="mail-from">
          <span className={`src-dot ${e.source}`} />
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
            <button className="btn ghost" onClick={() => (markHandled(e.key, { state: 'done' }), onNext())} title="Already handled, or no reply needed">
              Done <kbd>E</kbd>
            </button>
            <button className="btn ghost" onClick={() => (markHandled(e.key, { state: 'snoozed', until: addDays(todayStr(), 1) }), onNext())}>
              Tomorrow <kbd>S</kbd>
            </button>
          </div>
        </>
      ) : (
        <div className="reply-box">
          <div className="label">Your reply {e.source === 'outlook' ? '(saves to Outlook drafts)' : '(saves to Gmail drafts)'}</div>
          <textarea className="reply-text" value={busy === 'writing' ? 'Writing…' : draft} onChange={(x) => setDraft(x.target.value)} disabled={busy === 'writing'} rows={12} />
          {err && <p className="danger small-text">{err}</p>}
          <div className="mail-actions">
            <button className="btn" onClick={save} disabled={!draft.trim() || busy !== ''}>
              {busy === 'saving' ? 'Saving…' : 'Save draft'}
            </button>
            <input className="ask-input" value={ask} onChange={(x) => setAsk(x.target.value)} onKeyDown={(x) => x.key === 'Enter' && write()} placeholder="Change it: shorter, more formal, say no politely…" />
            <button className="btn ghost" onClick={write} disabled={busy !== ''}>
              Rewrite
            </button>
            <button className="link small" onClick={() => setMode('read')}>
              Back
            </button>
          </div>
          <p className="muted small-text">Jarvis never sends. Open the draft in {SRC[e.source]} to send it.</p>
        </div>
      )}
    </article>
  );
}

export function InboxPage() {
  const inbox = useInbox();
  const { needs, skipped, doneToday } = useMemo(() => visibleEmails(inbox), [inbox]);
  const [sel, setSel] = useState('');
  const [showSkipped, setShowSkipped] = useState(false);
  const [now, setNow] = useState(Date.now());
  const recent = Object.entries(inbox.handled)
    .filter(([, h]) => h.day === todayStr() && h.state === 'drafted' && h.link)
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
              return (
                <li key={e.key}>
                  <button className={`mail-row ${selected?.key === e.key ? 'on' : ''} ${t?.priority === 'high' ? 'hi' : ''}`} onClick={() => setSel(e.key)}>
                    <span className={`src-dot ${e.source}`} title={SRC[e.source]} />
                    <span className="mail-row-main">
                      <span className="mail-row-top">
                        <span className="mail-row-from">{e.fromName}</span>
                        <span className="mail-row-age">{waited(e.date)}</span>
                      </span>
                      <span className="mail-row-subj">{e.subject}</span>
                      {t?.why && <span className="mail-row-why">{t.why}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {recent.length > 0 && (
            <div className="drafted">
              <div className="label">Drafted today · open to send</div>
              {recent.map(({ e, h }) => (
                <div key={e!.key} className="drafted-row">
                  <a href={h.link} target="_blank" rel="noreferrer">
                    {e!.fromName}: {e!.subject}
                  </a>
                  <button className="link small" onClick={() => unhandle(e!.key)}>
                    Undo
                  </button>
                </div>
              ))}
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
