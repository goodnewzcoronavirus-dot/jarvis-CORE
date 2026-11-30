// Minimal iCalendar (.ics) reader for a shared Apple/iCloud calendar link.
// Handles single events, all-day events and common repeat rules.
export interface CalEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD in the user's time zone
  start?: string; // HH:MM, absent for all-day
  end?: string;
  allDay: boolean;
  location?: string;
}

interface Raw {
  uid: string;
  summary: string;
  location?: string;
  start: Date;
  end?: Date;
  allDay: boolean;
  floating: boolean; // local wall time (TZID or no zone): use as-is
  rrule?: Record<string, string>;
  exdates: Set<string>;
  recurrenceId?: string;
}

function unfold(text: string): string[] {
  return text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
}

function unescape(v: string) {
  return v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}

// Parse DTSTART-like values. Floating/TZID times are kept as wall-clock in UTC fields.
function parseDate(value: string, params: string): { d: Date; allDay: boolean; floating: boolean } {
  const allDay = /VALUE=DATE(?!-)/i.test(params) || /^\d{8}$/.test(value);
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) throw new Error('bad date');
  const [, y, mo, da, h = '0', mi = '0', se = '0', z] = m;
  return { d: new Date(Date.UTC(+y, +mo - 1, +da, +h, +mi, +se)), allDay, floating: !z };
}

export function parseIcs(text: string): Raw[] {
  const out: Raw[] = [];
  let cur: Partial<Raw> | null = null;
  for (const line of unfold(text)) {
    if (line === 'BEGIN:VEVENT') {
      cur = { exdates: new Set() };
      continue;
    }
    if (line === 'END:VEVENT') {
      if (cur?.start && cur.uid !== undefined) out.push({ summary: '(no title)', allDay: false, floating: true, ...cur } as Raw);
      cur = null;
      continue;
    }
    if (!cur) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const head = line.slice(0, i);
    const value = line.slice(i + 1);
    const [name, ...rest] = head.split(';');
    const params = rest.join(';');
    try {
      switch (name.toUpperCase()) {
        case 'UID':
          cur.uid = value;
          break;
        case 'SUMMARY':
          cur.summary = unescape(value);
          break;
        case 'LOCATION':
          cur.location = unescape(value) || undefined;
          break;
        case 'DTSTART': {
          const p = parseDate(value, params);
          cur.start = p.d;
          cur.allDay = p.allDay;
          cur.floating = p.floating;
          break;
        }
        case 'DTEND':
          cur.end = parseDate(value, params).d;
          break;
        case 'RRULE':
          cur.rrule = Object.fromEntries(value.split(';').map((kv) => kv.split('=') as [string, string]));
          break;
        case 'EXDATE':
          for (const v of value.split(',')) cur.exdates!.add(v.slice(0, 8));
          break;
        case 'RECURRENCE-ID':
          cur.recurrenceId = value.slice(0, 8);
          break;
      }
    } catch {
      /* skip bad line */
    }
  }
  if (cur === null) return out;
  return out;
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');

// All start times of an event between from and to (inclusive window), capped.
function occurrences(e: Raw, from: Date, to: Date): Date[] {
  if (!e.rrule) return e.start <= to && (e.end ?? e.start) >= from ? [e.start] : [];
  const r = e.rrule;
  const freq = r.FREQ;
  const interval = Math.max(1, parseInt(r.INTERVAL || '1', 10));
  const count = r.COUNT ? parseInt(r.COUNT, 10) : Infinity;
  const until = r.UNTIL ? parseDate(r.UNTIL, '').d : null;
  const byDay = r.BYDAY ? r.BYDAY.split(',').map((d) => DAYS.indexOf(d.slice(-2))).filter((n) => n >= 0) : null;
  const res: Date[] = [];
  let n = 0;
  const push = (d: Date) => {
    n++;
    if (d >= from && d <= to && !e.exdates.has(ymd(d))) res.push(d);
  };
  const base = e.start;
  for (let step = 0; step < 2000 && n < count; step++) {
    let cands: Date[] = [];
    const t = new Date(base);
    if (freq === 'DAILY') t.setUTCDate(base.getUTCDate() + step * interval), (cands = [t]);
    else if (freq === 'WEEKLY') {
      const weekStart = new Date(base);
      weekStart.setUTCDate(base.getUTCDate() - base.getUTCDay() + step * 7 * interval);
      const days = byDay ?? [base.getUTCDay()];
      cands = days
        .slice()
        .sort()
        .map((wd) => {
          const d = new Date(weekStart);
          d.setUTCDate(weekStart.getUTCDate() + wd);
          return d;
        })
        .filter((d) => d >= base);
    } else if (freq === 'MONTHLY') t.setUTCMonth(base.getUTCMonth() + step * interval), (cands = [t]);
    else if (freq === 'YEARLY') t.setUTCFullYear(base.getUTCFullYear() + step * interval), (cands = [t]);
    else return e.start >= from && e.start <= to ? [e.start] : [];
    let done = false;
    for (const c of cands) {
      if ((until && c > until) || n >= count) {
        done = true;
        break;
      }
      if (c > to) {
        done = true;
        break;
      }
      push(c);
    }
    if (done) break;
  }
  return res;
}

function wall(d: Date, floating: boolean, tz: string): { date: string; time: string } {
  if (floating) return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export function eventsBetween(text: string, fromIso: string, days: number, tz: string): CalEvent[] {
  const raws = parseIcs(text);
  const from = new Date(fromIso + 'T00:00:00Z');
  from.setUTCDate(from.getUTCDate() - 1); // slack for time zone shifts
  const to = new Date(fromIso + 'T00:00:00Z');
  to.setUTCDate(to.getUTCDate() + days + 1);
  // Moved/edited single instances override their parent repeat.
  const overrides = new Set(raws.filter((r) => r.recurrenceId).map((r) => r.uid + r.recurrenceId));
  const lastIso = new Date(new Date(fromIso + 'T00:00:00Z').getTime() + (days - 1) * 86400000).toISOString().slice(0, 10);
  const out: CalEvent[] = [];
  for (const e of raws) {
    const dur = e.end ? e.end.getTime() - e.start.getTime() : 0;
    for (const s of occurrences(e, from, to)) {
      if (!e.recurrenceId && e.rrule && overrides.has(e.uid + ymd(s))) continue;
      const a = e.allDay ? { date: s.toISOString().slice(0, 10), time: '' } : wall(s, e.floating, tz);
      if (a.date < fromIso || a.date > lastIso) continue;
      const b = e.allDay || !dur ? null : wall(new Date(s.getTime() + dur), e.floating, tz);
      out.push({
        id: `${e.uid}@${a.date}${a.time}`,
        title: e.summary,
        date: a.date,
        start: e.allDay ? undefined : a.time,
        end: b && b.date === a.date ? b.time : undefined,
        allDay: e.allDay,
        location: e.location,
      });
    }
  }
  out.sort((x, y) => (x.date + (x.start ?? '')).localeCompare(y.date + (y.start ?? '')));
  return out.slice(0, 500);
}
