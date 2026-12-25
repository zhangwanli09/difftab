import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  detectTier,
  forcedTierWarning,
  initialMode,
  resolveTier,
  supportsIgnoreOption,
  TIER_ENV,
  type WatchTier,
  WatchTierError,
} from '../../../src/server/watch/tier.ts';
import {
  createWatcher,
  gitWatchDirs,
  type WatchHandle,
} from '../../../src/server/watch/watcher.ts';

describe('档位判定', () => {
  test('`ignore` 的分界线正好在 24.14.0', () => {
    expect(supportsIgnoreOption('24.14.0')).toBe(true);
    expect(supportsIgnoreOption('24.13.99')).toBe(false);
    expect(supportsIgnoreOption('24.9.0')).toBe(false);
    expect(supportsIgnoreOption('23.99.99')).toBe(false);
    expect(supportsIgnoreOption('25.0.0')).toBe(true);
    expect(supportsIgnoreOption('26.4.1')).toBe(true);
  });

  test('预发布版按 semver 算作低于同版本正式版', () => {
    expect(supportsIgnoreOption('24.14.0-rc.1')).toBe(false);
    expect(supportsIgnoreOption('24.15.0-nightly20260101abc')).toBe(true);
  });

  test('版本号解析不出来时倒向「没有 ignore」那一侧', () => {
    for (const weird of ['', 'v24', 'unknown', '24.x.0']) {
      expect(supportsIgnoreOption(weird)).toBe(false);
    }
  });

  test('三档按「有没有 ignore」× 平台分', () => {
    expect(detectTier('24.14.0', 'linux')).toBe('A');
    expect(detectTier('24.14.0', 'darwin')).toBe('A');
    expect(detectTier('24.14.0', 'win32')).toBe('A');
    expect(detectTier('22.0.0', 'darwin')).toBe('B');
    expect(detectTier('22.0.0', 'win32')).toBe('B');
    expect(detectTier('22.0.0', 'linux')).toBe('C');
  });

  test('C 档的工作区通路一开始就是轮询，A / B 是原生监听', () => {
    expect(initialMode('C')).toBe('polling');
    expect(initialMode('A')).toBe('native');
    expect(initialMode('B')).toBe('native');
  });
});

describe(`${TIER_ENV}（S3b2 六条验收项的自查前提）`, () => {
  test('三档都能强制指定，盖过运行时判定', () => {
    for (const tier of ['A', 'B', 'C'] as const) {
      expect(resolveTier({ [TIER_ENV]: tier }, '22.0.0', 'linux')).toBe(tier);
    }
  });

  test('大小写与空白不计较', () => {
    expect(resolveTier({ [TIER_ENV]: ' b ' }, '26.0.0', 'linux')).toBe('B');
  });

  test('没设或空串时按运行时判定', () => {
    expect(resolveTier({}, '22.0.0', 'linux')).toBe('C');
    expect(resolveTier({ [TIER_ENV]: '  ' }, '26.0.0', 'darwin')).toBe('A');
  });

  test('在没有 `ignore` 的 Node 上强制 A 档：提醒一句，但照样启动', () => {
    expect(forcedTierWarning({ [TIER_ENV]: 'A' }, '22.0.0')).toMatch(/ignore/);
    expect(forcedTierWarning({ [TIER_ENV]: ' a ' }, '24.13.0')).not.toBeNull();
    expect(forcedTierWarning({ [TIER_ENV]: 'A' }, '24.14.0')).toBeNull();
    expect(forcedTierWarning({ [TIER_ENV]: 'B' }, '22.0.0')).toBeNull();
    expect(forcedTierWarning({}, '22.0.0')).toBeNull();
  });

  test('取值不合法时抛错，而不是悄悄退回自动判定', () => {
    for (const bad of ['D', 'auto', 'native', 'AB']) {
      expect(() => resolveTier({ [TIER_ENV]: bad }, '22.0.0', 'darwin')).toThrow(WatchTierError);
    }
    expect(() => resolveTier({ [TIER_ENV]: 'D' })).toThrow(/must be one of A, B, C/);
  });
});

