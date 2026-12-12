// **主门禁**：跑一遍完整流程，断言产品只执行了只读白名单里的 git 子命令。
//
// 记录手段是 git 自带的 `GIT_TRACE=<绝对路径>`：它把每一次 git 调用连同完整参数追加进日志文
// 件，三端同一套写法。原方案「PATH 上放一个 fake git wrapper」在 Windows 上落不了地——Node ≥
// 20.12 起不带 `shell` 就拒绝 spawn `.cmd` / `.bat`，而把 node.exe 复制成 git.exe 时 node 自己
// 会先把 argv 吃掉一截，记到的「完整子命令」是错的。
//
// GIT_TRACE 比 PATH 劫持还多覆盖一层：git **内部**再起的子进程（自动 gc 之类）同样会被记下来，
// 而那正是「写进 .git/ 但不改变 status 输出」的典型——排除「前后 git status 比对」时说的就是
// 它。「零写操作」是产品核心承诺，本文件是它在开发期唯一的自动化护栏。

import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { makeFixtures } from '../fixtures/make.mjs';
import { cleanupOnExit, once, parseTrace, REPO_ROOT, runFullFlow } from './helpers.js';

/**
 * 只读白名单。加一条就要问一次「它真的不写仓库吗」——这张表的价值全在它短。
 * `version` 是 `git --version` 在 trace 里的形态。`cat-file` 是图片旧侧读对象库那一条（`blob` /
 * `-s` 两种参数，见下面那条参数断言——白名单只看子命令，`--filters` 那类会跑 smudge 的参数它看不见）。
 * `log` 是提交历史那一条，`for-each-ref` 是分支列表那一条，argv 都整条钉死（见下面两条参数断言）。
 * `grep` 是全仓搜索那一条，除两个可选开关与查询本身外同样钉死——`-O` 会起 pager、`-f` 会读文件。
 */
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

/** 本文件用得到的 fixture。生成全部 16 个要 1.5s 上下，其中一半这里根本不打开。 */
const NEEDED = [
  'unicodePaths',
  'renames',
  'deletions',
  'empty',
  'diffEdges',
  'rebaseInProgress',
  // 目录树那两条 `ls-files` 唯一能被证伪的形态——被忽略的整目录与被忽略的单文件
  'ignoredTree',
  // `cat-file` 唯一的来处：图片旧侧。没有它白名单里那一条就是一条没人走过的路
  'images',
  // `log` 唯一的来处：提交历史。两页、每条提交的文件清单、每个文件的提交 diff 与图片两侧；
  // 它也带着分支、标签与远程 ref，`for-each-ref` 在那里才列得出东西
  'history',
  // `log` 的范围形态（incoming）唯一的来处：有上游且落后一条
  'upstreamTracking',
];

let workdir;
let tracePath;
cleanupOnExit(() => workdir);

/**
 * 跑完整流程并把 trace 日志读回来。**不用 `before()`**——理由见 helpers.js 的
 * `once()`：下限档 Node 22.0.0 的 runner 不等它。
 */
const trace = once(async () => {
  workdir = mkdtempSync(join(tmpdir(), 'difftab-readonly-'));
  // fixture 生成本身是「开发流程的 git」，大量写操作——必须在 GIT_TRACE 之外完成，
  // 否则它们会混进日志，门禁要么假红、要么被迫放宽白名单（那才是真正危险的）
  const repos = makeFixtures(join(workdir, 'repos'), NEEDED);
  tracePath = join(workdir, 'git-trace.log');

  // 七个仓库覆盖的是**七段不同的代码**，不是七份同样的流程：已跟踪 / 未跟踪 diff、重命名的双路径
  // 调用、已暂存删除那条 `--numstat` 兜底、空仓库的空树基准，二进制 / 超大那两条**不取补丁就返
  // 回**的路径，以及「仓库停在半路」——一个正在 rebase 的仓库最容易诱使实现去问一句
  // `git rebase --show-current-patch` 之类，而那不在白名单里。每个仓库单独起一次进程
  for (const name of NEEDED) {
    // GIT_TRACE 只接受**绝对路径**；给相对路径 git 会警告并退回 stderr
    await runFullFlow(repos[name], { env: { GIT_TRACE: tracePath } });
  }

  return parseTrace(readFileSync(tracePath, 'utf8'));
});

