// "Needs reply" inbox: pulls Outlook + Gmail through the viewer's connectors,
// asks Claude which emails actually need a personal reply, and tracks what has
// been handled today (for the bedtime check).
import { useSyncExternalStore } from 'react';
import { getMcp } from './sync';
import { getSample } from './claude';
import { todayStr } from './core';
import { getPlan } from './plan';

export type Source = 'outlook' | 'gmail';
export interface Email {
  key: string; // stable per latest message
  source: Source;
  id: string; // Outlook message id / Gmail message id of the latest message
  threadId?: string;
  uri?: string; // Outlook read_resource uri
  from: string;
  fromName: string;
  subject: string;
  snippet: string;
  date: string; // ISO
  link?: string;
}
export interface Triage {
  needsReply: boolean;
  priority: 'high' | 'normal';
  why: string;
  bucketId?: string; // Jarvis bucket this email belongs to
  v?: number; // triage format version
}
const TRIAGE_V = 2;
export interface Handled {
  state: 'done' | 'drafted' | 'snoozed' | 'noreply';
  at: number;
  day: string; // YYYY-MM-DD it was handled
  link?: string;
  until?: string; // snoozed until this day
  preview?: string; // first lines of the saved draft
  to?: string;
}
export interface InboxPrefs {
  bedtime: string; // HH:MM
  remind: boolean;
  signature: string;
  lookbackDays: number;
}

interface State {
  emails: Email[];
  triage: Record<string, Triage>;
  handled: Record<string, Handled>;
  prefs: InboxPrefs;
  loading: boolean;
  triaging: boolean;
  lastLoaded: number;
  errors: Partial<Record<Source, string>>;
}

const KEY = 'jarvis-inbox';
const CACHE_V = 2; // bump to drop cached email lists with bad data
const DEFAULT_PREFS: InboxPrefs = { bedtime: '22:00', remind: true, signature: 'Aryaman Sinha', lookbackDays: 14 };
const AUTO_SENDER = /(no-?reply|do-?not-?reply|donotreply|notification|notifications|mailer-daemon|newsletter|news@|updates@|digest|marketing|info@|support@|billing|receipts?@|alerts?@|calendar-notification|teamsnap|nextdoor|linkedin|facebookmail|instagram|substack|medium\.com|slack\.com)/i;

function load(): Pick<State, 'triage' | 'handled' | 'prefs' | 'emails' | 'lastLoaded'> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw) {
      const fresh = raw.v === CACHE_V;
      return { triage: raw.triage ?? {}, handled: raw.handled ?? {}, prefs: { ...DEFAULT_PREFS, ...(raw.prefs ?? {}) }, emails: fresh ? (raw.emails ?? []) : [], lastLoaded: fresh ? (raw.lastLoaded ?? 0) : 0 };
    }
  } catch {
    /* ignore */
  }
  return { triage: {}, handled: {}, prefs: DEFAULT_PREFS, emails: [], lastLoaded: 0 };
}

let state: State = { ...load(), loading: false, triaging: false, errors: {} };
const subs = new Set<() => void>();
function save() {
  try {
    // Keep storage small: forget triage/handled entries for emails older than 30 days.
    const cutoff = Date.now() - 30 * 864e5;
    const live = new Set(state.emails.map((e) => e.key));
    const prune = <T extends object>(m: Record<string, T>, keep: (k: string, v: T) => boolean) => Object.fromEntries(Object.entries(m).filter(([k, v]) => live.has(k) || keep(k, v)));
    localStorage.setItem(
      KEY,
      JSON.stringify({
        triage: prune(state.triage, () => false),
        handled: prune(state.handled, (_, v) => v.at > cutoff),
        v: CACHE_V,
        prefs: state.prefs,
        emails: state.emails,
        lastLoaded: state.lastLoaded,
      }),
    );
  } catch {
    /* ignore */
  }
}
function set(patch: Partial<State>, persist = false) {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
  if (persist) save();
}
export function useInbox(): State {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state,
  );
}
export const getInbox = () => state;
export function setInboxPrefs(p: Partial<InboxPrefs>) {
  set({ prefs: { ...state.prefs, ...p } }, true);
}

