import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { makeFixtures } from '../fixtures/make.mjs';
import { cleanupOnExit, once, runFullFlow } from './helpers.js';

const WINDOWS = process.platform === 'win32';
const EVERYONE = '*S-1-1-0';

const NEEDED = ['unicodePaths', 'empty', 'staged', 'driverTraps'];

const locked = new Set();

function walkFiles(dir, visit) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, visit);
    else if (!entry.isSymbolicLink()) visit(full, false);
  }
  visit(dir, true);
}

function icacls(...args) {
  return spawnSync('icacls', args, { encoding: 'utf8' }).status === 0;
}

function denyWrites(gitDir) {
  locked.add(gitDir);
  if (WINDOWS) {
    icacls(gitDir, '/inheritance:d', '/T', '/C', '/Q');
    icacls(gitDir, '/deny', `${EVERYONE}:(OI)(CI)(W)`, '/T', '/C', '/Q');
    return;
  }
  walkFiles(gitDir, (path, isDir) => chmodSync(path, isDir ? 0o555 : 0o444));
}

function restoreWrites(gitDir) {
  locked.delete(gitDir);
  if (WINDOWS) {
    icacls(gitDir, '/remove:d', EVERYONE, '/T', '/C', '/Q');
    return;
  }
  walkFiles(gitDir, (path, isDir) => chmodSync(path, isDir ? 0o755 : 0o644));
}

function writesAreBlocked(gitDir) {
  const probe = join(gitDir, 'difftab-write-probe');
  try {
    writeFileSync(probe, 'x');
  } catch {
    return true;
  }
  unlinkSync(probe);
  return false;
}

function snapshotGitDir(gitDir) {
  const out = new Map();
  for (const entry of readdirSync(gitDir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    const sha = createHash('sha256').update(readFileSync(full)).digest('hex');
    out.set(relative(gitDir, full), `${lstatSync(full).mtimeMs}:${sha}`);
  }
  return out;
}

function changedEntries(before, after) {
  const changed = [];
  for (const [path, value] of after) {
    if (before.get(path) !== value) changed.push(before.has(path) ? path : `${path} （新增）`);
  }
  for (const path of before.keys()) if (!after.has(path)) changed.push(`${path} （删除）`);
  return changed.sort();
}

let workdir;
process.on('exit', () => {
  for (const gitDir of [...locked]) {
    try {
      restoreWrites(gitDir);
    } catch {}
  }
});
cleanupOnExit(() => workdir);

const fixtures = once(async () => {
  workdir = mkdtempSync(join(tmpdir(), 'difftab-ro-gitdir-'));
  return makeFixtures(join(workdir, 'repos'), NEEDED);
});

const lockedRun = once(async () => {
  const repos = await fixtures();
  const cwds = [repos.unicodePaths, repos.empty];
  for (const cwd of cwds) denyWrites(join(cwd, '.git'));

  if (!cwds.every((cwd) => writesAreBlocked(join(cwd, '.git')))) {
    return {
      skip: WINDOWS ? 'icacls 未能施加拒绝写入的 ACL' : 'chmod 未能挡住写入（以 root 跑？）',
    };
  }

  const results = [];
  for (const cwd of cwds) results.push(await runFullFlow(cwd));

  const stillBlocked = cwds.every((cwd) => writesAreBlocked(join(cwd, '.git')));
  for (const cwd of cwds) restoreWrites(join(cwd, '.git'));
  return { results, stillBlocked };
});

const snapshotRun = once(async () => {
  const repos = await fixtures();
  const cwd = repos.staged;
  const gitDir = join(cwd, '.git');
  let staleDay = 0;
  const makeStale = () => {
    const stale = new Date(Date.UTC(2020, 0, ++staleDay));
    for (const name of ['a.txt', 'd.txt']) utimesSync(join(cwd, name), stale, stale);
  };
  makeStale();

  const before = snapshotGitDir(gitDir);
  const result = await runFullFlow(cwd);
  const afterProduct = snapshotGitDir(gitDir);

  makeStale();
  spawnSync('git', ['status', '--porcelain=v2', '--branch', '-uall', '-z'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '1' },
  });
  const afterStatusControl = snapshotGitDir(gitDir);

  makeStale();
  spawnSync('git', ['diff', 'HEAD', '--', 'e.txt'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  });
  const afterDiffControl = snapshotGitDir(gitDir);

  return {
    result,
    byProduct: changedEntries(before, afterProduct),
    byControl: changedEntries(afterProduct, afterStatusControl),
    byDiffControl: changedEntries(afterStatusControl, afterDiffControl),
  };
});

const trapsRun = once(async () => {
  const repos = await fixtures();
  const cwd = repos.driverTraps;
  const gitDir = join(cwd, '.git');
  const before = snapshotGitDir(gitDir);
  const result = await runFullFlow(cwd);
  const afterProduct = snapshotGitDir(gitDir);

  const env = { ...process.env };
  delete env.GIT_NO_LAZY_FETCH;
  spawnSync('git', ['diff', 'HEAD~2', 'HEAD~1', '--', 'f.x'], { cwd, encoding: 'utf8', env });
  const afterControl = snapshotGitDir(gitDir);

  return {
    result,
    byProduct: changedEntries(before, afterProduct),
    byControl: changedEntries(afterProduct, afterControl),
  };
});

function ensureCovered(t, skip) {
  if (!skip) return true;
  if (!WINDOWS) {
    throw new Error(`${skip}——只读 .git 这一半没有覆盖到任何东西`);
  }
  t.skip(skip);
  return false;
}

