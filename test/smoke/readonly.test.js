import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { makeFixtures } from '../fixtures/make.mjs';
import { cleanupOnExit, once, parseTrace, REPO_ROOT, runFullFlow } from './helpers.js';

const READ_ONLY = new Set([
  'version',
  'rev-parse',
  'status',
  'diff',
  'ls-files',
  'check-ignore',
  'cat-file',
  'log',
  'for-each-ref',
  'grep',
]);

const NEEDED = [
  'unicodePaths',
  'renames',
  'deletions',
  'empty',
  'diffEdges',
  'rebaseInProgress',
  'ignoredTree',
  'images',
  'history',
  'upstreamTracking',
];

let workdir;
let tracePath;
cleanupOnExit(() => workdir);

const trace = once(async () => {
  workdir = mkdtempSync(join(tmpdir(), 'difftab-readonly-'));
  const repos = makeFixtures(join(workdir, 'repos'), NEEDED);
  tracePath = join(workdir, 'git-trace.log');

  for (const name of NEEDED) {
    await runFullFlow(repos[name], { env: { GIT_TRACE: tracePath } });
  }

  const commands = parseTrace(readFileSync(tracePath, 'utf8'));
  const roots = [repos.unicodePaths, repos.renames];
  for (const [i, root] of roots.entries()) {
    const path = join(workdir, `set-${i}.log`);
    const result = await runFullFlow(root, { env: { GIT_TRACE: path }, roots, workspace: `w${i}` });
    assert.equal(result.state.status, 200);
    const log = parseTrace(readFileSync(path, 'utf8'));
    assert.ok(log.some((c) => c.subcommand === 'status'));
    commands.push(...log);
  }
  return commands;
});

test('劫持真的生效——日志里确实记到了东西', async () => {
  const commands = await trace();
  assert.ok(commands.length >= 8, `只记到 ${commands.length} 条 git 调用，劫持多半没生效`);

  const seen = new Set(commands.map((c) => c.subcommand));
  for (const expected of [
    'status',
    'diff',
    'rev-parse',
    'ls-files',
    'check-ignore',
    'cat-file',
    'log',
    'grep',
  ]) {
    assert.ok(seen.has(expected), `完整流程里没看到 git ${expected}——流程没跑到位`);
  }
});

test('只出现只读白名单里的子命令', async () => {
  const commands = await trace();
  const violations = commands.filter((c) => !READ_ONLY.has(c.subcommand));
  assert.deepEqual(
    violations.map((c) => c.argv.join(' ')),
    [],
    '产品执行了白名单之外的 git 子命令——4.1 的零写操作承诺被破坏',
  );
});

test('目录树保留忽略项的折叠，磁盘补项经固定的 check-ignore 命令判定', async () => {
  const commands = await trace();
  const ignoredLists = commands.filter(
    ({ subcommand, argv }) => subcommand === 'ls-files' && argv.includes('--ignored'),
  );
  assert.ok(ignoredLists.length > 0);
  for (const { argv } of ignoredLists) {
    assert.ok(
      argv.includes('--directory') && argv.includes('--no-empty-directory'),
      argv.join(' '),
    );
  }

  const checks = commands.filter(({ subcommand }) => subcommand === 'check-ignore');
  assert.ok(checks.length > 0);
  for (const { argv } of checks) {
    assert.deepEqual(argv, ['check-ignore', '--no-index', '-z', '--stdin']);
  }
});

test('diff 调用一律带上 -c core.quotePath=false 之外的只读形态，且不含 -M 之外的写标志', async () => {
  const commands = await trace();
  const diffs = commands.filter((c) => c.subcommand === 'diff');
  assert.ok(diffs.length > 0);
  for (const diff of diffs) {
    for (const forbidden of ['--output', '--ext-diff', '--no-index']) {
      assert.ok(
        !diff.argv.includes(forbidden),
        `git diff 用了 ${forbidden}:${diff.argv.join(' ')}`,
      );
    }
    assert.deepEqual(
      diff.argv.slice(1, 3),
      ['--no-ext-diff', '--no-textconv'],
      `git diff 没有紧跟着 --no-ext-diff --no-textconv：${diff.argv.join(' ')}`,
    );
  }
});

