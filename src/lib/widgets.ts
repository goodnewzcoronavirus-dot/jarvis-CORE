// Widget catalog: each widget is a tool the model can call to show rich UI
// in the chat instead of plain text. The model only sends data; the look
// lives in components/widgets. Add a widget = add a spec here + a component.
import type { SampleTool } from './claude';

export interface WidgetAction {
  label: string;
  prompt: string;
}
export interface WidgetBlock {
  type: string;
  props: Record<string, unknown>;
}

const str = { type: 'string' };
const actions = {
  type: 'array',
  description: 'Up to 3 follow-up buttons. Each sends `prompt` back to Jarvis as if the user typed it.',
  items: { type: 'object', properties: { label: str, prompt: str }, required: ['label', 'prompt'] },
};
const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties: { ...properties, actions }, required });
const arr = (properties: Record<string, unknown>, required: string[]) => ({ type: 'array', items: { type: 'object', properties, required } });

export const WIDGET_SPECS: { type: string; description: string; schema: unknown }[] = [
  {
    type: 'email_thread',
    description: 'Show one email conversation: what happened, who said what, and what is needed. Use after reading a thread.',
    schema: obj(
      {
        subject: str,
        with: { type: 'string', description: 'Main other person' },
        source: { type: 'string', enum: ['outlook', 'gmail'] },
        status: { type: 'string', enum: ['needs_reply', 'waiting_on_them', 'done', 'fyi'] },
        summary: { type: 'string', description: '1-2 sentences' },
        messages: arr({ who: { type: 'string', enum: ['me', 'them'] }, name: str, gist: { type: 'string', description: 'Under 10 words' }, date: { type: 'string', description: 'YYYY-MM-DD' } }, ['who', 'gist']),
        asks: { type: 'array', items: str, description: 'Open requests or action items' },
      },
      ['subject', 'summary', 'messages'],
    ),
  },
  {
    type: 'inbox_triage',
    description: 'Show a set of emails sorted by what needs attention. Use for "what needs a reply", inbox sweeps.',
    schema: obj(
      {
        title: str,
        emails: arr(
          {
            from: str,
            subject: str,
            gist: { type: 'string', description: 'Under 12 words' },
            urgency: { type: 'string', enum: ['now', 'today', 'later', 'fyi'] },
            source: { type: 'string', enum: ['outlook', 'gmail'] },
            age: { type: 'string', description: 'Like 2h, 3d' },
          },
          ['from', 'subject', 'urgency'],
        ),
      },
      ['emails'],
    ),
  },
  {
    type: 'task_list',
    description: 'Show tasks (from Jarvis) as a checklist with buckets and due dates.',
    schema: obj(
      {
        title: str,
        tasks: arr(
          {
            title: str,
            bucket: str,
            due: { type: 'string', description: 'YYYY-MM-DD' },
            status: { type: 'string', enum: ['open', 'done', 'overdue', 'new'] },
            note: str,
          },
          ['title'],
        ),
      },
      ['tasks'],
    ),
  },
  {
    type: 'day_timeline',
    description: 'Show a day (or part of one) as a timeline of events, tasks and focus blocks.',
    schema: obj(
      {
        date: { type: 'string', description: 'YYYY-MM-DD' },
        items: arr(
          {
            start: { type: 'string', description: 'HH:MM 24h' },
            end: { type: 'string', description: 'HH:MM 24h' },
            title: str,
            kind: { type: 'string', enum: ['event', 'task', 'focus', 'free'] },
            bucket: str,
          },
          ['start', 'title'],
        ),
      },
      ['items'],
    ),
  },
  {
    type: 'focus',
    description: 'Spotlight the single most important thing right now, with why and the next step.',
    schema: obj(
      {
        title: str,
        bucket: str,
        why: str,
        next_step: str,
        due: { type: 'string', description: 'YYYY-MM-DD' },
        progress: { type: 'number', description: '0 to 1, if known' },
      },
      ['title', 'next_step'],
    ),
  },
  {
    type: 'draft',
    description: 'Show an email draft you created (or propose one). Always say where it was saved.',
    schema: obj(
      {
        to: str,
        subject: str,
        body: str,
        saved_in: { type: 'string', enum: ['outlook', 'gmail', 'not_saved'] },
      },
      ['subject', 'body'],
    ),
  },
  {
    type: 'person',
    description: 'Show a contact: who they are, how you know them, and open threads or tasks with them.',
    schema: obj(
      {
        name: str,
        role: str,
        org: str,
        email: str,
        last_contact: str,
        context: str,
        open_items: { type: 'array', items: str },
      },
      ['name'],
    ),
  },
  {
    type: 'stats',
    description: 'Show 2-4 headline numbers (tasks done, emails waiting, hours booked).',
    schema: obj(
      {
        title: str,
        stats: arr({ label: str, value: { type: 'number' }, unit: str, delta: { type: 'string', description: 'Like +3 or -20%' }, tone: { type: 'string', enum: ['good', 'bad', 'neutral'] } }, ['label', 'value']),
      },
      ['stats'],
    ),
  },
  {
    type: 'goals',
    description: 'Show progress on goals with milestone counts and target dates.',
    schema: obj(
      {
        title: str,
        goals: arr({ title: str, bucket: str, progress: { type: 'number', description: '0 to 1' }, done: { type: 'number' }, total: { type: 'number' }, target: { type: 'string', description: 'YYYY-MM-DD' } }, ['title', 'progress']),
      },
      ['goals'],
    ),
  },
];

