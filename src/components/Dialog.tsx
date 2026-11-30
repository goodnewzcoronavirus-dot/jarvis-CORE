// In-page replacement for confirm()/alert(), which Claude's sandbox blocks.
import { useEffect, useSyncExternalStore } from 'react';

interface Req {
  message: string;
  okLabel: string;
  cancel: boolean;
  danger: boolean;
  resolve: (ok: boolean) => void;
}
let current: Req | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function ask(message: string, opts: { okLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    current?.resolve(false);
    current = { message, okLabel: opts.okLabel ?? 'OK', cancel: true, danger: opts.danger ?? true, resolve };
    emit();
  });
}

export function tell(message: string): Promise<void> {
  return new Promise((resolve) => {
    current?.resolve(false);
    current = { message, okLabel: 'OK', cancel: false, danger: false, resolve: () => resolve() };
    emit();
  });
}

function close(ok: boolean) {
  const c = current;
  current = null;
  emit();
  c?.resolve(ok);
}

export function DialogHost() {
  const req = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => current,
  );
  useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(false);
      if (e.key === 'Enter') close(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [req]);
  if (!req) return null;
  return (
    <div className="modal-scrim" onClick={() => close(false)}>
      <div className="modal dialog" role="alertdialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <p className="dialog-msg">{req.message}</p>
        <div className="row-actions end">
          {req.cancel && (
            <button className="btn ghost" onClick={() => close(false)}>
              Cancel
            </button>
          )}
          <button className={`btn ${req.danger ? 'danger' : ''}`} autoFocus onClick={() => close(true)}>
            {req.okLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
