// Apple/iCloud calendar events, read by Jarvis Cloud from the calendar's share link.
import { useCallback, useEffect, useState } from 'react';
import type { CalEvent } from './google';
import { getConfig, IN_CLAUDE, tool, useSync } from './sync';
import { todayStr } from './core';
import { setPrefs } from './plan';

interface ServerEvent {
  id: string;
  title: string;
  date: string;
  start?: string;
  end?: string;
  allDay: boolean;
  location?: string;
}
interface Resp {
  connected: boolean;
  events: ServerEvent[];
}

const toCal = (e: ServerEvent): CalEvent => ({
  id: 'apple:' + e.id,
  title: e.title,
  start: e.allDay ? e.date : `${e.date}T${e.start ?? '00:00'}:00`,
  end: e.allDay ? e.date : `${e.date}T${e.end ?? e.start ?? '00:00'}:00`,
  allDay: e.allDay,
  location: e.location,
});

async function fetchEvents(from: string, days: number): Promise<Resp> {
  if (IN_CLAUDE) return tool<Resp>('get_calendar_events', { from, days });
  const c = getConfig();
  if (!c) return { connected: false, events: [] };
  const res = await fetch(`${c.url}/api/calendar?from=${from}&days=${days}`, { headers: { Authorization: `Bearer ${c.token}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || `Calendar error ${res.status}`);
  return res.json();
}

export function useAppleCalendar(linked: boolean) {
  const cloud = useSync();
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!cloud.connected || !linked) return setEvents([]);
    try {
      // Two weeks back to six weeks ahead covers the month and week views.
      const r = await fetchEvents(todayStr(-14), 62);
      setEvents(r.connected ? r.events.map(toCal) : []);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [cloud.connected, linked]);
  useEffect(() => {
    load();
    const t = window.setInterval(() => document.visibilityState === 'visible' && load(), 10 * 60 * 1000);
    return () => window.clearInterval(t);
  }, [load]);
  return { events, error, reload: load };
}

export async function linkCalendar(url: string): Promise<void> {
  if (IN_CLAUDE) {
    await tool('set_calendar_link', { url });
    return;
  }
  setPrefs({ calendarUrl: url.trim() });
}