export const WIDGET_TYPES = WIDGET_SPECS.map((s) => s.type);

// One tool for every widget (Claude caps tools per call at 16).
export function widgetTool(onShow: (w: WidgetBlock) => void): SampleTool {
  return {
    name: 'show_widget',
    description: 'Render a rich card in the chat. Pick `type`, then pass `props` matching that type (props for each type are listed under "Widget props" in the instructions).',
    inputSchema: {
      type: 'object',
      properties: { type: { type: 'string', enum: WIDGET_TYPES }, props: { type: 'object', additionalProperties: true } },
      required: ['type', 'props'],
    },
    execute: (input: Record<string, unknown>) => {
      const type = String(input?.type ?? '');
      if (!WIDGET_TYPES.includes(type)) throw new Error(`Unknown widget type: ${type}`);
      onShow({ type, props: (input.props as Record<string, unknown>) ?? {} });
      return 'Shown to the user. Do not repeat its contents in text.';
    },
  };
}

export const WIDGET_PROMPT = `Widgets:
- show_widget renders rich cards in the chat. Prefer a widget whenever the answer is an email thread, a set of emails, tasks, a day, a person, numbers, goals, a draft, or the one thing to focus on.
- Get real data with the other tools first, then show it. Never invent emails, tasks, or people.
- After a widget, write at most one or two short sentences. Don't repeat what the widget shows.
- Add useful actions (like "Draft reply") whose prompt is a full instruction Jarvis can act on.

Widget props (JSON schema per type):
${WIDGET_SPECS.map((s) => `- ${s.type}: ${s.description} ${JSON.stringify(s.schema)}`).join('\n')}`;

