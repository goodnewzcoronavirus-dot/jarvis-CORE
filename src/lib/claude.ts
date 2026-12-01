// Bridges to Claude's artifact runtime: `sample` (Claude on the viewer's
// subscription) and `desktop` (install as a desktop app). All null outside Claude.
type Use = (name: string) => Promise<unknown>;
const use: Use | null = (() => {
  const w = window as unknown as { claude?: { use?: Use } };
  return w.claude?.use ? (n: string) => w.claude!.use!(n).catch(() => null) : null;
})();

export interface SampleTool {
  name: string;
  description: string;
  inputSchema?: unknown;
  execute: (input: Record<string, unknown>) => Promise<unknown> | unknown;
}
export type Sample = ((
  input: string | { role: 'user' | 'assistant'; content: string }[],
  opts?: { onText?: (e: { text: string; delta: string }) => void; signal?: AbortSignal; tools?: SampleTool[]; modelTier?: 'quick' | 'default' | 'complex'; cache?: false },
) => Promise<{ text: string; truncated: boolean }>) & { json?: unknown };

let sampleP: Promise<Sample | null> | null = null;
export const getSample = () => (sampleP ??= use ? (use('sample') as Promise<Sample | null>) : Promise.resolve(null));

interface Desktop {
  fs?: unknown;
  install?: { state: () => Promise<string>; request: () => Promise<unknown> };
}
let desktopP: Promise<Desktop | null> | null = null;
export const getDesktop = () => (desktopP ??= use ? (use('desktop') as Promise<Desktop | null>) : Promise.resolve(null));

export function sampleError(e: unknown): string {
  const err = e as { code?: string; message?: string };
  if (err?.code === 'not_granted') return 'Claude is not available in this view.';
  if (err?.code === 'rate_limited') return 'Claude is busy. Try again in a minute.';
  return err?.message || 'Claude could not answer.';
}

// Give the installed desktop app its own icon (the Jarvis mark).
export async function setAppIcon() {
  const d = (await getDesktop()) as unknown as { fs?: unknown; app?: { dock?: { setIcon: (u: string) => Promise<unknown> } } } | null;
  if (!d?.app?.dock) return;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#07111e';
  g.beginPath();
  g.roundRect(0, 0, 256, 256, 56);
  g.fill();
  g.strokeStyle = '#2ec486';
  g.lineWidth = 18;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(128, 50);
  g.lineTo(206, 128);
  g.lineTo(128, 206);
  g.lineTo(50, 128);
  g.closePath();
  g.stroke();
  g.fillStyle = '#6aa6ff';
  g.beginPath();
  g.arc(128, 128, 18, 0, Math.PI * 2);
  g.fill();
  d.app.dock.setIcon(c.toDataURL('image/png')).catch(() => {});
}