test('取补丁的 diff：--unified 只有 3 / 50000 两种字面量，-w 只给补丁那一次', async () => {
  const commands = await trace();
  const diffs = commands.filter((c) => c.subcommand === 'diff');
  const isList = (c) => c.argv.some((token) => token === '--numstat' || token === '--name-status');
  const patches = diffs.filter((c) => !isList(c));
  const seen = new Set();
  for (const diff of patches) {
    const shown = diff.argv.join(' ');
    const unified = diff.argv.filter((token) => token.startsWith('--unified') || /^-U/.test(token));
    assert.equal(unified.length, 1, `取补丁的 diff 没有恰好一个 --unified：${shown}`);
    assert.ok(
      unified[0] === '--unified=3' || unified[0] === '--unified=50000',
      `--unified 的值不是那两个字面量：${shown}`,
    );
    seen.add(unified[0]);
    assert.ok(diff.argv.includes('--inter-hunk-context=0'), `缺 --inter-hunk-context=0：${shown}`);
    for (const token of diff.argv) {
      if (/^-w./.test(token) || token.startsWith('--ignore')) {
        assert.fail(`忽略空白不是以 -w 自己出现：${shown}`);
      }
    }
    if (diff.argv.includes('-w')) seen.add('-w');
  }
  for (const list of diffs.filter(isList)) {
    assert.ok(!list.argv.includes('-w'), `numstat / name-status 带了 -w：${list.argv.join(' ')}`);
  }
  assert.deepEqual([...seen].sort(), ['--unified=3', '--unified=50000', '-w']);
});

test('cat-file 之后只能是 blob 或 -s——白名单看不见参数，smudge 那条路只有这里拦得住', async () => {
  const commands = await trace();
  const catFiles = commands.filter((c) => c.subcommand === 'cat-file');
  assert.ok(catFiles.length > 0, '完整流程里没有任何 cat-file 调用——图片旧侧那条路没跑到');
  for (const cmd of catFiles) {
    assert.equal(cmd.argv.length, 3, `cat-file 的参数不是三段：${cmd.argv.join(' ')}`);
    assert.ok(
      cmd.argv[1] === 'blob' || cmd.argv[1] === '-s',
      `cat-file 用了 blob / -s 之外的形态：${cmd.argv.join(' ')}`,
    );
    assert.ok(
      cmd.argv[2].includes(':'),
      `cat-file 的对象名不是 <rev>:<path>：${cmd.argv.join(' ')}`,
    );
  }
});

test('log 的参数逐段等于三种字面量形态——gpg 与外部 diff 驱动都藏在它的参数面里', async () => {
  const commands = await trace();
  const logs = commands.filter((c) => c.subcommand === 'log');
  assert.ok(logs.length > 0, '完整流程里没有任何 log 调用——提交历史那条路没跑到');
  const unquote = (token) => token.replace(/^'(.*)'$/, '$1');
  const OID = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
  for (const cmd of logs) {
    const argv = cmd.argv.map(unquote);
    const shown = argv.join(' ');
    assert.deepEqual(
      argv.slice(0, 6),
      [
        'log',
        '--no-show-signature',
        '--no-color',
        '-z',
        '--format=%H%x00%P%x00%an%x00%at%x00%s%x00%b',
        argv[5],
      ],
      `log 的前缀不是那串字面量：${shown}`,
    );
    assert.match(argv[5], /^--max-count=\d+$/, `log 缺 --max-count：${shown}`);
    const rest = argv.slice(6);
    if (rest.length === 3) assert.match(rest.shift(), /^--skip=\d+$/, `log 的第七段：${shown}`);
    assert.equal(rest.length, 2, `log 的参数段数不对：${shown}`);
    const ends = rest[0].split('..');
    assert.ok(
      rest[0] === 'HEAD' ||
        OID.test(rest[0]) ||
        (ends.length === 2 && ends.every((e) => OID.test(e))),
      `log 的起点不是 HEAD、完整对象名或两个完整对象名的范围：${shown}`,
    );
    assert.equal(rest[1], '--', `log 没以 -- 收尾：${shown}`);
  }
  const starts = logs.map((cmd) => unquote(cmd.argv.at(-2)));
  assert.ok(starts.includes('HEAD'), '没有从 HEAD 起的 log——列表第一页没跑到');
  assert.ok(
    starts.some((rev) => rev.includes('..')),
    '没有范围形态的 log——incoming 那条路没跑到',
  );
});

