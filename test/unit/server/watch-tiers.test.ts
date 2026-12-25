import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createWatcher, type WatchHandle } from '../../../src/server/watch/watcher.ts';

interface WatchCall {
  path: string;
  options: { recursive?: boolean; ignore?: unknown } | undefined;
  listener: ((event: string, filename: string | null) => void) | undefined;
  watcher: FakeWatcher;
}

class FakeWatcher extends EventEmitter {
  closed = false;
  close() {
    this.closed = true;
  }
}

const calls: WatchCall[] = [];

let failWatch: (path: string) => boolean = () => false;

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    watch: (path: string, options: WatchCall['options'], listener: WatchCall['listener']) => {
      if (failWatch(path)) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      const watcher = new FakeWatcher();
      calls.push({ path, options, listener, watcher });
      return watcher;
    },
  };
});

const dirs: string[] = [];
const handles: WatchHandle[] = [];

afterEach(() => {
  for (const handle of handles) handle.close();
  handles.length = 0;
  calls.length = 0;
  failWatch = () => false;
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  dirs.length = 0;
});

function fakeRepo(): { root: string; gitDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'difftab-tiers-'));
  dirs.push(root);
  mkdirSync(join(root, '.git', 'refs', 'heads'), { recursive: true });
  return { root, gitDir: join(root, '.git') };
}

interface StartOptions {
  tier: 'A' | 'B' | 'C';
  onChange?: () => void;
  pollStatus?: () => Promise<string>;
  onDegrade?: (cause: Error) => void;
  pollMs?: number;
  safetyPollMs?: number;
  debounceMs?: number;
}

function start(options: StartOptions): WatchHandle {
  const { root, gitDir } = fakeRepo();
  const handle = createWatcher({
    gitDir,
    repoRoot: root,
    tier: options.tier,
    onChange: options.onChange ?? (() => {}),
    pollStatus: options.pollStatus ?? (async () => 'unchanged'),
    onDegrade: options.onDegrade ?? (() => {}),
    pollMs: options.pollMs ?? 60_000,
    safetyPollMs: options.safetyPollMs ?? 60_000,
    debounceMs: options.debounceMs ?? 20,
  });
  handles.push(handle);
  return handle;
}

const recursiveCalls = () => calls.filter((call) => call.options?.recursive === true);

describe('工作区侧：每档注册了什么', () => {
  test('A 档：一条递归 watch,`ignore` 传的是**函数**', () => {
    start({ tier: 'A' });

    const recursive = recursiveCalls();
    expect(recursive).toHaveLength(1);
    const { options } = recursive[0] as WatchCall;
    expect(typeof options?.ignore).toBe('function');

    const ignore = options?.ignore as (p: string) => boolean;
    expect(ignore('node_modules/pkg/lib/index.js')).toBe(true);
    expect(ignore('src/a.ts')).toBe(false);
  });

  test('B 档：递归 watch 不带 `ignore`——那个版本的 Node 会把它静默忽略', () => {
    start({ tier: 'B' });

    const recursive = recursiveCalls();
    expect(recursive).toHaveLength(1);
    expect(recursive[0]?.options && 'ignore' in recursive[0].options).toBe(false);
  });

  test('C 档：一个递归 watch 都不建——它就是本工具唯一的外部副作用', async () => {
    const changes: number[] = [];
    let tick = 0;
    const handle = start({
      tier: 'C',
      onChange: () => changes.push(Date.now()),
      pollStatus: async () => {
        tick += 1;
        return `snapshot-${tick}`;
      },
      pollMs: 20,
      debounceMs: 10,
    });

    expect(recursiveCalls()).toHaveLength(0);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call.options?.recursive).not.toBe(true);

    expect(handle.mode).toBe('polling');
    await vi.waitFor(() => expect(changes.length).toBeGreaterThan(0), { timeout: 3000 });
  });
});

describe('B 档的过滤在合并窗口之前（红线）', () => {
  const workspaceListener = () =>
    (recursiveCalls()[0] as WatchCall).listener as (event: string, filename: string | null) => void;

  test('node_modules 的嵌套写入一片被吞掉，窗口不被顶开', async () => {
    const changes: number[] = [];
    start({ tier: 'B', onChange: () => changes.push(Date.now()), debounceMs: 30 });
    const listener = workspaceListener();

    for (let i = 0; i < 30; i += 1) listener('change', `node_modules/pkg/lib/chunk-${i}.js`);
    await new Promise((r) => setTimeout(r, 200));
    expect(changes).toHaveLength(0);

    listener('change', 'src/a.ts');
    await vi.waitFor(() => expect(changes).toHaveLength(1), { timeout: 3000 });
  });

  test('filename 为 null 时放行——漏刷一次比多刷一次糟得多', async () => {
    const changes: number[] = [];
    start({ tier: 'B', onChange: () => changes.push(Date.now()), debounceMs: 20 });

    workspaceListener()('rename', null);
    await vi.waitFor(() => expect(changes).toHaveLength(1), { timeout: 3000 });
  });
});