// ---------- connector helpers ----------
type Result = { content?: { type: string; text?: string }[]; payload?: unknown; structuredContent?: unknown };
async function call(server: string, tool: string, input: unknown): Promise<Result> {
  const mcp = await getMcp();
  if (!mcp) throw new Error('Open Jarvis inside Claude to see email.');
  return (await mcp.callTool(server, tool, input, { cache: false })) as Result;
}
// Some connectors return one JSON object per text block.
function blocks(r: Result): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const b of r.content ?? []) {
    if (b.type !== 'text' || !b.text) continue;
    try {
      const v = JSON.parse(b.text);
      if (Array.isArray(v)) out.push(...v);
      else out.push(v);
    } catch {
      /* not JSON */
    }
  }
  return out;
}
function errText(e: unknown): string {
  const err = e as { code?: string; message?: string };
  if (err?.code === 'server_not_connected') return 'Not connected. Add it in claude.ai Settings > Connectors.';
  if (err?.code === 'needs_reauth') return 'Sign-in expired. Reconnect it in claude.ai Settings > Connectors.';
  if (err?.code === 'not_in_manifest' || err?.code === 'approval_required') return 'Needs your OK. Press Refresh to allow it.';
  return err?.message || 'Could not load.';
}
const normSubject = (s: string) => s.replace(/^\s*((re|fw|fwd|aw)\s*:\s*)+/i, '').trim().toLowerCase();
const isoDaysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString();

async function loadOutlook(days: number): Promise<Email[]> {
  const pages = await Promise.all([0, 25].map((offset) => call('Microsoft 365', 'outlook_email_search', { folderName: 'Inbox', order: 'newest', limit: 25, offset })));
  const items = pages.flatMap(blocks).filter((m) => typeof m.id === 'string' && typeof m.subject === 'string');
  const since = isoDaysAgo(days);
  // What you've already answered: sent mail to that person after their email.
  const sent = blocks(await call('Microsoft 365', 'outlook_email_search', { folderName: 'Sent Items', order: 'newest', limit: 25 }).catch(() => ({}) as Result));
  const lastSentTo = new Map<string, string>();
  for (const s of sent) for (const r of (s.recipients as string[]) ?? []) {
    const k = String(r).toLowerCase();
    const d = String(s.sentDateTime ?? s.receivedDateTime ?? '');
    if (!lastSentTo.has(k) || lastSentTo.get(k)! < d) lastSentTo.set(k, d);
  }
  const seen = new Set<string>();
  const out: Email[] = [];
  for (const m of items) {
    const date = String(m.receivedDateTime ?? '');
    const from = String(m.sender ?? '').toLowerCase();
    if (date < since || AUTO_SENDER.test(from)) continue;
    if ((lastSentTo.get(from) ?? '') > date) continue; // replied already
    const conv = from + '|' + normSubject(String(m.subject));
    if (seen.has(conv)) continue; // newest message of each conversation only
    seen.add(conv);
    out.push({
      key: 'outlook:' + m.id,
      source: 'outlook',
      id: String(m.id),
      uri: typeof m.uri === 'string' ? m.uri : undefined,
      from,
      fromName: String(m.senderName ?? from),
      subject: String(m.subject) || '(no subject)',
      snippet: String(m.summary ?? '').replace(/[\s͏‌]+/g, ' ').trim().slice(0, 220),
      date,
      link: typeof m.webLink === 'string' && m.webLink.startsWith('https://') ? m.webLink : undefined,
    });
  }
  return out;
}

interface GMsg {
  id: string;
  threadId?: string;
  sender?: string;
  subject?: string;
  snippet?: string;
  date?: string;
  internalDate?: string;
  labelIds?: string[];
  viewUrl?: string;
  addressDisplayNames?: { emailAddress: string; displayName: string }[];
}
const decode = (s: string) => {
  const t = document.createElement('textarea');
  t.innerHTML = s;
  return t.value;
};
// Run async work with a small concurrency limit.
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<(R | null)[]> {
  const out: (R | null)[] = new Array(items.length).fill(null);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]).catch(() => null);
      }
    }),
  );
  return out;
}
async function loadGmail(days: number): Promise<Email[]> {
  const r = await call('Gmail', 'search_threads', {
    query: `in:inbox newer_than:${days}d -category:promotions -category:social -category:updates -category:forums`,
    pageSize: 40,
    view: 'THREAD_VIEW_IDS_ONLY',
  });
  const data = (r.structuredContent ?? r.payload ?? {}) as { threads?: { id: string }[] };
  // Search results have no dates, so read each thread (headers only) for the real times.
  const threads = await pool(data.threads ?? [], 6, async (t) => {
    const g = await call('Gmail', 'get_thread', { threadId: t.id, messageFormat: 'MINIMAL' });
    return { id: t.id, ...((g.structuredContent ?? g.payload ?? {}) as { messages?: GMsg[]; viewUrl?: string }) };
  });
  const out: Email[] = [];
  for (const t of threads) {
    if (!t) continue;
    const time = (m: GMsg) => Number(m.internalDate) || (m.date ? Date.parse(m.date) : 0);
    const msgs = (t.messages ?? []).slice().sort((a, b) => time(a) - time(b));
    const last = msgs[msgs.length - 1];
    if (!last || !time(last)) continue;
    if (last.labelIds?.includes('SENT')) continue; // you wrote last
    const from = String(last.sender ?? '').toLowerCase();
    if (AUTO_SENDER.test(from)) continue;
    const name = last.addressDisplayNames?.find((a) => a.emailAddress.toLowerCase() === from)?.displayName;
    const subject = (msgs.find((m) => m.subject)?.subject ?? '').replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, '');
    const link = last.viewUrl ?? t.viewUrl;
    out.push({
      key: `gmail:${t.id}:${last.id}`,
      source: 'gmail',
      id: last.id,
      threadId: t.id,
      from,
      fromName: name || from.split('@')[0],
      subject: decode(subject) || '(no subject)',
      snippet: decode(String(last.snippet ?? '')).slice(0, 220),
      date: new Date(time(last)).toISOString(),
      link: link?.startsWith('https://') ? link : undefined,
    });
  }
  return out;
}

