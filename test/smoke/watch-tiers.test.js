import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeFixtures } from '../fixtures/make.mjs';
import {
  authedGet,
  cleanupOnExit,
  once,
  openEvents,
  sleep,
  startDifftab,
  waitUntil,
} from './helpers.js';

const DEEP = ['node_modules', 'some-dep', 'lib', 'nested'];

const QUIET_MS = 1_500;

let workdir;
let repos;
cleanupOnExit(() => workdir);

const setup = once(async () => {
  workdir = mkdtempSync(join(tmpdir(), 'difftab-tiers-'));
  repos = makeFixtures(join(workdir, 'repos'), ['staged']);
  mkdirSync(join(repos.staged, ...DEEP), { recursive: true });
});

function expectedTier() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  const hasIgnore = major > 24 || (major === 24 && minor >= 14);
  if (hasIgnore) return 'A';
  return process.platform === 'linux' ? 'C' : 'B';
}

function countInotifyWatches(pid) {
  const dir = `/proc/${pid}/fdinfo`;
  let total = 0;
  for (const fd of readdirSync(dir)) {
    let content;
    try {
      content = readFileSync(join(dir, fd), 'utf8');
    } catch {
      continue;
    }
    for (const line of content.split('\n')) {
      if (line.startsWith('inotify wd:')) total += 1;
    }
  }
  return total;
}

test('自动判定的那一档：node_modules 深层批量写入不刷新，同一轮里仓库内的新文件必须刷新', async (t) => {
  await setup();
  const server = await startDifftab({ cwd: repos.staged });
  try {
    const sse = openEvents(server.port, server.token);
    await sse.connected;
    await sleep(300);

    const state = JSON.parse((await authedGet(server.port, server.token, '/api/state')).body);
    const { tier, mode } = state.watch;
    t.diagnostic(`平台 ${process.platform} · Node ${process.versions.node} → 档位 ${tier}`);
    assert.equal(tier, expectedTier(), '判到的档位与三档表对不上');

    await sleep(QUIET_MS);
    const baseline = sse.count;
    if (baseline > 0) t.diagnostic(`起监听阶段先来了 ${baseline} 个事件，已作为零点扣除`);

    if (tier === 'C') {
      assert.equal(mode, 'polling', 'C 档的工作区通路一开始就该是轮询');
      t.diagnostic('C 档：过滤这条不适用（轮询不看 isIgnored），由 inotify 用量那条覆盖');
      sse.close();
      return;
    }
    assert.equal(mode, 'native', `${tier} 档应当在原生监听，实际是 ${mode}`);

    const stamp = Date.now();
    const deep = join(repos.staged, ...DEEP);
    const write = (name) => writeFileSync(join(deep, name), `module.exports = '${name}';\n`);

    const SLOW_WRITES = 6;
    const slowStart = sse.count;
    for (let i = 0; i < SLOW_WRITES; i += 1) {
      write(`slow-${stamp}-${i}.js`);
      await sleep(250);
    }
    await sleep(QUIET_MS);
    const slowDelta = sse.count - slowStart;

    t.diagnostic(`往 ${DEEP.join('/')} 间隔写入 ${SLOW_WRITES} 次引出的刷新：${slowDelta} 个`);
    assert.equal(slowDelta, 0, `${tier} 档：node_modules 深层写入引出了刷新——逐段过滤没生效`);

    writeFileSync(join(repos.staged, `probe-${stamp}.md`), 'a real change\n');
    await waitUntil(() => sse.count > baseline, 10_000, `${tier} 档对仓库内新文件的刷新`);
    sse.close();
  } finally {
    await server.stop();
  }
});

async function assertNoSelfExcitation(t, path, culprit) {
  const server = await startDifftab({ cwd: repos.staged });
  try {
    const sse = openEvents(server.port, server.token);
    await sse.connected;
    await sleep(QUIET_MS);
    const baseline = sse.count;

    for (let i = 0; i < 3; i += 1) {
      const res = await authedGet(server.port, server.token, path);
      assert.equal(res.status, 200, `${path} 返回了 ${res.status}：${res.body}`);
      await sleep(200);
    }
    await sleep(QUIET_MS);
    t.diagnostic(`请求 3 次 ${path}：事件数 ${baseline} → ${sse.count}`);
    assert.equal(
      sse.count,
      baseline,
      `请求 ${path} 引出了 ${sse.count - baseline} 次刷新——${culprit} 多半在碰 .git`,
    );
    sse.close();
  } finally {
    await server.stop();
  }
}

test('读 /api/state 不会引出刷新事件——自激循环的判据', async (t) => {
  await setup();
  await assertNoSelfExcitation(t, '/api/state', 'git status');
});

test('取「暂存后又改回 HEAD」那个文件的 diff 不会引出刷新事件', async (t) => {
  await setup();
  await assertNoSelfExcitation(t, '/api/diff?path=e.txt', 'git diff');
});

test('Linux · inotify 用量：A 档不随 node_modules 的目录数增长，C 档只有 .git 侧那几条', async (t) => {
  await setup();
  if (process.platform !== 'linux') {
    t.skip('inotify 是 Linux 专有');
    return;
  }

  const big = makeFixtures(join(workdir, 'big'), ['staged']).staged;
  const PACKAGES = 200;
  for (let i = 0; i < PACKAGES; i += 1) {
    mkdirSync(join(big, 'node_modules', `pkg-${i}`, 'lib'), { recursive: true });
  }
  const dirCount = PACKAGES * 2;

  const server = await startDifftab({ cwd: big });
  try {
    const sse = openEvents(server.port, server.token);
    await sse.connected;
    await sleep(500);

    const state = JSON.parse((await authedGet(server.port, server.token, '/api/state')).body);
    const { tier, mode } = state.watch;
    const watches = countInotifyWatches(server.child.pid);
    t.diagnostic(
      `档位 ${tier} · mode=${mode} · ${dirCount} 个 node_modules 目录 → inotify watch ${watches} 个`,
    );
    sse.close();

    assert.ok(watches >= 1, 'inotify watch 数为 0——计数手段坏了，或者监听根本没起来');

    if (tier === 'C') {
      assert.equal(mode, 'polling', 'C 档的工作区通路一开始就该是轮询');
      assert.ok(watches <= 9, `C 档的 inotify 用量应为个位数，实为 ${watches}`);
      return;
    }

    assert.equal(tier, expectedTier(), '判到的档位与三档表对不上');
    assert.equal(mode, 'native', `A 档已经落到 ${mode}——低 watch 数不能算作过滤生效`);
    assert.ok(watches <= 24, `A 档的 inotify 用量偏高(${watches})——ignore 可能没生效`);
    assert.ok(
      watches * 10 < dirCount,
      `A 档的 inotify 用量与 node_modules 的目录数同阶(${watches} vs ${dirCount})`,
    );
  } finally {
    await server.stop();
  }
});