// Sample data for the /widgets gallery (made up, for previewing the look).
const d = (n: number) => {
  const x = new Date();
  x.setDate(x.getDate() + n);
  return x.toLocaleDateString('en-CA');
};
export function sampleWidgets(): WidgetBlock[] {
  return [
    {
      type: 'focus',
      props: { title: 'Lock the spring fair venue', bucket: 'CBF', why: 'Venue hold expires Friday and everything else depends on it.', next_step: 'Send headcount and insurance cert to the venue', due: d(4), progress: 0.4, actions: [{ label: 'Draft it', prompt: 'Draft the venue email for the spring fair' }] },
    },
    {
      type: 'email_thread',
      props: {
        subject: 'Spring fair venue',
        with: 'Sample Contact',
        source: 'outlook',
        status: 'needs_reply',
        summary: 'They can hold March 14 but need a headcount and insurance cert by Friday. Waiting on you.',
        messages: [
          { who: 'them', name: 'Sample', gist: 'Offers the March 14 slot', date: d(-6) },
          { who: 'me', gist: 'Asked about capacity', date: d(-5) },
          { who: 'them', name: 'Sample', gist: '120 max, needs insurance cert', date: d(-3) },
          { who: 'them', name: 'Sample', gist: 'Following up', date: d(-1) },
        ],
        asks: ['Final headcount', 'Insurance certificate'],
        actions: [
          { label: 'Draft reply', prompt: 'Draft a reply to the venue thread' },
          { label: 'Make task', prompt: 'Make a task for the venue thread' },
        ],
      },
    },
    {
      type: 'inbox_triage',
      props: {
        title: 'Needs you tonight',
        emails: [
          { from: 'Venue office', subject: 'Re: March 14 hold', gist: 'Needs headcount by Friday', urgency: 'now', source: 'outlook', age: '1d' },
          { from: 'Teacher', subject: 'Physics final rubric', gist: 'Asks for draft by Thursday', urgency: 'today', source: 'outlook', age: '5h' },
          { from: 'Restaurant IT', subject: 'Data export', gist: 'Shared the new CSV format', urgency: 'later', source: 'gmail', age: '2d' },
          { from: 'Newsletter', subject: 'Weekly digest', gist: 'Nothing needed', urgency: 'fyi', source: 'gmail', age: '3h' },
        ],
      },
    },
    {
      type: 'day_timeline',
      props: {
        date: d(0),
        items: [
          { start: '08:00', end: '15:00', title: 'School', kind: 'event' },
          { start: '15:30', end: '16:30', title: 'Physics data analysis', kind: 'focus', bucket: 'School' },
          { start: '16:30', end: '17:00', title: 'Reply to venue', kind: 'task', bucket: 'CBF' },
          { start: '17:00', end: '18:30', title: 'Free', kind: 'free' },
          { start: '19:00', end: '20:00', title: 'MarginOS model check', kind: 'task', bucket: 'MarginOS' },
        ],
      },
    },
    {
      type: 'task_list',
      props: {
        title: 'Due this week',
        tasks: [
          { title: 'Send venue headcount', bucket: 'CBF', due: d(2), status: 'open' },
          { title: 'Physics prelim graphs', bucket: 'School', due: d(3), status: 'open' },
          { title: 'Reply to restaurant IT', bucket: 'MarginOS', due: d(-1), status: 'overdue' },
          { title: 'Book vendor tables', bucket: 'CBF', status: 'done' },
        ],
      },
    },
    {
      type: 'stats',
      props: {
        title: 'This week',
        stats: [
          { label: 'Tasks done', value: 14, delta: '+5', tone: 'good' },
          { label: 'Emails waiting', value: 6, delta: '-3', tone: 'good' },
          { label: 'Hours booked', value: 22, unit: 'h', tone: 'neutral' },
        ],
      },
    },
    {
      type: 'goals',
      props: {
        goals: [
          { title: 'Run the spring fair', bucket: 'CBF', progress: 0.45, done: 4, total: 9, target: d(100) },
          { title: 'Physics final project', bucket: 'School', progress: 0.7, done: 7, total: 10, target: d(20) },
          { title: 'MarginOS pilot live', bucket: 'MarginOS', progress: 0.25, done: 2, total: 8, target: d(60) },
        ],
      },
    },
    {
      type: 'person',
      props: { name: 'Sample Contact', role: 'Events coordinator', org: 'Community center', email: 'sample@example.com', last_contact: d(-1), context: 'Handles the venue for the spring fair.', open_items: ['Headcount', 'Insurance cert'] },
    },
    {
      type: 'draft',
      props: { to: 'sample@example.com', subject: 'Re: March 14 hold', body: 'Hi,\n\nThanks for holding the 14th. We expect about 95 people. I will send the insurance certificate by Thursday.\n\nBest,\nNav', saved_in: 'outlook' },
    },
  ];
}