// ---------- triage with Claude ----------
async function triage(emails: Email[]) {
  const todo = emails.filter((e) => state.triage[e.key]?.v !== TRIAGE_V);
  if (!todo.length) return;
  const sample = await getSample();
  if (!sample) return;
  set({ triaging: true });
  try {
    for (let i = 0; i < todo.length; i += 25) {
      const batch = todo.slice(i, i + 25);
      const list = batch.map((e, j) => `${j}. [${e.source === 'gmail' ? 'Gmail' : 'Outlook'}] From: ${e.fromName} <${e.from}> | Subject: ${e.subject} | ${e.snippet}`).join('\n');
      const buckets = getPlan().buckets;
      const bucketList = buckets.map((b) => `"${b.name}"`).join(', ');
      const r = await sample(
        `You triage email for a busy high school student who runs a nonprofit and a startup. For each email below, decide if it needs a personal reply from them (a real person asking, inviting, following up, or waiting on them). Automated mail, receipts, reminders, newsletters, FYIs and mass emails do not.
Also file each email under one of their areas of life: ${bucketList || 'none'} (or null if none fits). Their Gmail is their nonprofit account.
Return ONLY a JSON array, one object per email, in order: {"i": number, "reply": true|false, "priority": "high"|"normal", "why": "under 10 words", "bucket": "exact area name" | null}. High = time-sensitive, from someone important, or already waiting a while.

${list}`,
        { modelTier: 'quick' },
      );
      const json = r.text.slice(r.text.indexOf('['), r.text.lastIndexOf(']') + 1);
      let arr: { i: number; reply: boolean; priority?: string; why?: string; bucket?: string | null }[] = [];
      try {
        arr = JSON.parse(json);
      } catch {
        arr = [];
      }
      const next = { ...state.triage };
      for (const a of arr) {
        const e = batch[a.i];
        const prev = state.triage[e?.key ?? ''];
        const b = buckets.find((x) => x.name.toLowerCase() === String(a.bucket ?? '').toLowerCase());
        if (e)
          next[e.key] = {
            needsReply: prev?.why === 'You flagged this' ? true : !!a.reply,
            priority: a.priority === 'high' ? 'high' : 'normal',
            why: prev?.why === 'You flagged this' ? prev.why : String(a.why ?? '').slice(0, 80),
            bucketId: prev?.bucketId && prev.v === TRIAGE_V ? prev.bucketId : b?.id,
            v: TRIAGE_V,
          };
      }
      // Anything Claude skipped: assume it needs a look.
      for (const e of batch) if (next[e.key]?.v !== TRIAGE_V) next[e.key] = { ...(next[e.key] ?? { needsReply: true, priority: 'normal', why: '' }), v: TRIAGE_V };
      set({ triage: next }, true);
    }
  } finally {
    set({ triaging: false });
  }
}

export async function refreshInbox() {
  if (state.loading) return;
  set({ loading: true, errors: {} });
  const days = state.prefs.lookbackDays;
  const [o, g] = await Promise.allSettled([loadOutlook(days), loadGmail(days)]);
  const errors: State['errors'] = {};
  const emails: Email[] = [];
  if (o.status === 'fulfilled') emails.push(...o.value);
  else errors.outlook = errText(o.reason);
  if (g.status === 'fulfilled') emails.push(...g.value);
  else errors.gmail = errText(g.reason);
  // Keep the last good list for a source that failed this time.
  for (const s of ['outlook', 'gmail'] as Source[]) if (errors[s]) emails.push(...state.emails.filter((e) => e.source === s));
  emails.sort((a, b) => b.date.localeCompare(a.date));
  set({ emails, errors, loading: false, lastLoaded: Date.now() }, true);
  await triage(emails).catch(() => set({ triaging: false }));
}