test('A · 只读 .git 下，变更列表与每个文件的 diff 都照常返回', async (t) => {
  const { skip, results } = await lockedRun();
  if (!ensureCovered(t, skip)) return;

  for (const { cwd, state, diffs, commitPages, commitDiffs, refs, incoming } of results) {
    for (const res of [...commitPages, ...commitDiffs, refs, ...incoming]) {
      assert.equal(
        res.status,
        200,
        `只读 .git 下提交历史或分支列表返回了 ${res.status}:${res.body}`,
      );
    }
    assert.equal(state.status, 200, `${cwd} 的 /api/state 返回了 ${state.status}:${state.body}`);
    assert.ok(JSON.parse(state.body).files.length > 0, `${cwd} 的变更列表是空的——流程没跑到位`);
    assert.ok(diffs.length > 0, `${cwd}：一个 diff 都没取，流程没跑到位`);
    for (const res of diffs) {
      assert.equal(res.status, 200, `只读 .git 下 /api/diff 返回了 ${res.status}:${res.body}`);
      assert.equal(typeof JSON.parse(res.body).kind, 'string');
    }
  }
});

test('A · 锁在整个流程期间始终有效', async (t) => {
  const { skip, stillBlocked } = await lockedRun();
  if (!ensureCovered(t, skip)) return;
  assert.ok(stillBlocked, '流程跑完后 .git 又可写了——这一半的覆盖在中途失效了');
});

test('A · 报错里不出现 index.lock / 权限失败', async (t) => {
  const { skip, results } = await lockedRun();
  if (!ensureCovered(t, skip)) return;

  for (const { cwd, stderr, state, diffs } of results) {
    const text = [stderr, state.body, ...diffs.map((d) => d.body)].join('\n');
    assert.doesNotMatch(
      text,
      /index\.lock|Permission denied|Operation not permitted|Read-only file system/i,
      `${cwd}:git 试图写 .git`,
    );
  }
});

test('B · 完整流程跑完，.git 逐字节未变', async () => {
  const { result, byProduct } = await snapshotRun();
  assert.equal(result.state.status, 200, `/api/state 返回了 ${result.state.status}`);
  assert.ok(result.diffs.length > 0, '一个 diff 都没取，流程没跑到位');
  const eDiff = result.diffByPath.get('e.txt');
  assert.ok(eDiff, `e.txt 不在变更列表里：${result.files.map((f) => f.path).join(', ')}`);
  assert.equal(eDiff.status, 200, `e.txt 的 /api/diff 返回了 ${eDiff.status}：${eDiff.body}`);
  const { kind, patch } = JSON.parse(eDiff.body);
  assert.deepEqual({ kind, patch }, { kind: 'text', patch: '' });
  assert.deepEqual(
    byProduct,
    [],
    '产品跑完之后 .git 变了——检查 server/git/run.ts 的 GIT_OPTIONAL_LOCKS=0 与 ' +
      'diff.autoRefreshIndex=false。这类写入不会让任何 git 命令失败，也不改变输出，只有逐字节比对看得见',
  );
});

test('B · partial clone + cachetextconv：翻完整个提交历史，.git 逐字节未变', async () => {
  const { result, byProduct } = await trapsRun();
  assert.ok(result.commitDiffs.length > 0, '一个提交 diff 都没取，流程没跑到位');
  for (const res of result.commitDiffs) {
    const ok = res.status === 200 || JSON.parse(res.body).error?.code === 'unsupported';
    assert.ok(ok, `提交 diff 回了 ${res.status}：${res.body}`);
  }
  assert.ok(result.diffs.length > 0, '工作区那份 diff 没取，textconv 那条路没踩到');
  assert.deepEqual(
    byProduct,
    [],
    '产品跑完之后 .git 变了——检查 run.ts 的 GIT_NO_LAZY_FETCH 与 DIFF_GUARDS（--no-textconv）',
  );
});

test('B · 正面对照：默认环境下同一个仓库里的一条 git diff 确实改了 .git', async () => {
  const { byControl } = await trapsRun();
  assert.notDeepEqual(
    byControl,
    [],
    '对照组也没改动 .git——partial clone 与 cachetextconv 一个都没布成，上一条断言因此是空的',
  );
});

test('B · 正面对照：不设 GIT_OPTIONAL_LOCKS 的同一条 status 确实改了 .git', async () => {
  const { byControl } = await snapshotRun();
  assert.notDeepEqual(
    byControl,
    [],
    '对照组也没改动 .git——这个 fixture 触发不了 index 回写，上一条断言因此是空的',
  );
});

test('B · 正面对照：设着 GIT_OPTIONAL_LOCKS=0 的默认 git diff 照样改了 .git', async () => {
  const { byDiffControl } = await snapshotRun();
  assert.notDeepEqual(
    byDiffControl,
    [],
    '对照组也没改动 .git——e.txt 没能触发 diff 的 index 回写，「产品没改 .git」对 diff 那条路是空话',
  );
});

test('多工作区逐个运行完整流程，两个 Git 目录均保持不变', async () => {
  const { empty, unicodePaths } = await fixtures();
  const roots = [empty, unicodePaths];
  const snapshot = () => roots.map((root) => snapshotGitDir(join(root, '.git')));
  const before = snapshot();
  for (const [i, root] of roots.entries()) {
    const result = await runFullFlow(root, { roots, workspace: `w${i}` });
    assert.equal(result.state.status, 200);
    assert.deepEqual(snapshot(), before);
  }
});
