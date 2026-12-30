import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RepoState } from '../../../src/server/shared/protocol';
import { disconnected } from '../../../src/web/state/connection';
import { connectEvents, MAX_RETRIES, RECONNECT_MS, STALE_MS } from '../../../src/web/state/events';
import { loadError, repoState } from '../../../src/web/state/store';
import { activeWorkspace, states, workspaces } from '../../../src/web/state/workspaces';
import { hideHistory, resetEditors } from './helpers';

beforeEach(hideHistory);

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

const sources: FakeEventSource[] = [];

class FakeEventSource {
  readyState = OPEN;
  closed = false;
  private readonly listeners = new Map<string, Set<(event: Event) => void>>();

  readonly url: string;

  constructor(url: string) {
    this.url = url;
    sources.push(this);
  }

  addEventListener(name: string, fn: (event: Event) => void) {
    const set = this.listeners.get(name) ?? new Set();
    set.add(fn);
    this.listeners.set(name, set);
  }

  close() {
    this.closed = true;
    this.readyState = CLOSED;
  }

  emit(name: string, data?: string) {
    for (const fn of this.listeners.get(name) ?? [])
      fn(data ? new MessageEvent(name, { data }) : new Event(name));
  }

  die() {
    this.readyState = CLOSED;
    this.emit('error');
  }
}

const state: RepoState = {
  repoName: 'demo',
  branch: { head: 'main', detached: false, upstream: null },
  files: [],
  watch: { mode: 'native', tier: 'A' },
};

function stubFetch(): string[] {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify(state), { status: 200 });
    }),
  );
  return calls;
}

const latest = () => sources[sources.length - 1] as FakeEventSource;

const disposers: (() => void)[] = [];
function connect(): () => void {
  const dispose = connectEvents();
  disposers.push(dispose);
  return dispose;
}

afterEach(() => {
  for (const dispose of disposers) dispose();
  disposers.length = 0;
  vi.useRealTimers();
});

beforeEach(() => {
  sources.length = 0;
  repoState.value = null;
  resetEditors();
  loadError.value = null;
  disconnected.value = false;
  vi.stubGlobal('EventSource', FakeEventSource);
});