// ---------- actions ----------
export function markHandled(key: string, h: Omit<Handled, 'at' | 'day'>) {
  set({ handled: { ...state.handled, [key]: { ...h, at: Date.now(), day: todayStr() } } }, true);
}
export function unhandle(key: string) {
  const { [key]: _, ...rest } = state.handled;
  void _;
  set({ handled: rest }, true);
}
export function setTriage(key: string, t: Partial<Triage>) {
  const base: Triage = state.triage[key] ?? { needsReply: true, priority: 'normal', why: '' };
  set({ triage: { ...state.triage, [key]: { ...base, ...t } } }, true);
}

export async function readEmail(e: Email): Promise<{ body: string; to?: string; subject?: string }> {
  if (e.source === 'outlook') {
    const r = await call('Microsoft 365', 'read_resource', { uri: e.uri ?? `mail:///messages/${encodeURIComponent(e.id)}` });
    const b = blocks(r)[0] ?? {};
    const body = (b.body as { content?: string })?.content ?? (b.bodyPreview as string) ?? r.content?.map((c) => c.text).join('\n') ?? '';
    return { body: stripHtml(String(body)).slice(0, 8000) };
  }
  const r = await call('Gmail', 'get_thread', { threadId: e.threadId, messageFormat: 'PLAIN_TEXT' });
  const t = (r.structuredContent ?? r.payload ?? {}) as { messages?: (GMsg & { plaintextBody?: string })[] };
  const msgs = t.messages ?? [];
  const last = msgs.find((m) => m.id === e.id) ?? msgs[msgs.length - 1];
  const convo = msgs
    .slice(-4)
    .map((m) => `From: ${m.sender}\n${(m.plaintextBody ?? m.snippet ?? '').slice(0, 3000)}`)
    .join('\n\n---\n\n');
  return { body: convo, to: last?.sender, subject: last?.subject ?? e.subject };
}

function stripHtml(s: string): string {
  if (!/<[a-z][\s\S]*>/i.test(s)) return s;
  const doc = new DOMParser().parseFromString(s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h[1-6])>/gi, '$&\n'), 'text/html');
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

export async function writeReply(e: Email, body: string, instruction = ''): Promise<string> {
  const sample = await getSample();
  if (!sample) throw new Error('Claude is not available here.');
  const r = await sample(
    `Write a reply email for the user. Sign it "${state.prefs.signature}". Plain text, no subject line, no placeholders like [Name] unless truly unknown. Warm, clear, concise, sounds like a capable student founder. No em dashes.
${instruction ? `What the user wants to say: ${instruction}\n` : ''}
Email from ${e.fromName} <${e.from}>, subject "${e.subject}":
${body}`,
    { modelTier: 'default' },
  );
  return r.text.trim();
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export async function saveDraft(e: Email, text: string, to?: string, subject?: string): Promise<string | undefined> {
  if (e.source === 'outlook') {
    const html = text
      .split(/\n{2,}/)
      .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
      .join('');
    const r = await call('Microsoft 365', 'outlook_create_reply_draft', { messageId: e.id, body: html, bodyType: 'html' });
    const p = (r.structuredContent ?? r.payload ?? blocks(r)[0] ?? {}) as { webLink?: string };
    return p.webLink?.startsWith('https://') ? p.webLink : undefined;
  }
  const addr = (to ?? e.from).match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? e.from;
  const subj = subject ?? e.subject;
  const r = await call('Gmail', 'create_draft', { to: [addr], subject: /^re:/i.test(subj) ? subj : `Re: ${subj}`, body: text, replyToMessageId: e.id });
  const p = (r.structuredContent ?? r.payload ?? {}) as { viewUrl?: string };
  return p.viewUrl?.startsWith('https://') ? p.viewUrl : undefined;
}

// ---------- derived ----------
export function visibleEmails(s: State = state) {
  const today = todayStr();
  const isOpen = (e: Email) => {
    const h = s.handled[e.key];
    if (!h) return true;
    if (h.state === 'snoozed') return (h.until ?? '') <= today;
    return false;
  };
  const needs = s.emails.filter((e) => isOpen(e) && (s.triage[e.key]?.needsReply ?? true));
  needs.sort((a, b) => a.date.localeCompare(b.date)); // oldest first: longest waiting at the top
  const skipped = s.emails.filter((e) => isOpen(e) && s.triage[e.key]?.needsReply === false);
  const doneToday = Object.values(s.handled).filter((h) => h.day === today && h.state !== 'snoozed').length;
  return { needs, skipped, doneToday };
}
