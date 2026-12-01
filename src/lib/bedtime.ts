// Bedtime inbox check: reminds you an hour before bed and at bedtime if emails
// still need a reply. Uses desktop notifications in the installed app, and an
// in-app banner everywhere else.
import { useEffect, useState } from 'react';
import { getInbox, refreshInbox, visibleEmails } from './inbox';
import { getDesktop } from './claude';
import { todayStr } from './core';

export function bedtimeInfo(bedtime: string, now = Date.now()) {
  const [h, m] = bedtime.split(':').map(Number);
  const d = new Date(now);
  const bed = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h || 22, m || 0).getTime();
  const mins = Math.round((bed - now) / 60000);
  const label = new Date(bed).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const left = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${Math.max(0, mins)}m`;
  return { mins, label, left, passed: mins < 0 };
}

const NKEY = 'jarvis-bedtime-notified';
function notified(): { day: string; early?: boolean; final?: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(NKEY) || 'null');
    if (v?.day === todayStr()) return v;
  } catch {
    /* ignore */
  }
  return { day: todayStr() };
}
function mark(which: 'early' | 'final') {
  try {
    localStorage.setItem(NKEY, JSON.stringify({ ...notified(), [which]: true }));
  } catch {
    /* ignore */
  }
}

type Notifier = { notification?: { show: (o: { body: string }) => Promise<void> }; app?: { dock?: { setBadge: (t: string) => Promise<boolean> } }; permissions?: { state: (n: 'notifications') => Promise<string> } };

async function notify(body: string): Promise<boolean> {
  const d = (await getDesktop()) as unknown as Notifier | null;
  if (!d?.notification) return false;
  const st = await d.permissions?.state('notifications').catch(() => 'unavailable');
  if (st !== 'granted') return false;
  return d.notification.show({ body }).then(() => true, () => false);
}

export function useBedtimeReminder(enabled: boolean): { banner: string; dismiss: () => void } {
  const [banner, setBanner] = useState('');
  useEffect(() => {
    if (!enabled) return;
    const tick = async () => {
      const s = getInbox();
      const { needs } = visibleEmails(s);
      const d = (await getDesktop()) as unknown as Notifier | null;
      d?.app?.dock?.setBadge(needs.length ? String(needs.length) : '').catch(() => {});
      if (!s.prefs.remind) return;
      const { mins, label } = bedtimeInfo(s.prefs.bedtime);
      const n = notified();
      if (mins <= 60 && mins > 0 && !n.early) {
        if (Date.now() - s.lastLoaded > 10 * 60 * 1000) await refreshInbox();
        const left = visibleEmails(getInbox()).needs.length;
        mark('early');
        if (left > 0) {
          const msg = `${left} email${left === 1 ? '' : 's'} still need a reply before bed (${label}).`;
          if (!(await notify(msg))) setBanner(msg);
        }
      } else if (mins <= 0 && mins > -120 && !n.final) {
        mark('final');
        const left = visibleEmails(getInbox()).needs.length;
        if (left > 0) {
          const msg = `Bedtime. ${left} email${left === 1 ? '' : 's'} left. Knock them out or snooze them to tomorrow.`;
          if (!(await notify(msg))) setBanner(msg);
        }
      }
    };
    tick();
    const t = window.setInterval(tick, 60000);
    return () => window.clearInterval(t);
  }, [enabled]);
  return { banner, dismiss: () => setBanner('') };
}

export async function requestNotifications(): Promise<string> {
  const d = (await getDesktop()) as unknown as { permissions?: { request: (n: string[]) => Promise<Record<string, string>> } } | null;
  if (!d?.permissions) return 'unavailable';
  const r = await d.permissions.request(['notifications']).catch(() => null);
  return r?.notifications ?? 'unavailable';
}

export async function notificationState(): Promise<string> {
  const d = (await getDesktop()) as unknown as Notifier | null;
  if (!d?.permissions) return 'unavailable';
  return d.permissions.state('notifications').catch(() => 'unavailable');
}
