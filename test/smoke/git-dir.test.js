import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { test } from 'node:test';
import { makeFixtures } from '../fixtures/make.mjs';
import { authedGet, cleanupOnExit, once, startDifftab } from './helpers.js';

let workdir;
let repos;
cleanupOnExit(() => workdir);

const setup = once(async () => {
  workdir = mkdtempSync(join(tmpdir(), 'difftab-gitdir-'));
  repos = makeFixtures(join(workdir, 'repos'), ['linkedWorktree', 'submodule']);
});

function realGitDir(cwd) {
  const r = spawnSync('git', ['rev-parse', '--git-dir'], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `rev-parse --git-dir 失败：${r.stderr}`);
  const out = r.stdout.trim();
  return isAbsolute(out) ? out : resolve(cwd, out);
}

async function expectMergeMarked(root, label) {
  const gitDir = realGitDir(root);

  assert.ok(
    statSync(join(root, '.git')).isFile(),
    `${label}：期望 <root>/.git 是文件（linked worktree / submodule 的形态）`,
  );
  assert.notEqual(gitDir, join(root, '.git'), `${label}:git 目录不该就是 <root>/.git`);

  writeFileSync(join(gitDir, 'MERGE_HEAD'), `${'0'.repeat(40)}\n`);

  const server = await startDifftab({ cwd: root });
  try {
    const state = JSON.parse((await authedGet(server.port, server.token, '/api/state')).body);
    assert.equal(
      state.branch.operation,
      'merge',
      `${label}：状态文件在 ${gitDir}，但页面没标出进行中的操作——git 目录多半是按 <root>/.git 拼的`,
    );
  } finally {
    await server.stop();
  }
}

test('linked worktree：状态文件在主仓库的 worktrees/ 下，照样标得出来', async () => {
  await setup();
  await expectMergeMarked(repos.linkedWorktree, 'linked worktree');
});

test('submodule：状态文件在父仓库的 modules/ 下，照样标得出来', async () => {
  await setup();
  await expectMergeMarked(repos.submodule, 'submodule');
});