describe('connectEvents', () => {
  test('挂载即连上 /api/events，且不带任何 token', async () => {
    stubFetch();
    connect();

    expect(sources).toHaveLength(1);
    expect(latest().url).toBe('/api/events');
  });

  test('一条连接按工作区刷新，重连补取全部状态并保留手选工作区', async ({ onTestFinished }) => {
    const calls = stubFetch();
    workspaces.value = [
      { id: 'a', name: 'a' },
      { id: 'b', name: 'b' },
    ];
    activeWorkspace.value = 'b';
    onTestFinished(() => {
      workspaces.value = [];
      states.value = new Map();
      activeWorkspace.value = '';
    });
    connect();
    latest().emit('change', JSON.stringify({ workspace: 'a' }));
    await vi.waitFor(() => expect(states.value.size).toBe(1));
    expect(calls).toEqual(['/api/state?workspace=a']);
    latest().emit('error');
    latest().emit('open');
    await vi.waitFor(() => expect(states.value.size).toBe(2));
    expect(calls.slice(1)).toEqual(['/api/state?workspace=a', '/api/state?workspace=b']);
    expect(activeWorkspace.value).toBe('b');
    expect(sources).toHaveLength(1);
  });

  test('收到 change 就重取一次状态', async () => {
    const calls = stubFetch();
    connect();

    latest().emit('change');
    await vi.waitFor(() => expect(repoState.value).toEqual(state));
    expect(calls).toEqual(['/api/state']);
  });

  test('连接一直活着时，切回标签页既不重连也不补取', async () => {
    const calls = stubFetch();
    connect();

    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toHaveLength(0);
    expect(sources).toHaveLength(1);
  });

  test('连接已经死了时，切回标签页会重连', async () => {
    stubFetch();
    connect();
    const first = latest();
    first.readyState = CLOSED;

    document.dispatchEvent(new Event('visibilitychange'));
    expect(sources).toHaveLength(2);
    const calls = stubFetch();
    latest().emit('change');
    await vi.waitFor(() => expect(calls).toEqual(['/api/state']));
  });

  test('连接看着还开着、但两拍心跳都没来——切回标签页照样换一条', async () => {
    vi.useFakeTimers();
    const calls = stubFetch();
    connect();
    const first = latest();

    await vi.advanceTimersByTimeAsync(STALE_MS + 1000);
    document.dispatchEvent(new Event('visibilitychange'));

    expect(first.readyState).toBe(CLOSED);
    expect(sources).toHaveLength(2);
    await vi.waitFor(() => expect(calls).toEqual(['/api/state']));
  });

  test('心跳来过就不算死——一直静默才算', async () => {
    vi.useFakeTimers();
    stubFetch();
    connect();

    await vi.advanceTimersByTimeAsync(STALE_MS - 1000);
    latest().emit('heartbeat');
    await vi.advanceTimersByTimeAsync(STALE_MS - 1000);
    document.dispatchEvent(new Event('visibilitychange'));

    expect(sources).toHaveLength(1);
  });

  test('自己重连有上限，切回标签页重新武装', async () => {
    vi.useFakeTimers();
    stubFetch();
    connect();

    for (let i = 0; i <= MAX_RETRIES; i += 1) {
      latest().die();
      await vi.advanceTimersByTimeAsync(RECONNECT_MS);
    }
    expect(sources).toHaveLength(1 + MAX_RETRIES);

    document.dispatchEvent(new Event('visibilitychange'));
    expect(sources).toHaveLength(2 + MAX_RETRIES);
  });

  test('标签页被隐藏时什么都不做', async () => {
    const calls = stubFetch();
    connect();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });

    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toHaveLength(0);
    expect(sources).toHaveLength(1);

    Reflect.deleteProperty(document, 'hidden');
  });

  test('连接被永久关闭后自己重连——浏览器这时候不会再管', async () => {
    vi.useFakeTimers();
    stubFetch();
    connect();

    latest().die();
    expect(sources).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(RECONNECT_MS);
    expect(sources).toHaveLength(2);
    expect(latest().readyState).toBe(OPEN);
  });

  test('只是在重连中(CONNECTING)时不插手', async () => {
    vi.useFakeTimers();
    stubFetch();
    connect();

    latest().readyState = CONNECTING;
    latest().emit('error');
    await vi.advanceTimersByTimeAsync(RECONNECT_MS * 2);
    expect(sources).toHaveLength(1);
  });

  test('进程一退出（浏览器在自己重试）就点亮断线态，不等用户点什么', async () => {
    stubFetch();
    connect();

    latest().readyState = CONNECTING;
    latest().emit('error');
    expect(disconnected.value).toBe(true);
  });

  test('断线后重新连上：熄掉断线态并补取一次', async () => {
    const calls = stubFetch();
    connect();
    latest().readyState = CONNECTING;
    latest().emit('error');

    latest().readyState = OPEN;
    latest().emit('open');
    expect(disconnected.value).toBe(false);
    await vi.waitFor(() => expect(calls).toEqual(['/api/state']));
  });

  test('断线后切回标签页：只由新连接的 open 补取一次，不背靠背刷两轮', async () => {
    const calls = stubFetch();
    connect();
    latest().die();

    document.dispatchEvent(new Event('visibilitychange'));
    expect(sources).toHaveLength(2);
    latest().emit('open');
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toEqual(['/api/state']);
  });

  test('没断过线时的 open 不补取', async () => {
    const calls = stubFetch();
    connect();

    latest().emit('open');
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toHaveLength(0);
  });

  test('取消订阅之后既不重连也不再收事件', async () => {
    vi.useFakeTimers();
    const calls = stubFetch();
    const dispose = connect();
    const first = latest();

    dispose();
    expect(first.closed).toBe(true);

    first.die();
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(RECONNECT_MS * 2);
    expect(sources).toHaveLength(1);
    expect(calls).toHaveLength(0);
  });
});