describe('轮询（1.5s 兜底）', () => {
  test('快照变了才触发，首拍只建立基线', async () => {
    const changes: number[] = [];
    let snapshot = 'A';
    start({
      tier: 'C',
      onChange: () => changes.push(Date.now()),
      pollStatus: async () => snapshot,
      pollMs: 20,
      debounceMs: 10,
    });

    await new Promise((r) => setTimeout(r, 200));
    expect(changes).toHaveLength(0);

    snapshot = 'B';
    await vi.waitFor(() => expect(changes).toHaveLength(1), { timeout: 3000 });

    await new Promise((r) => setTimeout(r, 200));
    expect(changes).toHaveLength(1);
  });

  test('探针失败不终止轮询——git 一时不可用是暂态', async () => {
    const changes: number[] = [];
    let snapshot = 'A';
    let failing = false;
    start({
      tier: 'C',
      onChange: () => changes.push(Date.now()),
      pollStatus: async () => {
        if (failing) throw new Error('index.lock');
        return snapshot;
      },
      pollMs: 20,
      debounceMs: 10,
    });

    await new Promise((r) => setTimeout(r, 100));
    failing = true;
    await new Promise((r) => setTimeout(r, 100));
    failing = false;
    snapshot = 'B';
    await vi.waitFor(() => expect(changes).toHaveLength(1), { timeout: 3000 });
  });

  test('close() 之后不再轮询', async () => {
    const changes: number[] = [];
    let snapshot = 'A';
    const handle = start({
      tier: 'C',
      onChange: () => changes.push(Date.now()),
      pollStatus: async () => snapshot,
      pollMs: 20,
      debounceMs: 10,
    });

    await new Promise((r) => setTimeout(r, 100));
    handle.close();
    snapshot = 'B';
    await new Promise((r) => setTimeout(r, 200));
    expect(changes).toHaveLength(0);
  });
});

describe('原生档的低频安全轮询', () => {
  test('A 档：原生监听一个事件都没报，快照变了照样刷新', async () => {
    const changes: number[] = [];
    let snapshot = 'v1';
    start({
      tier: 'A',
      safetyPollMs: 20,
      pollStatus: async () => snapshot,
      onChange: () => changes.push(Date.now()),
    });
    await new Promise((r) => setTimeout(r, 60));
    expect(changes).toHaveLength(0);

    snapshot = 'v2';
    await vi.waitFor(() => expect(changes.length).toBeGreaterThan(0), { timeout: 2000 });
  });

  test('安全轮询不翻 mode——原生监听还活着，只是不完整', async () => {
    let snapshot = 'v1';
    const degrades: Error[] = [];
    const handle = start({
      tier: 'A',
      safetyPollMs: 20,
      pollStatus: async () => snapshot,
      onDegrade: (cause) => degrades.push(cause),
    });
    snapshot = 'v2';
    await new Promise((r) => setTimeout(r, 120));
    expect(handle.mode).toBe('native');
    expect(degrades).toHaveLength(0);
  });

  test('B 档同样跑安全轮询——它与「有没有 ignore」无关', async () => {
    const changes: number[] = [];
    let snapshot = 'v1';
    start({
      tier: 'B',
      safetyPollMs: 20,
      pollStatus: async () => snapshot,
      onChange: () => changes.push(Date.now()),
    });
    await new Promise((r) => setTimeout(r, 60));
    snapshot = 'v2';
    await vi.waitFor(() => expect(changes.length).toBeGreaterThan(0), { timeout: 2000 });
  });

  test('降级之后周期收到 1.5s 那一档，而不是继续等 30s', async () => {
    const changes: number[] = [];
    let snapshot = 'v1';
    const handle = start({
      tier: 'A',
      safetyPollMs: 10_000,
      pollMs: 20,
      pollStatus: async () => snapshot,
      onChange: () => changes.push(Date.now()),
    });
    await new Promise((r) => setTimeout(r, 60));

    (recursiveCalls()[0] as WatchCall).watcher.emit('error', new Error('ENOSPC'));
    expect(handle.mode).toBe('polling');
    snapshot = 'v2';
    await vi.waitFor(() => expect(changes.length).toBeGreaterThan(0), { timeout: 2000 });
  });
});

describe('降级为轮询（兜底）', () => {
  test('工作区 watch 出错 → mode 翻成 polling，轮询接上，只上报一次', async () => {
    const degrades: Error[] = [];
    const changes: number[] = [];
    let snapshot = 'A';
    const handle = start({
      tier: 'A',
      onChange: () => changes.push(Date.now()),
      onDegrade: (cause) => degrades.push(cause),
      pollStatus: async () => snapshot,
      pollMs: 20,
      debounceMs: 10,
    });

    expect(handle.mode).toBe('native');
    (recursiveCalls()[0] as WatchCall).watcher.emit('error', new Error('ENOSPC'));

    expect(handle.mode).toBe('polling');
    expect(degrades.map((e) => e.message)).toEqual(['ENOSPC']);

    (calls[0] as WatchCall).watcher.emit('error', new Error('ENOSPC again'));
    expect(degrades).toHaveLength(1);

    snapshot = 'B';
    await vi.waitFor(() => expect(changes).toHaveLength(1), { timeout: 3000 });
  });

  test('出错的工作区 watcher 被显式关掉，不是只把引用丢掉', () => {
    const handle = start({ tier: 'A', onDegrade: () => {} });
    const workspace = (recursiveCalls()[0] as WatchCall).watcher;

    workspace.emit('error', new Error('ENOSPC'));
    expect(workspace.closed).toBe(true);

    handle.close();
  });

  test('C 档下 `.git` watch 建不起来也不上报降级——它本来就在轮询', () => {
    failWatch = (path) => path.endsWith('.git');
    const degrades: Error[] = [];
    const handle = start({ tier: 'C', onDegrade: (cause) => degrades.push(cause) });

    expect(degrades).toEqual([]);
    expect(handle.mode).toBe('polling');
  });

  test('同一个失败在 B 档照样上报——上一条不是「反正什么都不报」', () => {
    failWatch = (path) => path.endsWith('.git');
    const degrades: Error[] = [];
    const handle = start({ tier: 'B', onDegrade: (cause) => degrades.push(cause) });

    expect(degrades.map((e) => e.message)).toEqual(['ENOSPC']);
    expect(handle.mode).toBe('polling');
  });
});