test('for-each-ref 的参数逐段等于那条字面量——%(signature) 一族会起 gpg', async () => {
  const commands = await trace();
  const refs = commands.filter((c) => c.subcommand === 'for-each-ref');
  assert.ok(refs.length > 0, '完整流程里没有任何 for-each-ref 调用——分支列表那条路没跑到');
  const unquote = (token) => token.replace(/^'(.*)'$/, '$1');
  for (const cmd of refs) {
    assert.deepEqual(
      cmd.argv.map(unquote),
      [
        'for-each-ref',
        '--format=%(refname)%00%(symref)%00%(objectname)%00%(authorname)%00%(committerdate:unix)%00' +
          '%(subject)%00%(*objectname)%00%(*objecttype)%00%(*authorname)%00%(*committerdate:unix)%00' +
          '%(*subject)%00',
        'refs/heads',
        'refs/remotes',
        'refs/tags',
      ],
      `for-each-ref 的参数不是那条字面量：${cmd.argv.join(' ')}`,
    );
  }
});

test('grep 的参数除 -i / -w 与查询外逐段等于字面量——-O 起 pager、-f 读文件、--no-index 搜仓库外', async () => {
  const commands = await trace();
  const greps = commands.filter((c) => c.subcommand === 'grep');
  assert.ok(greps.length > 0, '完整流程里没有任何 grep 调用——全仓搜索那条路没跑到');
  const unquote = (token) => token.replace(/^'(.*)'$/, '$1');
  const head = ['grep', '--no-color', '--no-textconv', '-I', '-z', '-n', '-F', '--untracked'];
  for (const cmd of greps) {
    const argv = cmd.argv.map(unquote);
    const flags = argv.slice(head.length, -3).join(' ');
    const ok =
      head.every((token, i) => argv[i] === token) &&
      ['', '-i', '-w', '-i -w'].includes(flags) &&
      argv.at(-3) === '-e' &&
      argv.at(-1) === '--';
    assert.ok(ok, `grep 的参数不是那条字面量：${cmd.argv.join(' ')}`);
  }
  assert.ok(
    greps.some((c) => c.argv.map(unquote).at(-2) === '-n'),
    '没看到以 - 开头的那次查询落在 -e 之后',
  );
});

test('status 的参数逐字固定——降级轮询将来要复用同一条', async () => {
  const commands = await trace();
  for (const cmd of commands.filter((c) => c.subcommand === 'status')) {
    assert.deepEqual(cmd.argv, ['status', '--porcelain=v2', '--branch', '-uall', '-z']);
  }
});

test('产品代码里只有两处 child_process:git 封装层与拉起浏览器', () => {
  const allowed = [
    join('src', 'server', 'cli', 'browser.ts'),
    join('src', 'server', 'git', 'run.ts'),
  ];

  const using = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx|js|mjs)$/.test(entry.name)) continue;
      const relative = full.slice(resolve(REPO_ROOT).length + 1);
      const source = readFileSync(full, 'utf8');
      const uses =
        /from\s*['"]node:child_process['"]/.test(source) ||
        /require\(\s*['"](node:)?child_process['"]\s*\)/.test(source) ||
        /import\(\s*['"](node:)?child_process['"]\s*\)/.test(source);
      if (uses) using.push(relative);
    }
  };
  walk(join(REPO_ROOT, 'src'));

  assert.deepEqual(
    using.sort(),
    allowed,
    'src/ 下 child_process 的出现位置变了——架构边界不变式 1/2 要求先改文档再改代码',
  );
});
