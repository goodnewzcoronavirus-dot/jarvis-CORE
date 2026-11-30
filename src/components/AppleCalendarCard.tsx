import { useState } from 'react';
import { usePlan } from '../lib/plan';
import { linkCalendar } from '../lib/applecal';
import { useSync } from '../lib/sync';

// Apple Calendar via a shared iCloud calendar link (works from Windows too).
export function AppleCalendarCard({ error }: { error?: string }) {
  const plan = usePlan();
  const cloud = useSync();
  const linked = plan.prefs.calendarUrl || '';
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const save = async (value: string) => {
    setBusy(true);
    setMsg('');
    try {
      await linkCalendar(value);
      setUrl('');
      setMsg(value ? 'Linked. Events show on the calendar in a moment.' : 'Unlinked.');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>Apple Calendar</h2>
      {!cloud.connected ? (
        <p className="muted">Connect Jarvis Cloud first. It reads your calendar so it works on any device.</p>
      ) : linked ? (
        <>
          <p>
            <span className="sync-dot s-ok inline" /> Linked. Your Apple events show next to your tasks (read only, refreshes every 10 minutes).
          </p>
          {error && <p className="danger">{error}</p>}
          <div className="row-actions">
            <button className="btn small ghost" disabled={busy} onClick={() => save('')}>
              Unlink
            </button>
          </div>
        </>
      ) : (
        <>
          <ol className="steps compact">
            <li>On your iPhone, open <strong>Calendar</strong> and tap <strong>Calendars</strong> at the bottom.</li>
            <li>
              Tap the <strong>ⓘ</strong> next to the calendar you use, turn on <strong>Public Calendar</strong>, then tap <strong>Share Link…</strong> and copy it.
            </li>
            <li>Paste it here (it starts with webcal://). Anyone with the link can see that calendar, so keep it private.</li>
          </ol>
          <label className="field">
            Calendar link
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="webcal://p01-caldav.icloud.com/published/2/…" />
          </label>
          <div className="row-actions">
            <button className="btn small" disabled={busy || !url.trim()} onClick={() => save(url)}>
              {busy ? 'Checking…' : 'Link calendar'}
            </button>
          </div>
        </>
      )}
      {msg && <p className="muted">{msg}</p>}
    </section>
  );
}
