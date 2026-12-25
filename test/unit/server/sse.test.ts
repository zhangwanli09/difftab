import { afterEach, describe, expect, test, vi } from 'vitest';
import { createSseChannel, formatEvent } from '../../../src/server/http/sse.ts';
import { HEARTBEAT_MS } from '../../../src/server/shared/protocol.ts';

function fakeClient() {
  const chunks: string[] = [];
  return {
    chunks,
    ended: false,
    write(chunk: string) {
      chunks.push(chunk);
    },
    end() {
      this.ended = true;
    },
    get events() {
      return chunks.map((c) => /^event: (\w+)$/m.exec(c)?.[1]);
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('formatEvent', () => {
  test('事件名 + 一行 JSON + 空行收尾', () => {
    expect(formatEvent('change', {})).toBe('event: change\ndata: {}\n\n');
  });

  test('正文里的换行不会把一条消息劈成两条', () => {
    const chunk = formatEvent('change', { path: 'a\nb' });
    expect(chunk.split('\n').filter((line: string) => line !== '')).toHaveLength(2);
    expect(chunk.endsWith('\n\n')).toBe(true);
  });
});

describe('createSseChannel', () => {
  test('send 广播给所有连接，size 跟着增减', () => {
    const channel = createSseChannel();
    const a = fakeClient();
    const b = fakeClient();
    channel.add(a);
    channel.add(b);
    expect(channel.size).toBe(2);

    channel.send('change', {});
    expect(a.chunks).toEqual(['event: change\ndata: {}\n\n']);
    expect(b.chunks).toEqual(['event: change\ndata: {}\n\n']);

    channel.remove(a);
    channel.send('change', {});
    expect(a.chunks).toHaveLength(1);
    expect(b.chunks).toHaveLength(2);
    expect(channel.size).toBe(1);
    channel.close();
  });

  test('心跳每 15s 一发', async () => {
    vi.useFakeTimers();
    const channel = createSseChannel();
    const client = fakeClient();
    channel.add(client);

    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS - 1);
    expect(client.chunks).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(client.events).toEqual(['heartbeat']);
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
    expect(client.events).toEqual(['heartbeat', 'heartbeat', 'heartbeat']);

    channel.close();
  });

  test('close() 收尾之后心跳也停了', async () => {
    vi.useFakeTimers();
    const channel = createSseChannel();
    const client = fakeClient();
    channel.add(client);

    channel.close();
    expect(client.ended).toBe(true);
    expect(channel.size).toBe(0);

    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 3);
    expect(client.chunks).toHaveLength(0);
  });

  test('一条连接写失败不影响其余连接', () => {
    const channel = createSseChannel();
    const dead = {
      write() {
        throw new Error('write after end');
      },
      end() {},
    };
    const alive = fakeClient();
    channel.add(dead);
    channel.add(alive);

    channel.send('change', {});
    expect(alive.events).toEqual(['change']);
    expect(channel.size).toBe(1);
    channel.close();
  });
});
