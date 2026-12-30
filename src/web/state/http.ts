import type { ErrorPayload } from '../../server/shared/protocol';
import { DISCONNECTED } from './connection';
import { states, updateWorkspace } from './workspaces';

export function toMessage(cause: unknown): string {
  return cause instanceof Error && cause.message ? cause.message : 'Unknown error';
}

function messageFrom(text: string, status: number): string {
  try {
    const payload = JSON.parse(text) as Partial<ErrorPayload>;
    if (payload.error?.message) return payload.error.message;
  } catch {}
  return `Request failed (HTTP ${status}).`;
}

export class DisconnectedError extends Error {
  constructor() {
    super(DISCONNECTED);
  }
}

export async function getJson<T>(url: string): Promise<T> {
  const snapshot = states.peek();
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new DisconnectedError();
  }
  if (res.status === 503 && !url.startsWith('/api/state')) {
    const id = new URL(url, document.baseURI).searchParams.get('workspace');
    if (id && snapshot.get(id) === states.peek().get(id)) updateWorkspace(id, null);
  }
  try {
    if (!res.ok) throw new Error(messageFrom(await res.text(), res.status));
    return (await res.json()) as T;
  } catch (cause) {
    if (cause instanceof TypeError) throw new DisconnectedError();
    throw cause;
  }
}

export interface Tickets {
  claim(key?: string): number;
  isCurrent(ticket: number, key?: string): boolean;
  invalidate(key: string): void;
  pending(key?: string): boolean;
  release(ticket: number, key?: string): void;
}

export function latestWins(): Tickets {
  const latest = new Map<string, number>();
  let sequence = 0;
  return {
    claim(key = '') {
      sequence += 1;
      latest.set(key, sequence);
      return sequence;
    },
    isCurrent: (ticket, key = '') => latest.get(key) === ticket,
    invalidate(key) {
      latest.delete(key);
    },
    pending: (key = '') => latest.has(key),
    release(ticket, key = '') {
      if (latest.get(key) === ticket) latest.delete(key);
    },
  };
}

export function singleFlight(run: () => Promise<void>): () => Promise<void> {
  let inflight: Promise<void> | null = null;
  let again = false;
  const loop = async () => {
    do {
      again = false;
      await run();
    } while (again);
  };
  return () => {
    if (inflight !== null) {
      again = true;
      return inflight;
    }
    inflight = loop().finally(() => {
      inflight = null;
    });
    return inflight;
  };
}
