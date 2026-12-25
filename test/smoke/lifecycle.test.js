import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeFixtures } from '../fixtures/make.mjs';
import {
  assertCleanExit,
  authedGet,
  BIN,
  cleanupOnExit,
  once,
  openEvents,
  sleep,
  startDifftab,
  waitForExit,
} from './helpers.js';

const IDLE_ENV = 'DIFFTAB_IDLE_MS';

let workdir;
let repos;
cleanupOnExit(() => workdir);

const setup = once(async () => {
  workdir = mkdtempSync(join(tmpdir(), 'difftab-lifecycle-'));
  repos = makeFixtures(join(workdir, 'repos'), ['staged']);
});

function registryEntriesFor(port) {
  const dir = join(tmpdir(), 'difftab');
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const found = [];
  for (const name of names) {
    try {
      const entry = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (entry.port === port) found.push(entry);
    } catch {}
  }
  return found;
}

function statusSnapshot(cwd) {
  const r = spawnSync('git', ['status', '--porcelain=v2', '--branch', '-uall', '-z'], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, `快照失败：${r.stderr}`);
  return r.stdout;
}

test('没有任何客户端时，宽限期一到就自己退——不留后台常驻进程', async () => {
  await setup();
  const server = await startDifftab({ cwd: repos.staged, env: { [IDLE_ENV]: '1500' } });

  await assertCleanExit(server, '空闲退出应当是正常退出，不是异常码');
  assert.match(server.stdout, /no tabs left/);
});

test('stdout 的读端先走了(`| head -1`)，空闲退出仍是干净的 0', async () => {
  await setup();
  const idleMs = 1500;
  const server = await startDifftab({ cwd: repos.staged, env: { [IDLE_ENV]: String(idleMs) } });
  const started = Date.now();
  server.child.stdout.destroy();

  await assertCleanExit(server, '写不出提示就该当没这回事，而不是崩掉');
  assert.ok(
    Date.now() - started > idleMs / 2,
    '进程在宽限期之前就没了——它是被某一次写打死的，不是自己走的',
  );
  assert.doesNotMatch(
    server.stderr,
    /EPIPE|ECONNRESET|ENOTCONN| {4}at /,
    `stderr 里出现了 Node 栈：\n${server.stderr}`,
  );
});

test('有一条 SSE 连着就不退，断开之后才开始数宽限期', async () => {
  await setup();
  const server = await startDifftab({ cwd: repos.staged, env: { [IDLE_ENV]: '1500' } });
  const events = openEvents(server.port, server.token);
  await events.connected;

  await sleep(3000);
  assert.equal(server.child.exitCode, null, '有客户端连着却退出了');
  const state = await authedGet(server.port, server.token, '/api/state');
  assert.equal(state.status, 200);

  events.close();
  await assertCleanExit(server);
});

test('多标签：关掉其中一个不退出，全部关掉后才在宽限期内退出', async () => {
  await setup();
  const server = await startDifftab({ cwd: repos.staged, env: { [IDLE_ENV]: '1500' } });
  const first = openEvents(server.port, server.token);
  const second = openEvents(server.port, server.token);
  await first.connected;
  await second.connected;

  first.close();
  await sleep(3000);
  assert.equal(server.child.exitCode, null, '还有一个标签开着，不该退');

  second.close();
  await assertCleanExit(server);
});

test('注册表条目写在 os.tmpdir()，退出时被清掉', async () => {
  await setup();
  const before = statusSnapshot(repos.staged);
  const server = await startDifftab({ cwd: repos.staged, env: { [IDLE_ENV]: '1500' } });

  const entries = registryEntriesFor(server.port);
  assert.equal(entries.length, 1, `os.tmpdir()/difftab 下没找到本次实例的条目`);
  assert.equal(entries[0].token, server.token);
  assert.equal(entries[0].pid, server.child.pid);
  assert.equal(statusSnapshot(repos.staged), before);

  await assertCleanExit(server);
  assert.deepEqual(registryEntriesFor(server.port), [], '退出后条目还在');
});

test('同一仓库再敲一次命令：复用已有实例，不起第二个进程', async () => {
  await setup();
  const server = await startDifftab({ cwd: repos.staged, env: { [IDLE_ENV]: '30000' } });
  try {
    const before = statusSnapshot(repos.staged);
    const second = spawnSync(process.execPath, [BIN], {
      cwd: repos.staged,
      env: { ...process.env, DIFFTAB_NO_OPEN: '1' },
      encoding: 'utf8',
      timeout: 30_000,
    });

    assert.equal(second.status, 0, `第二次启动失败：${second.stderr}`);
    assert.equal(second.stdout.split('\n')[0], server.url);
    assert.match(second.stdout, /reusing the instance/);
    const entries = registryEntriesFor(server.port);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].pid, server.child.pid);
    assert.equal(statusSnapshot(repos.staged), before);

    assert.equal(server.child.exitCode, null);
    const state = await authedGet(server.port, server.token, '/api/state');
    assert.equal(state.status, 200);
  } finally {
    await server.stop();
  }
});

test('陈旧条目（实例被 SIGKILL，来不及清理）不会挡住下一次启动', async () => {
  await setup();
  const dead = await startDifftab({ cwd: repos.staged, env: { [IDLE_ENV]: '30000' } });
  dead.child.kill('SIGKILL');
  await waitForExit(dead);
  assert.equal(registryEntriesFor(dead.port).length, 1, '前提没成立：条目已经被清掉了');

  const fresh = await startDifftab({ cwd: repos.staged, env: { [IDLE_ENV]: '30000' } });
  try {
    assert.notEqual(fresh.token, dead.token, '复用了一个已经死掉的实例');
    assert.doesNotMatch(fresh.stdout, /reusing/);
    const state = await authedGet(fresh.port, fresh.token, '/api/state');
    assert.equal(state.status, 200);
  } finally {
    await fresh.stop();
  }
});

test('探活端点答的是本仓库的身份，且同样过三道校验', async () => {
  await setup();
  const server = await startDifftab({ cwd: repos.staged, env: { [IDLE_ENV]: '30000' } });
  try {
    const ok = await authedGet(server.port, server.token, '/api/instance');
    assert.equal(ok.status, 200);
    const info = JSON.parse(ok.body);
    assert.equal(info.pid, server.child.pid);
    assert.match(info.repoRoot.replace(/\\/g, '/'), /\/staged$/);

    const anonymous = await authedGet(server.port, 'wrong-token', '/api/instance');
    assert.equal(anonymous.status, 403);
  } finally {
    await server.stop();
  }
});

test(`${IDLE_ENV} 写错时是一句话报错，不是 Node 异常栈`, async () => {
  await setup();
  await assert.rejects(
    () => startDifftab({ cwd: repos.staged, env: { [IDLE_ENV]: 'soon' }, timeoutMs: 10_000 }),
    (cause) => {
      assert.match(cause.message, /must be a positive number of milliseconds/);
      assert.doesNotMatch(cause.message, /at \w+ \(/, 'stderr 里出现了 Node 异常栈');
      return true;
    },
  );
});
