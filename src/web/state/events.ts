import { HEARTBEAT_MS } from '../../server/shared/protocol';
import { disconnected } from './connection';
import { refresh } from './store';

const CLOSED = 2;

export const RECONNECT_MS = 3000;

export const MAX_RETRIES = 5;

export const STALE_MS = HEARTBEAT_MS * 2 + 5_000;

export function connectEvents(): () => void {
  let source: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let retries = 0;
  let lastSeen = 0;
  let disposed = false;

  const open = (): boolean => {
    if (disposed) return false;
    if (retry !== null) {
      clearTimeout(retry);
      retry = null;
    }
    if (source !== null && source.readyState !== CLOSED) return false;

    source?.close();
    const next = new EventSource('/api/events');
    source = next;
    lastSeen = Date.now();
    const seen = () => {
      lastSeen = Date.now();
      retries = 0;
    };
    next.addEventListener('open', () => {
      seen();
      if (!disconnected.value) return;
      disconnected.value = false;
      void refresh();
    });
    next.addEventListener('heartbeat', seen);
    next.addEventListener('change', (event) => {
      seen();
      const workspace = event?.data && JSON.parse(event.data).workspace;
      if (workspace) void refresh(workspace);
      else void refresh();
    });
    next.addEventListener('error', () => {
      if (!disposed) disconnected.value = true;
      if (next.readyState !== CLOSED || disposed || retry !== null) return;
      if (retries >= MAX_RETRIES) return;
      retries += 1;
      retry = setTimeout(open, RECONNECT_MS);
    });
    return true;
  };

  const onVisible = () => {
    if (document.hidden) return;
    if (source !== null && Date.now() - lastSeen > STALE_MS) {
      source.close();
      source = null;
    }
    retries = 0;
    if (open() && !disconnected.value) void refresh();
  };
  document.addEventListener('visibilitychange', onVisible);

  open();

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', onVisible);
    if (retry !== null) clearTimeout(retry);
    source?.close();
    source = null;
  };
}