describe('watch:`.git` 侧与工作区侧（跑真实文件系统）', () => {
  const dirs: string[] = [];
  const handles: WatchHandle[] = [];

  afterEach(() => {
    for (const handle of handles) handle.close();
    handles.length = 0;
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    dirs.length = 0;
  });

  function fakeGitDir(): string {
    const root = mkdtempSync(join(tmpdir(), 'difftab-watch-'));
    dirs.push(root);
    const gitDir = join(root, '.git');
    for (const rel of ['refs/heads', 'refs/remotes/origin', 'objects/ab', 'logs']) {
      mkdirSync(join(gitDir, ...rel.split('/')), { recursive: true });
    }
    writeFileSync(join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(gitDir, 'index'), 'binary-ish');
    writeFileSync(join(gitDir, 'refs', 'heads', 'main'), `${'0'.repeat(40)}\n`);
    return gitDir;
  }

  const watchFor = (
    gitDir: string,
    calls: number[],
    {
      debounceMs = 200,
      tier = 'C',
      repoRoot = dirname(gitDir),
    }: { debounceMs?: number; tier?: WatchTier; repoRoot?: string } = {},
  ): WatchHandle => {
    const handle = createWatcher({
      gitDir,
      repoRoot,
      tier,
      pollStatus: async () => 'unchanged',
      pollMs: 60_000,
      safetyPollMs: 60_000,
      debounceMs,
      onChange: () => calls.push(Date.now()),
      onDegrade: () => {},
    });
    handles.push(handle);
    return handle;
  };

  async function armed(probe: string, calls: number[], debounceMs = 200): Promise<void> {
    await vi.waitFor(
      () => {
        writeFileSync(probe, String(Date.now()));
        expect(calls.length).toBeGreaterThan(0);
      },
      { timeout: 5000, interval: 50 },
    );
    await new Promise((r) => setTimeout(r, debounceMs * 2));
    calls.length = 0;
  }

  test('盯的全是目录，且绝不包含 objects', () => {
    const gitDir = fakeGitDir();
    const watched = gitWatchDirs(gitDir);

    expect(watched).toContain(gitDir);
    expect(watched).toContain(join(gitDir, 'refs'));
    expect(watched).toContain(join(gitDir, 'refs', 'heads'));
    for (const dir of watched) {
      expect(statSync(dir).isDirectory()).toBe(true);
      expect(dir).not.toContain(join(gitDir, 'objects'));
      expect(dir).not.toContain(join(gitDir, 'logs'));
    }
  });

  test('清单里缺目录不算错误——有几个盯几个', () => {
    const root = mkdtempSync(join(tmpdir(), 'difftab-watch-'));
    dirs.push(root);
    expect(gitWatchDirs(root)).toEqual([root]);
    expect(gitWatchDirs(join(root, 'does-not-exist'))).toEqual([]);
  });

  test('改 HEAD 会触发一次刷新', async () => {
    const gitDir = fakeGitDir();
    const calls: number[] = [];
    watchFor(gitDir, calls);
    await armed(join(gitDir, 'difftab-arm-probe'), calls);

    writeFileSync(join(gitDir, 'HEAD'), 'ref: refs/heads/feature\n');
    await vi.waitFor(() => expect(calls.length).toBe(1), { timeout: 3000, interval: 20 });
  }, 15_000);

  test('一串写入被合并成一次刷新——一条 git commit 就是五六个事件', async () => {
    const gitDir = fakeGitDir();
    const calls: number[] = [];
    watchFor(gitDir, calls);
    await armed(join(gitDir, 'difftab-arm-probe'), calls);

    writeFileSync(join(gitDir, 'index.lock'), '');
    writeFileSync(join(gitDir, 'index'), 'updated');
    rmSync(join(gitDir, 'index.lock'));
    writeFileSync(join(gitDir, 'COMMIT_EDITMSG'), 'msg\n');
    writeFileSync(join(gitDir, 'refs', 'heads', 'main'), `${'1'.repeat(40)}\n`);

    await vi.waitFor(() => expect(calls.length).toBe(1), { timeout: 3000, interval: 20 });
    await new Promise((r) => setTimeout(r, 400));
    expect(calls).toHaveLength(1);
  }, 15_000);

  test('objects/ 里的写入不触发刷新——这条钉的就是「不递归」', async () => {
    const gitDir = fakeGitDir();
    const calls: number[] = [];
    watchFor(gitDir, calls, { debounceMs: 50 });
    await armed(join(gitDir, 'difftab-arm-probe'), calls, 50);

    writeFileSync(join(gitDir, 'objects', 'ab', 'cdef0123'), 'object payload');
    mkdirSync(join(gitDir, 'objects', 'cd'), { recursive: true });
    writeFileSync(join(gitDir, 'objects', 'cd', 'ef456789'), 'another');
    await new Promise((r) => setTimeout(r, 600));
    expect(calls).toHaveLength(0);

    writeFileSync(join(gitDir, 'HEAD'), 'ref: refs/heads/other\n');
    await vi.waitFor(() => expect(calls.length).toBe(1), { timeout: 3000, interval: 20 });
  }, 15_000);

  describe('工作区侧的三档', () => {
    function watchRepo(tier: 'A' | 'B', calls: number[]): string {
      const root = dirname(fakeGitDir());
      for (const rel of ['src', 'node_modules/pkg/lib']) {
        mkdirSync(join(root, ...rel.split('/')), { recursive: true });
      }
      writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;\n');
      writeFileSync(join(root, 'node_modules', 'pkg', 'lib', 'index.js'), 'module.exports = 1;\n');
      watchFor(join(root, '.git'), calls, { debounceMs: 100, tier, repoRoot: root });
      return root;
    }

    for (const tier of ['A', 'B'] as const) {
      const runs = tier === 'B' || supportsIgnoreOption(process.versions.node);
      test.skipIf(!runs)(
        `${tier} 档：node_modules 的嵌套子目录里批量写文件不触发刷新`,
        async () => {
          const calls: number[] = [];
          const repoRoot = watchRepo(tier, calls);
          await armed(join(repoRoot, 'src', 'arm-probe.txt'), calls, 100);

          const deep = join(repoRoot, 'node_modules', 'pkg', 'lib');
          for (let i = 0; i < 20; i += 1) {
            writeFileSync(join(deep, `chunk-${i}.js`), `module.exports = ${i};\n`);
          }
          mkdirSync(join(deep, 'nested'), { recursive: true });
          writeFileSync(join(deep, 'nested', 'deeper.js'), 'module.exports = 2;\n');
          await new Promise((r) => setTimeout(r, 600));
          expect(calls).toHaveLength(0);

          writeFileSync(join(repoRoot, 'src', 'a.ts'), 'export const a = 2;\n');
          await vi.waitFor(() => expect(calls.length).toBe(1), { timeout: 5000, interval: 20 });
        },
        20_000,
      );
    }
  });

  test('close() 之后不再有回调', async () => {
    const gitDir = fakeGitDir();
    const calls: number[] = [];
    const handle = watchFor(gitDir, calls, { debounceMs: 50 });
    await armed(join(gitDir, 'difftab-arm-probe'), calls, 50);

    writeFileSync(join(gitDir, 'HEAD'), 'ref: refs/heads/x\n');
    handle.close();
    await new Promise((r) => setTimeout(r, 400));
    expect(calls).toHaveLength(0);
    expect(handle.size).toBe(0);
  }, 15_000);
});
