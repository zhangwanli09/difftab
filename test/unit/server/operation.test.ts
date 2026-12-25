import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { readOperation } from '../../../src/server/git/operation.ts';

let gitDir: string;

beforeEach(() => {
  gitDir = mkdtempSync(join(tmpdir(), 'difftab-gitdir-'));
});

afterEach(() => {
  rmSync(gitDir, { recursive: true, force: true });
});

function touch(relative: string): void {
  const segments = relative.split('/');
  const name = segments.pop() as string;
  const dir = join(gitDir, ...segments);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), '');
}

function mkdir(relative: string): void {
  mkdirSync(join(gitDir, relative), { recursive: true });
}

describe('readOperation', () => {
  test('干净的 git 目录 → undefined，而不是某个默认值', async () => {
    await expect(readOperation(gitDir)).resolves.toBeUndefined();
  });

  test('git 目录根本不存在时也只是 undefined，不抛', async () => {
    await expect(readOperation(join(gitDir, 'no-such-dir'))).resolves.toBeUndefined();
  });

  test.each([
    ['MERGE_HEAD', 'merge'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
    ['REVERT_HEAD', 'revert'],
    ['BISECT_LOG', 'bisect'],
  ])('%s → %s', async (file, operation) => {
    touch(file);
    await expect(readOperation(gitDir)).resolves.toBe(operation);
  });

  test('rebase-merge/ 目录 → rebase', async () => {
    mkdir('rebase-merge');
    await expect(readOperation(gitDir)).resolves.toBe('rebase');
  });

  test('rebase-apply/ 里有 rebasing → rebase，没有 → am', async () => {
    touch('rebase-apply/rebasing');
    await expect(readOperation(gitDir)).resolves.toBe('rebase');

    rmSync(join(gitDir, 'rebase-apply', 'rebasing'));
    await expect(readOperation(gitDir)).resolves.toBe('am');
  });

  test('rebase 的痕迹与 merge 的痕迹同时在时，报的是 rebase', async () => {
    mkdir('rebase-merge');
    touch('MERGE_HEAD');
    await expect(readOperation(gitDir)).resolves.toBe('rebase');
  });

  test('cherry-pick 排在 revert 之前是稳定的——两者的痕迹独立，不会互相顶掉', async () => {
    touch('REVERT_HEAD');
    await expect(readOperation(gitDir)).resolves.toBe('revert');
    touch('CHERRY_PICK_HEAD');
    await expect(readOperation(gitDir)).resolves.toBe('cherry-pick');
  });
});
