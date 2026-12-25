import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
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

const TIER_ENV = 'DIFFTAB_WATCH_TIER';

let workdir;
let repos;
cleanupOnExit(() => workdir);

const setup = once(async () => {
  workdir = mkdtempSync(join(tmpdir(), 'difftab-events-'));
  repos = makeFixtures(join(workdir, 'repos'), ['staged', 'unicodePaths']);
});

test('SSE 端点同样过三道校验——没有例外', async () => {
  await setup();
  const server = await startDifftab({ cwd: repos.staged });
  try {
    const anonymous = await new Promise((done, fail) => {
      const req = request({ host: '127.0.0.1', port: server.port, path: '/api/events' }, (res) =>
        done(res.statusCode),
      );
      req.on('error', fail);
      req.end();
    });
    assert.equal(anonymous, 403);
  } finally {
    await server.stop();
  }
});

test('连上就拿到 text/event-stream，且响应头与别的端点一样严', async () => {
  await setup();
  const server = await startDifftab({ cwd: repos.staged });
  try {
    const sse = openEvents(server.port, server.token);
    const res = await sse.connected;
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /^text\/event-stream/);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['content-length'], undefined);
    for (const header of Object.keys(res.headers)) {
      assert.ok(!header.toLowerCase().startsWith('access-control-'), `出现了 CORS 头 ${header}`);
    }
    sse.close();
  } finally {
    await server.stop();
  }
});

test('仓库里 git 写操作之后，SSE 推出一个 change 事件', async () => {
  await setup();
  const server = await startDifftab({ cwd: repos.staged });
  try {
    const sse = openEvents(server.port, server.token);
    await sse.connected;
    await sleep(300);
    const branch = spawnSync('git', ['checkout', '-b', 'difftab-probe'], {
      cwd: repos.staged,
      encoding: 'utf8',
    });
    assert.equal(branch.status, 0, `fixture 上切分支失败：${branch.stderr}`);

    await waitUntil(() => sse.count > 0, 15_000, '一个 change 事件');
    assert.match(sse.body, /event: change\ndata: \{.*\}\n/);
    sse.close();
  } finally {
    await server.stop();
  }
});

test(`${TIER_ENV} 能把三档逐个强制指定出来`, async () => {
  await setup();
  const seen = [];
  for (const tier of ['A', 'B', 'C']) {
    const server = await startDifftab({ cwd: repos.staged, env: { [TIER_ENV]: tier } });
    try {
      const state = await authedGet(server.port, server.token, '/api/state');
      seen.push(JSON.parse(state.body).watch);
    } finally {
      await server.stop();
    }
  }
  assert.deepEqual(seen, [
    { mode: 'native', tier: 'A' },
    { mode: 'native', tier: 'B' },
    { mode: 'polling', tier: 'C' },
  ]);
});

test(`${TIER_ENV}=C：工作区改动经轮询推出 change，且已存在的未跟踪目录里也算数`, async () => {
  await setup();
  const server = await startDifftab({ cwd: repos.unicodePaths, env: { [TIER_ENV]: 'C' } });
  let probe;
  try {
    const sse = openEvents(server.port, server.token);
    await sse.connected;

    let n = 0;
    probe = setInterval(() => {
      n += 1;
      writeFileSync(join(repos.unicodePaths, '未跟踪目录', `poll-probe-${n}.md`), `probe ${n}\n`);
    }, 400);

    await waitUntil(() => sse.count > 0, 15_000, 'C 档经轮询推出的 change');
    sse.close();
  } finally {
    clearInterval(probe);
    await server.stop();
  }
});

test(`${TIER_ENV} 写错时是一句话报错，不是 Node 异常栈`, async () => {
  await setup();
  await assert.rejects(
    () => startDifftab({ cwd: repos.staged, env: { [TIER_ENV]: 'D' }, timeoutMs: 10_000 }),
    (cause) => {
      assert.match(cause.message, /must be one of A, B, C/);
      assert.doesNotMatch(cause.message, /at \w+ \(/, 'stderr 里出现了 Node 异常栈');
      return true;
    },
  );
});
