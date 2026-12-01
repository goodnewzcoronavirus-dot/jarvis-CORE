// Settings when Jarvis runs inside Claude (artifact / desktop app).
import { useEffect, useState } from 'react';
import { retry, useSync } from '../lib/sync';
import { getDesktop } from '../lib/claude';
import { importPlan, setPrefs, usePlan } from '../lib/plan';
import { ask, tell } from './Dialog';
import { AppleCalendarCard } from './AppleCalendarCard';
import { setInboxPrefs, useInbox } from '../lib/inbox';
import { notificationState, requestNotifications } from '../lib/bedtime';

function BedtimeCard() {
  const { prefs } = useInbox();
  const [notif, setNotif] = useState('unavailable');
  useEffect(() => {
    notificationState().then(setNotif);
  }, []);
  return (
    <section className="card">
      <h2>Bedtime inbox</h2>
      <p className="muted">Every email that needs a reply should be handled before bed. Jarvis reminds you an hour before and at bedtime.</p>
      <div className="form-row">
        <label className="field inline-field">
          Bedtime
          <input type="time" value={prefs.bedtime} onChange={(e) => e.target.value && setInboxPrefs({ bedtime: e.target.value })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={prefs.remind} onChange={(e) => setInboxPrefs({ remind: e.target.checked })} /> Remind me
        </label>
      </div>
      <label className="field">
        Sign replies as
        <input value={prefs.signature} onChange={(e) => setInboxPrefs({ signature: e.target.value })} />
      </label>
      {notif === 'granted' ? (
        <p className="muted">Desktop notifications are on.</p>
      ) : notif === 'prompt' || notif === 'denied' ? (
        <div className="row-actions">
          <button className="btn small ghost" onClick={async () => setNotif(await requestNotifications())}>
            Turn on desktop notifications
          </button>
        </div>
      ) : (
        <p className="muted">Reminders show inside Jarvis. Install it as an app for real notifications.</p>
      )}
    </section>
  );
}

export function useInstall() {
  const [state, setState] = useState<'loading' | 'available' | 'installed' | 'none'>('loading');
  const [request, setRequest] = useState<null | (() => Promise<unknown>)>(null);
  useEffect(() => {
    let live = true;
    getDesktop().then(async (d) => {
      if (!live) return;
      if (!d) return setState('none');
      if (d.fs) return setState('installed'); // already running as the desktop app
      const s = await d.install?.state().catch(() => 'none');
      if (!live) return;
      setState(s === 'available' ? 'available' : s === 'installed' ? 'installed' : 'none');
      if (d.install) setRequest(() => () => d.install!.request());
    });
    return () => {
      live = false;
    };
  }, []);
  return { state, install: request };
}

export function ClaudeSettings({ calError }: { calError?: string }) {
  const cloud = useSync();
  const plan = usePlan();
  const { state, install } = useInstall();

  return (
    <div className="page settings">
      <header className="page-head">
        <h1>Settings</h1>
      </header>

      <section className="card">
        <h2>Jarvis Cloud</h2>
        {cloud.status === 'ok' || cloud.status === 'syncing' ? (
          <p>
            <span className={`sync-dot s-${cloud.status} inline`} /> Synced through your Jarvis connector. Edits here, in Claude chats and on the web app all land in the same plan.
          </p>
        ) : (
          <>
            <p className="danger">{cloud.lastError || 'Not connected yet.'}</p>
            <div className="row-actions">
              <button className="btn small" onClick={() => retry()}>
                Retry
              </button>
            </div>
          </>
        )}
      </section>

      <section className="card">
        <h2>Desktop app</h2>
        {state === 'installed' ? (
          <p className="muted">Jarvis is installed as an app on this computer.</p>
        ) : state === 'available' && install ? (
          <>
            <p className="muted">Give Jarvis its own window and taskbar icon, outside the chat.</p>
            <div className="row-actions">
              <button className="btn small" onClick={() => install()}>
                Install Jarvis
              </button>
            </div>
          </>
        ) : (
          <p className="muted">Open this page in the Claude desktop app for Windows or Mac to install Jarvis as its own app.</p>
        )}
      </section>

      <BedtimeCard />

      <AppleCalendarCard error={calError} />

      <section className="card">
        <h2>Daily load</h2>
        <p className="muted">How many tasks Jarvis plans per day.</p>
        <div className="seg">
          {[2, 3, 4, 5, 6, 8].map((n) => (
            <button key={n} className={plan.prefs.dailyCapacity === n ? 'on' : ''} onClick={() => setPrefs({ dailyCapacity: n })}>
              {n}
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>Restore a backup</h2>
        <label className="btn small ghost file-btn">
          Import backup file
          <input
            type="file"
            accept="application/json,.json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              if (!(await ask('Replace your whole plan with this backup? Claude and the web app will see the change too.', { okLabel: 'Replace' }))) return;
              try {
                importPlan(await f.text());
                tell('Backup imported.');
              } catch (err) {
                tell((err as Error).message);
              }
              e.target.value = '';
            }}
          />
        </label>
      </section>
    </div>
  );
}
