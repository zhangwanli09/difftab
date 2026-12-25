import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeFixtures } from '../test/fixtures/make.mjs';
import { authedGet, openEvents, removeDir, sleep, startDifftab } from '../test/smoke/helpers.js';

const QUOTA_PATH = '/proc/sys/fs/inotify/max_user_watches';

const PACKAGES = 600;

const ASSERT_QUOTA = 128;

const EXPLORE_QUOTAS = [1, 4, 16];

const SAFETY_WAIT_MS = 45_000;

function sysctl(value) {
  const r = spawnSync('sudo', ['-n', 'sysctl', '-w', `fs.inotify.max_user_watches=${value}`], {
    encoding: 'utf8',
  });
  return r.status === 0;
}

const readState = async (server) =>
  JSON.parse((await authedGet(server.port, server.token, '/api/state')).body).watch;

async function probe(repo, quota, { refreshMs = 8_000, change } = {}) {
  if (!sysctl(quota)) throw new Error(`压低配额到 ${quota} 失败（需要免密 sudo）`);
  const server = await startDifftab({ cwd: repo });
  try {
    const sse = openEvents(server.port, server.token);
    await sse.connected;
    await sleep(1_000);

    const modeBefore = (await readState(server)).mode;
    const before = sse.count;
    const startedAt = Date.now();
    (change ?? (() => writeFileSync(join(repo, `probe-${Date.now()}.md`), 'a real change\n')))();

    let refreshed = false;
    for (let waited = 0; waited < refreshMs && !refreshed; waited += 200) {
      await sleep(200);
      refreshed = sse.count > before;
    }
    const elapsedMs = Date.now() - startedAt;
    const watch = await readState(server);
    sse.close();
    return {
      quota,
      tier: watch.tier,
      modeBefore,
      mode: watch.mode,
      refreshed,
      elapsedMs,
      stderr: server.stderr,
    };
  } finally {
    await server.stop();
  }
}

if (process.platform !== 'linux') {
  console.log(`SKIP inotify 是 Linux 专有（当前 ${process.platform}）`);
  process.exit(0);
}

const original = readFileSync(QUOTA_PATH, 'utf8').trim();
console.log(`# 原配额 fs.inotify.max_user_watches=${original}`);
if (!sysctl(original)) {
  console.error('FAIL 没有免密 sudo，改不了 sysctl——这条验收项在这台机器上做不了');
  process.exit(1);
}

const workdir = mkdtempSync(join(tmpdir(), 'difftab-inotify-'));
let failures = 0;
let asserted = true;

try {
  const repo = makeFixtures(join(workdir, 'repos'), ['staged']).staged;
  for (let i = 0; i < PACKAGES; i += 1) {
    mkdirSync(join(repo, 'src', `pkg-${i}`, 'lib'), { recursive: true });
  }
  const deepFile = join('src', `pkg-${PACKAGES - 1}`, 'lib', 'deep.txt');
  writeFileSync(join(repo, deepFile), 'v1\n');
  for (const args of [
    ['add', deepFile],
    ['-c', 'user.email=ci@example.com', '-c', 'user.name=ci', 'commit', '-q', '-m', 'deep'],
  ]) {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args[0]} 失败：${r.stderr}${r.stdout}`);
  }
  const dirCount = PACKAGES * 2;
  console.log(`# 仓库里 ${dirCount} 个目录（空目录，git status 看不见）`);

  console.log(`\n# 断言：配额 ${ASSERT_QUOTA} ≪ ${dirCount},ENOSPC 必然落在遍历途中`);
  const main = await probe(repo, ASSERT_QUOTA);
  console.log(
    `  档位 ${main.tier} · mode ${main.modeBefore} → ${main.mode} · 改动刷新=${main.refreshed}`,
  );
  if (main.stderr.trim()) console.log(`  stderr: ${main.stderr.trim().split('\n').join(' / ')}`);

  if (main.tier !== 'A') {
    console.log(`SKIP 这个 Node 判到 ${main.tier} 档，没有递归 watch 可耗尽`);
    asserted = false;
  } else {
    if (main.mode !== 'polling') {
      console.error(`FAIL 改动之后仍未降级为 polling，实际 mode=${main.mode}`);
      failures += 1;
    }
    if (!main.refreshed) {
      console.error('FAIL 降级之后工作区改动仍然刷不出来——"功能不受影响"不成立');
      failures += 1;
    }
  }

  console.log(`\n# 断言：改一个已有的深层文件（不引出注册尝试），靠安全轮询兜住`);
  const deep = await probe(repo, ASSERT_QUOTA, {
    refreshMs: SAFETY_WAIT_MS,
    change: () => writeFileSync(join(repo, deepFile), `${Date.now()}\n`),
  });
  console.log(
    `  档位 ${deep.tier} · mode ${deep.modeBefore} → ${deep.mode} · 改动刷新=${deep.refreshed} · 耗时 ${deep.elapsedMs}ms`,
  );
  if (deep.tier === 'A' && !deep.refreshed) {
    console.error('FAIL 改已有深层文件刷不出来——低频安全轮询没接上');
    failures += 1;
  }

  console.log('\n# 探索：已知缺口——配额小到连根那一次注册都做不成');
  console.log('  配额 | 档位 | mode（改动前→后） | 改动刷新 | 改动形态');
  for (const quota of EXPLORE_QUOTAS) {
    let row;
    try {
      const r = await probe(repo, quota, { refreshMs: 2_000 });
      row = `${r.tier}    | ${`${r.modeBefore} → ${r.mode}`.padEnd(19)} | ${String(r.refreshed).padEnd(8)} | 新建文件`;
      if (r.stderr.trim()) row += `\n       stderr: ${r.stderr.trim().split('\n').join(' / ')}`;
    } catch (cause) {
      row = `—    | （抛了）             |          | ${cause.message.split('\n')[0]}`;
    }
    console.log(`  ${String(quota).padStart(4)} | ${row}`);
  }
} catch (cause) {
  console.error(`FAIL ${cause.stack ?? cause}`);
  failures += 1;
} finally {
  sysctl(original);
  console.log(`\n# 配额已还原为 ${original}`);
  removeDir(workdir);
}

if (failures > 0) process.exitCode = 1;
else if (asserted) console.log('PASS 配额耗尽时降级为轮询，功能不受影响');
else console.log('SKIP 本轮没有断言任何东西——不算通过');
