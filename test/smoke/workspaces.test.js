import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeFixtures } from '../fixtures/make.mjs';
import {
  assertCleanExit,
  authedGet,
  BIN,
  cleanupOnExit,
  openEvents,
  startDifftab,
  waitUntil,
} from './helpers.js';

const cwd = mkdtempSync(join(tmpdir(), 'difftab-set-'));
cleanupOnExit(() => cwd);
const paths = ['a/app', 'b/app'];
for (const path of paths) {
  const root = join(cwd, path);
  mkdirSync(join(root, 'src'), { recursive: true });
  assert.equal(spawnSync('git', ['init'], { cwd: root }).status, 0);
  writeFileSync(
    join(root, 'src/index.ts'),
    `${path} needle\n`.repeat(path === paths[0] ? 3000 : 1),
  );
}
test('逐项报告无效路径并拒绝部分启动', () => {
  const r = spawnSync(
    process.execPath,
    [BIN, '--no-open', ...paths, 'missing', 'also-missing', 'a/app/missing/..'],
    {
      cwd,
      encoding: 'utf8',
      timeout: 5000,
    },
  );
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /missing.*\nalso-missing/);
  assert.ok(r.stderr.includes('a/app/missing/..'));
});
test('按集合复用，按首次顺序读取，隔离路径和搜索预算', async (t) => {
  const launch = async (...args) => {
    const s = await startDifftab({ cwd, args: [BIN, '--no-open', ...args] });
    t.after(s.stop);
    return s;
  };
  const a = await launch(paths[0]);
  symlinkSync(join(cwd, paths[0], 'src'), join(cwd, 'alias'), 'junction');
  assert.equal((await launch('alias/..')).url, a.url);
  const pair = await launch(...paths);
  assert.equal((await launch(...paths.toReversed())).url, pair.url);
  assert.equal((await launch(paths[0], `${paths[0]}/src`)).url, a.url);
  assert.equal(new Set([a.url, pair.url, (await launch(paths[1])).url]).size, 3);
  const get = (path) => authedGet(pair.port, pair.token, `/api/${path}`);
  const { workspaces } = JSON.parse((await get('state')).body);
  assert.deepEqual(
    workspaces.map((w) => w.name),
    paths,
  );
  assert.equal((await get('state?workspace=unknown')).status, 400);
  assert.equal((await get('file?root=a&path=src/index.ts')).status, 400);
  const [first, second] = workspaces;
  const file = (path) => get(`file?workspace=${first.id}&path=${path}`);
  assert.equal((await file('../../b/app/src/index.ts')).status, 400);
  symlinkSync(join(cwd, paths[1]), join(cwd, paths[0], 'link'), 'junction');
  assert.equal((await file('link/src/index.ts')).status, 400);
  const results = await Promise.all(
    [first, second].map(async (w) =>
      JSON.parse((await get(`search?q=needle&workspace=${w.id}`)).body),
    ),
  );
  assert.ok(results[0].truncated);
  assert.equal(results[1].files[0].matches.length, 1);
  assert.equal(results[0].files[0].matches.length, 1000);
  writeFileSync(join(cwd, paths[0], 'big.txt'), `wide ${'x'.repeat(5000)}\n`.repeat(900));
  const large = JSON.parse((await get(`search?q=wide&workspace=${first.id}`)).body);
  assert.equal(large.truncated, true);
  assert.ok(large.files[0].matches.length > 0 && large.files[0].matches.length < 900);
});

test('关联工作区和子模块各自读取 HEAD，移动一个根不影响其他工作区', async (t) => {
  const dest = join(cwd, 'repos');
  const repos = makeFixtures(dest, ['linkedWorktree', 'submodule']);
  const roots = [
    join(dest, 'worktree-main'),
    repos.linkedWorktree,
    repos.submoduleParent,
    repos.submodule,
  ];
  const server = await startDifftab({ cwd, args: [BIN, '--no-open', ...roots] });
  t.after(server.stop);
  const get = (i) => authedGet(server.port, server.token, `/api/state?workspace=w${i}`);
  const states = await Promise.all(roots.map(async (_, i) => JSON.parse((await get(i)).body)));
  const [main, linked, parent, child] = states;
  assert.equal(main.branch.oid, linked.branch.oid);
  assert.equal(main.files.length, 0);
  assert.ok(linked.files.some((f) => f.path === 'shared.txt'));
  assert.ok(parent.files.some((f) => f.path === 'vendor/child'));
  assert.ok(child.files.some((f) => f.path === 'child.txt'));
  assert.notEqual(parent.branch.oid, child.branch.oid);
  renameSync(roots[1], `${roots[1]}-away`);
  assert.equal((await get(1)).status, 503);
  assert.equal((await get(2)).status, 200);
  renameSync(`${roots[1]}-away`, roots[1]);
  assert.equal((await get(1)).status, 200);
});

test('共用 SSE，单根监听降级不改变另一根，断开后空闲退出', async (t) => {
  const dirs = ['first', 'second'].map((name) => join(cwd, name));
  for (const dir of dirs) assert.equal(spawnSync('git', ['init', dir]).status, 0);
  const server = await startDifftab({
    cwd,
    args: [BIN, '--no-open', ...dirs],
    env: { DIFFTAB_WATCH_TIER: 'B', DIFFTAB_IDLE_MS: '1800' },
  });
  t.after(server.stop);
  const state = async (i) => authedGet(server.port, server.token, `/api/state?workspace=w${i}`);
  const away = `${dirs[0]}-away`;
  renameSync(dirs[0], away);
  const events = openEvents(server.port, server.token);
  t.after(() => events.close());
  await events.connected;
  await waitUntil(() => events.body.includes('"workspace":"w0"'), 5000, '失效通知');
  assert.equal((await state(0)).status, 503);
  renameSync(away, dirs[0]);
  assert.equal(JSON.parse((await state(0)).body).watch.mode, 'polling');
  assert.equal(JSON.parse((await state(1)).body).watch.mode, 'native');
  writeFileSync(join(dirs[1], '.git', 'HEAD'), 'ref: refs/heads/another\n');
  await waitUntil(() => events.body.includes('"workspace":"w1"'), 5000, '另一工作区变更');
  events.close();
  await assertCleanExit(server);
});
