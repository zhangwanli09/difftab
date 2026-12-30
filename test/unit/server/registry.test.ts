import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  matchesRoots,
  readRegistry,
  registryPath,
  removeRegistry,
  writeRegistry,
} from '../../../src/server/cli/registry.ts';

const cleanup: string[] = [];

function tempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'difftab-registry-'));
  cleanup.push(dir);
  return dir;
}

function entryFor(repoRoot: string, pid = process.pid) {
  return { pid, port: 45678, token: '45678.secret', repoRoot, startedAt: Date.now() };
}

afterEach(() => {
  for (const dir of cleanup.splice(0)) {
    rmSync(registryPath(dir), { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('键归一化', () => {
  test('同一个目录的不同写法落到同一个文件', () => {
    const dir = tempRepo();
    expect(registryPath(`${dir}${sep}`)).toBe(registryPath(dir));
    expect(registryPath(join(dir, '.'))).toBe(registryPath(dir));
  });

  test('注册和探活必须核对整个集合，路径顺序和重复成员不影响身份', () => {
    const a = tempRepo(),
      b = tempRepo(),
      c = tempRepo();
    const pair = { repoRoot: a, repoRoots: [a, b] };
    expect(matchesRoots(pair, [b, a, a])).toBe(true);
    expect(matchesRoots(pair, [a, c])).toBe(false);
    expect(matchesRoots(pair, a)).toBe(false);
    expect(matchesRoots({ repoRoot: a }, [a, b])).toBe(false);
    expect(matchesRoots({ repoRoot: a, repoRoots: [`${a}\0${b}`] }, [a, b])).toBe(false);
  });

  test('写入后用另一种写法读得回来', () => {
    const dir = tempRepo();
    writeRegistry(entryFor(dir));
    expect(readRegistry(`${dir}${sep}`)?.port).toBe(45678);
  });
});

describe('写入', () => {
  test('文件权限是 0o600——里面存着本次会话的 token', () => {
    if (process.platform === 'win32') return;
    const dir = tempRepo();
    const path = writeRegistry(entryFor(dir));
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  test('已存在的陈旧条目被覆盖，而不是让第二次启动直接失败', () => {
    const dir = tempRepo();
    writeRegistry({ ...entryFor(dir, 999_999), port: 1111 });
    writeRegistry(entryFor(dir));
    expect(readRegistry(dir)?.port).toBe(45678);
  });
});

describe('清理', () => {
  test('删自己写的那一条', () => {
    const dir = tempRepo();
    writeRegistry(entryFor(dir));
    removeRegistry(dir);
    expect(readRegistry(dir)).toBe(null);
  });

  test('别人的条目原样留着', () => {
    const dir = tempRepo();
    writeRegistry(entryFor(dir, process.pid + 1));
    removeRegistry(dir);
    expect(readRegistry(dir)?.port).toBe(45678);
  });

  test('解析不出来的条目也留着——解析失败不等于是自己的', () => {
    const dir = tempRepo();
    const path = registryPath(dir);
    writeRegistry(entryFor(dir));
    writeFileSync(path, '{"pid": 12', { mode: 0o600 });

    removeRegistry(dir);
    expect(readFileSync(path, 'utf8')).toBe('{"pid": 12');
  });
});
