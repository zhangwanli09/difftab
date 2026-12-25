import { HEARTBEAT_MS } from '../shared/protocol.ts';

export interface SseClient {
  write(chunk: string): unknown;
  end(): unknown;
}

export function formatEvent(name: string, data: unknown): string {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

export interface SseChannel {
  add(client: SseClient): void;
  remove(client: SseClient): void;
  readonly size: number;
  send(name: string, data: unknown): void;
  close(): void;
}

export interface SseChannelOptions {
  heartbeatMs?: number;
  onChange?: () => void;
}

export function createSseChannel({
  heartbeatMs = HEARTBEAT_MS,
  onChange,
}: SseChannelOptions = {}): SseChannel {
  const clients = new Set<SseClient>();

  const send = (name: string, data: unknown) => {
    const chunk = formatEvent(name, data);
    for (const client of clients) {
      try {
        client.write(chunk);
      } catch {
        clients.delete(client);
      }
    }
  };

  const heartbeat = setInterval(() => send('heartbeat', {}), heartbeatMs);
  heartbeat.unref();

  return {
    add(client) {
      clients.add(client);
      onChange?.();
    },
    remove(client) {
      clients.delete(client);
      onChange?.();
    },
    get size() {
      return clients.size;
    },
    send,
    close() {
      clearInterval(heartbeat);
      for (const client of clients) {
        try {
          client.end();
        } catch {}
      }
      clients.clear();
    },
  };
}
