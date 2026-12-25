import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createWatcher } from '../../../src/server/watch/watcher.ts';

const made: FakeWatcher[] = [];

class FakeWatcher extends EventEmitter {
  closed = false;
  close() {
    this.closed = true;
  }
}

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    watch: () => {
      const w = new FakeWatcher();
      made.push(w);
      return w;
    },
  };
});

function fakeGitDir(): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'difftab-watch-err-')), '.git');
  mkdirSync(join(dir, 'refs', 'heads'), { recursive: true });
  return dir;
}

afterEach(() => {
  made.length = 0;
});

function watcherOn(gitDir: string, onDegrade: (cause: Error) => void) {
  return createWatcher({
    gitDir,
    repoRoot: join(gitDir, '..'),
    tier: 'B',
    onChange: () => {},
    pollStatus: async () => 'unchanged',
    pollMs: 60_000,
    onDegrade,
  });
}

describe('createWatcher 的 error 事件', () => {
  test('出错的 watcher 从 size 里摘掉——它已经不送事件了', () => {
    const degrades: Error[] = [];
    const handle = watcherOn(fakeGitDir(), (cause) => degrades.push(cause));
    const before = handle.size;
    expect(before).toBeGreaterThan(1);

    made[0]?.emit('error', new Error('ENOSPC'));

    expect(handle.size).toBe(before - 1);
    expect(degrades.map((e) => e.message)).toEqual(['ENOSPC']);
    expect(handle.mode).toBe('polling');
    handle.close();
  });

  test('refs/ 那几条锦上添花的 watch 出错不拖着整个工具降级', () => {
    const degrades: Error[] = [];
    const handle = watcherOn(fakeGitDir(), (cause) => degrades.push(cause));
    const before = handle.size;

    made[1]?.emit('error', new Error('EPERM'));

    expect(degrades).toEqual([]);
    expect(handle.mode).toBe('native');
    expect(handle.size).toBe(before - 1);
    handle.close();
  });

  test('close 之后再冒出来的错误不再上报', () => {
    const degrades: Error[] = [];
    const handle = watcherOn(fakeGitDir(), (cause) => degrades.push(cause));

    handle.close();
    made[0]?.emit('error', new Error('too late'));

    expect(degrades).toEqual([]);
  });
});