test('劫持真的生效——日志里确实记到了东西', async () => {
  // 这条不是凑数的。GIT_TRACE 没生效(路径不是绝对的、env 没传下去、产品换了个不经封装层的方式
  // 调 git)时，下面那条白名单断言会对着一个**空数组**通过——而假绿的只读门禁比没有门禁更糟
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
    // `git diff` 有几个会写文件的模式，一个都不该出现
    for (const forbidden of ['--output', '--ext-diff', '--no-index']) {
      assert.ok(
        !diff.argv.includes(forbidden),
        `git diff 用了 ${forbidden}:${diff.argv.join(' ')}`,
      );
    }
    // 外部程序那两条门**必须显式关上**：textconv 驱动配了 `cachetextconv` 时补丁形态会写
    // `refs/notes/textconv/*`，`diff.external` 同理是一个外部程序——白名单只看子命令，看不见这件事
    assert.deepEqual(
      diff.argv.slice(1, 3),
      ['--no-ext-diff', '--no-textconv'],
      `git diff 没有紧跟着 --no-ext-diff --no-textconv：${diff.argv.join(' ')}`,
    );
  }
});

/**
 * 取补丁那几条（不带 `--numstat` / `--name-status` 的 `diff`）：**请求参数只决定挑哪个字面量，
 * 自己不进 argv**。`--unified` 恰好一个、值只能是 3 或整份上下文那个常量；`--inter-hunk-context=0`
 * 必须在（用户配的 `diff.interHunkContext` 会把相隔几行的两段并成一个，前端的折叠随之错位）；`-w`
 * 只以它自己出现、且 numstat 那几条一律不带。正面断言两种 `--unified` 与 `-w` 都真的出现过——
 * `runFullFlow` 漏打带开关的请求时，这几条会对着从没出现过的形态通过。
 */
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
  // 正面断言：`images` 仓库里有已跟踪的图，旧侧必然走到这里；一条都没有就是这条路没被覆盖
  assert.ok(catFiles.length > 0, '完整流程里没有任何 cat-file 调用——图片旧侧那条路没跑到');
  for (const cmd of catFiles) {
    // `--filters` / `--textconv` 会跑 clean / smudge / textconv 驱动，LFS 的 smudge 往 `.git/lfs` 写；
    // `--batch*` 是长驻读；其余任何选项都不该出现。argv 形态固定为 [cat-file, blob|-s, <rev>:<path>]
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
  // 正面断言：`history` 仓库翻两页、展开每条提交，必然走到这里
  assert.ok(logs.length > 0, '完整流程里没有任何 log 调用——提交历史那条路没跑到');
  // GIT_TRACE 给含 `%` 的参数加单引号，比对前剥掉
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
    // 列表多一段 `--skip=<n>`，单条提交没有；之后恰好是一个完整对象名 + `--`
    const rest = argv.slice(6);
    if (rest.length === 3) assert.match(rest.shift(), /^--skip=\d+$/, `log 的第七段：${shown}`);
    assert.equal(rest.length, 2, `log 的参数段数不对：${shown}`);
    // 起点只有三种：第一页的字面量 `HEAD`，请求带来、已过完整对象名校验的锚点 / 提交，或 incoming
    // 那两个完整对象名拼成的范围
    const ends = rest[0].split('..');
    assert.ok(
      rest[0] === 'HEAD' ||
        OID.test(rest[0]) ||
        (ends.length === 2 && ends.every((e) => OID.test(e))),
      `log 的起点不是 HEAD、完整对象名或两个完整对象名的范围：${shown}`,
    );
    assert.equal(rest[1], '--', `log 没以 -- 收尾：${shown}`);
  }
  // 正面断言：三种形态都真的出现过，否则上面那条对着没出现过的形态通过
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
  // 正面断言：每个仓库都取一次 `/api/refs`，一条都没有就是分支列表那条路没跑到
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
  // 正面断言：每个仓库都搜四次，一条都没有就是搜索那条路没跑到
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
  // 以 `-` 开头的查询必须落在 `-e` 之后——漏了 `-e` 时 `-n` 会被当成选项吃掉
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
  // 「唯一非 git 子进程豁免」那一半：fake wrapper 也好 GIT_TRACE 也好都劫持不到非 git 的子进程，
  // 只能静态断言。这条与 biome 的 noRestrictedImports 互补而非重复——lint 只看 import 说明符，换
  // 个拿到 child_process 的方式就绕过去了，这里扫的是源码字面量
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
      // 这里**不再**挖空模板字符串：挖空会先把每个 src 文件的每段模板字符串清空再扫，于是写在模板
      // 字符串里的真调用对这道门禁彻底隐形。宁可把代码形状的常量挪出 src/，不要把门禁改钝
      const source = readFileSync(full, 'utf8');
      const uses =
        /from\s*['"]node:child_process['"]/.test(source) ||
        /require\(\s*['"](node:)?child_process['"]\s*\)/.test(source) ||
        /import\(\s*['"](node:)?child_process['"]\s*\)/.test(source);
      if (uses) using.push(relative);
    }
  };
  walk(join(REPO_ROOT, 'src'));

  // 断言的是**相等**而不是「没有多余的」：只查多的那一半时，两个文件双双改名会让白名单静默变空
  assert.deepEqual(
    using.sort(),
    allowed,
    'src/ 下 child_process 的出现位置变了——架构边界不变式 1/2 要求先改文档再改代码',
  );
});
