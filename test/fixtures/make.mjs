#!/usr/bin/env node
// 测试仓库生成脚本。
//
// 零依赖纯 JS，可由 `node test/fixtures/make.mjs [目标目录]` 直接执行：它要在没有 pnpm、没有
// node_modules 的 CI matrix 机器上跑。对测试仓库执行的 git init / add / commit 属「开发流程的
// git」，不受零写操作约束。
//
// 选取标准是**决定解析器结构，不是边界修补**：这些样本分别决定 `-z` 与 `core.quotePath=false`
// 是否真的生效、解析循环是有状态还是无状态平铺、`# branch.ab` 缺失的降级路径、diff 基准的接口
// 形状、「已跟踪走 git diff / 未跟踪读磁盘」那次分流，以及 diff 边界与 git 异常状态两批。

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

/**
 * 生成期的 git 环境。身份走环境变量而不是 `git config`，不必在每个仓库里重复写一遍；
 * `GIT_CONFIG_NOSYSTEM` + 不存在的 `GIT_CONFIG_GLOBAL` 让生成结果不受这台机器的全局配置影响——
 * 某人开了 `diff.renames=false`，fixture 就会在他机器上长得不一样，而断言是逐字的。
 */
function fixtureEnv(destDir) {
  return {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(destDir, 'no-such-gitconfig'),
    GIT_AUTHOR_NAME: 'difftab Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'difftab Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00+0000',
    GIT_COMMITTER_DATE: '2026-01-01T00:00:00+0000',
  };
}

/** 含双引号的文件名在 Windows 上**非法**，照写会让整个生成流程在 Windows 档炸掉。 */
const WINDOWS = process.platform === 'win32';

/**
 * 未跟踪符号链接的目标内容。链接**故意指向仓库外**，而 diff 里绝不该出现这一行——
 * 出现即意味着读磁盘那条路又跟随了链接（见 deletions 仓库的注释）。
 */
export const OUTSIDE_SECRET = 'SHOULD-NEVER-APPEAR-IN-ANY-DIFF';

/**
 * 路径转义那条验收项的样本：非 ASCII、空格、引号各来一个。最后那个**通配符文件名**不是凑数：
 * `git diff -- <路径>` 的路径默认按 wildmatch 解释，于是它会匹配到 `docs/starlight.md` 上——
 * 页面在 A 的标题下显示 B 的补丁。`*` 与双引号一样在 Windows 上非法，只在 POSIX 上放。
 */
export const TRICKY_PATHS = [
  'docs/需求 文档.md',
  'docs/ドキュメント.md',
  'docs/🚀 rocket.md',
  "docs/it's fine.md",
  ...(WINDOWS ? [] : ['docs/she "said".md', 'docs/star*.md']),
];

/** 全部仓库名。既是 `only` 的校验表，也是「没生成的仓库」那几个报错 getter 的清单。 */
export const ALL_REPOS = [
  'unicodePaths',
  'renames',
  'staged',
  'deletions',
  'noUpstream',
  'upstreamTracking',
  'empty',
  'manyFiles',
  'diffEdges',
  'detachedHead',
  'mergeConflict',
  'rebaseInProgress',
  'linkedWorktree',
  'submodule',
  'submoduleParent',
  'bare',
  'sha256Empty',
  'ignoredTree',
  'images',
  'history',
  'driverTraps',
];

/**
 * 二进制内容。**判据是 NUL 字节**：已跟踪那一侧由 git 自己认（numstat 输出 `-\t-`），未跟踪那一
 * 侧由我们自己探。前面那八个字节是 PNG 魔数，只为让 fixture 一眼看得出想扮演什么。
 */
function binaryBytes(seed) {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0x00, 0x01, 0x02, 0x00]),
    Buffer.from(seed, 'utf8'),
    Buffer.from([0x00]),
  ]);
}

/** PNG 的 CRC-32（IEEE），逐位实现——零依赖，且 fixture 只算几十个字节。 */
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    let c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/**
 * 一张**真能解码**的 1×1 PNG（8-bit RGB，约 70 字节）。图片那条路要的是浏览器画得出来的东西，
 * 上面那个魔数 + NUL 的 `binaryBytes` 只够骗过 NUL 探测，`<img>` 对它只会 `onError`。像素色
 * 不同 → 字节不同 → git 才认为改过。IHDR 里的宽高高位字节天然是 NUL，两条二进制判定都命中。
 */
export function tinyPng([r, g, b]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour
  // 一行 = 过滤字节 + 一个像素
  const scanline = Buffer.from([0, r, g, b]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(scanline)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export const PNG_RED = [255, 0, 0];
export const PNG_GREEN = [0, 255, 0];
export const PNG_BLUE = [0, 0, 255];

/** 两份只差填充色的 SVG：文本 diff 只改一行，预览两侧画得出来。 */
export const SVG_RED =
  '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4">\n<rect width="4" height="4" fill="red"/>\n</svg>\n';
export const SVG_BLUE = SVG_RED.replace('red', 'blue');

/**
 * 两个阈值各自的超标量。**唯一事实来源是 `src/server/git/diff.ts`，这里只是「远超」**——断言压
 * 在 `kind` / `reason` 上，不压在数字上；阈值调大到超过这两个值时集成用例会**变红**而不是变绿。
 */
const OVER_SIZE_BYTES = 6 * 1024 * 1024;
const OVER_LINE_COUNT = 60_000;

/**
 * 生成测试仓库。`only` 给出需要哪几个（省略即全部）。加它是因为整套 16 个仓库要跑一百多次 git、
 * 约 1.5s，其中 `manyFiles` 一个就占五分之一，而**没有任何一个冒烟文件打开它**——冒烟文件各在
 * 自己的进程里建一次，这笔开销在 CI 的 9 档矩阵上要逐档重付。
 */
export function makeFixtures(destDir, only) {
  const dest = resolve(destDir);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const env = fixtureEnv(dest);

  for (const name of only ?? []) {
    if (!ALL_REPOS.includes(name)) throw new Error(`未知的 fixture 仓库：${name}`);
  }
  const wanted = (name) => only === undefined || only.includes(name);

  const git = (cwd, ...args) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  const write = (cwd, relPath, content) => {
    const file = join(cwd, relPath);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };

  /**
   * `count` 行文本，**带尾部换行**。少了它 git 会在补丁末尾多一条 `\ No newline at end of file`，
   * 而 renames 仓库的两半各要落在重命名检测阈值的一侧——多出来的这一行会把相似度顶掉一档。
   */
  const lines = (count, render) =>
    `${Array.from({ length: count }, (_, i) => render(i)).join('\n')}\n`;

  // `extra` 给 `--bare` / `--object-format=sha256` 这类只有个别仓库要的 init 参数
  const init = (name, ...extra) => {
    const cwd = join(dest, name);
    mkdirSync(cwd, { recursive: true });
    git(cwd, 'init', '--quiet', '--initial-branch=main', ...extra);
    // 换行归一化关掉：开着的话 Windows 上 checkout 把 LF 换成 CRLF，断言全部错位
    git(cwd, 'config', 'core.autocrlf', 'false');
    return cwd;
  };

  const commit = (cwd, message) => {
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '--quiet', '--allow-empty', '-m', message);
  };

  /**
   * 制造冲突的那几条命令(`merge` / `rebase` / `cherry-pick`)**必然以 1 退出**——冲突就是要的结
   * 果。但「咽掉退出码」到此为止：每个用它的地方紧接着都要 `expectPath` 一条痕迹，少了那一步，
   * git 换个行为时仓库会安静地停在**没有冲突**的状态上。
   */
  const gitMayFail = (cwd, ...args) => {
    try {
      git(cwd, ...args);
    } catch {
      // 见上
    }
  };

  /** 上一条的正面断言：那个状态文件真的留下了。 */
  const expectPath = (cwd, segments, why) => {
    if (existsSync(join(cwd, ...segments))) return;
    throw new Error(`fixture ${cwd} 缺少 ${segments.join('/')}——${why}`);
  };

  /**
   * 一条会冲突的分叉，merge 与 rebase 两个「进行中」的 fixture 都从这里长出来——两处各写一遍的
   * 话，改动其中一处会让两者停在不同的冲突形态上。
   */
  const diverge = (cwd) => {
    write(cwd, 'conflict.txt', 'base\n');
    write(cwd, 'kept.txt', 'no conflict here\n');
    commit(cwd, 'base');
    git(cwd, 'checkout', '--quiet', '-b', 'side');
    write(cwd, 'conflict.txt', 'side\n');
    commit(cwd, 'side changes the line');
    git(cwd, 'checkout', '--quiet', 'main');
    write(cwd, 'conflict.txt', 'main\n');
    commit(cwd, 'main changes the same line');
  };

  const repos = {};

  // 1. 路径含非 ASCII / 空格 / 引号——验 `-z` 与 `core.quotePath=false` 是否真的都生效
  if (wanted('unicodePaths')) {
    const cwd = init('unicode-paths');
    for (const path of TRICKY_PATHS) write(cwd, path, 'one\ntwo\nthree\n');
    // `docs/star*.md` 的**陪衬**：通配符要匹配到别人身上得先有个别人，而且它必须**同样已跟踪且已
    // 改动**。内容里那句话是判据：它出现在 `star*.md` 的补丁里，就说明路径被当成了模式
    if (!WINDOWS) write(cwd, 'docs/starlight.md', 'plain\n');
    commit(cwd, 'add files with tricky paths');
    for (const path of TRICKY_PATHS) write(cwd, path, 'one\ntwo modified\nthree\n');
    if (!WINDOWS) write(cwd, 'docs/starlight.md', 'MATCHED-BY-WILDCARD-NOT-BY-NAME\n');
    write(cwd, 'docs/未跟踪 文件.md', 'brand new\n');
    // 整个目录都未跟踪——这是 `-uall` 唯一能被证伪的形态：少了它 git 把它折叠成一行
    // `? 未跟踪目录/`。上面那个未跟踪文件在已跟踪的 `docs/` 里，折不折叠都长一样，证不了这条
    write(cwd, '未跟踪目录/a.md', 'nested one\n');
    write(cwd, '未跟踪目录/sub/b.md', 'nested two\n');
    repos.unicodePaths = cwd;
  }

  // 2. 重命名——验解析循环是有状态的：`2 ` 记录占**两个** NUL 段。同时给一个落在相似度阈值之下
  //    的例子，git 把它报成 D + A 而不是 R，前端的「重命名」标注不该在那里出现
  if (wanted('renames')) {
    const cwd = init('renames');
    write(
      cwd,
      'src/kept.txt',
      lines(20, (i) => `line ${i}`),
    );
    write(
      cwd,
      'src/rewritten.txt',
      lines(20, (i) => `old ${i}`),
    );
    write(
      cwd,
      'src/unpaired-a.txt',
      lines(20, (i) => `keep ${i}`),
    );
    commit(cwd, 'add files to rename');

    // 高相似度：git mv + 一行小改 → R9x
    git(cwd, 'mv', 'src/kept.txt', 'src/kept-renamed.txt');
    write(
      cwd,
      'src/kept-renamed.txt',
      lines(20, (i) => (i === 3 ? 'line three, edited' : `line ${i}`)),
    );
    // 低相似度：改名 + 内容全部重写，**且一并 add**。必须 add 才落在阈值之下——status 的重命名检
    // 测比的是 HEAD → index，重写留在工作区时 index 里躺着的仍是一次 100% 纯改名
    git(cwd, 'mv', 'src/rewritten.txt', 'src/rewritten-renamed.txt');
    write(
      cwd,
      'src/rewritten-renamed.txt',
      lines(20, (i) => `completely different content ${i}`),
    );
    git(cwd, 'add', '-A', 'src/rewritten-renamed.txt');

    // **status 说是重命名、`git diff -M` 却配不上对**的那一档：`git mv` 之后把内容全部重写、**留
    // 在工作区不 add**，于是 status 照报 `R100`（条目带 oldPath），而 `diff -M` 把它拆成「删旧」+
    // 「增新」两条 numstat 记录。行数刻意超过 50,000：按下标取记录的写法会拿到旧文件那条几十行的
    // 删除，行数闸放行，一份 6 万行的补丁照旧发给浏览器
    git(cwd, 'mv', 'src/unpaired-a.txt', 'src/unpaired-z.txt');
    write(
      cwd,
      'src/unpaired-z.txt',
      lines(OVER_LINE_COUNT, (i) => `nothing alike ${i}`),
    );
    repos.renames = cwd;
  }

  // 3. 已暂存改动——验双状态位，也正是 diff 基准取 `git diff HEAD` 而不是 `git diff` 的理由
  if (wanted('staged')) {
    const cwd = init('staged');
    write(cwd, 'a.txt', 'a1\n');
    write(cwd, 'b.txt', 'b1\n');
    write(cwd, 'c.txt', 'c1\n');
    write(cwd, 'e.txt', 'e1\n');
    commit(cwd, 'add four files');

    write(cwd, 'a.txt', 'a1 staged\n');
    git(cwd, 'add', 'a.txt'); // X=M Y=.
    write(cwd, 'b.txt', 'b1 unstaged\n'); // X=. Y=M
    write(cwd, 'c.txt', 'c1 staged\n');
    git(cwd, 'add', 'c.txt');
    write(cwd, 'c.txt', 'c1 staged then changed again\n'); // X=M Y=M
    write(cwd, 'd.txt', 'brand new, staged\n');
    git(cwd, 'add', 'd.txt'); // X=A Y=.
    // 暂存之后又把工作区改回 HEAD 那一版：X=M Y=M，而 `diff HEAD` 为空。`git diff` 只在 pathspec
    // 里有「stat 过期、内容与基准相同」的路径时才回写 index（无视 GIT_OPTIONAL_LOCKS），只有这个
    // 形态碰得到。两版长度不同，stat 一定对不上，不靠时间戳
    write(cwd, 'e.txt', 'e1 staged\n');
    git(cwd, 'add', 'e.txt');
    write(cwd, 'e.txt', 'e1\n');
    repos.staged = cwd;
  }

  // 3b. 删除 + 未跟踪符号链接——决定「已跟踪 / 未跟踪」那次分流的判据本身
  if (wanted('deletions')) {
    const cwd = init('deletions');
    write(cwd, 'staged-deleted.txt', 'gone from the index\n');
    write(cwd, 'worktree-deleted.txt', 'gone from the worktree\n');
    write(cwd, 'kept.txt', 'still here\n');
    commit(cwd, 'add files to delete');

    // 已暂存的删除：`git rm` 把路径从 **index** 里摘掉了，`git ls-files` 对它输出为空，而 status
    // 仍报 `1 D.`——只认 index 的分流判据会把它当成未跟踪去读磁盘，以「文件不存在」告终
    git(cwd, 'rm', '--quiet', 'staged-deleted.txt'); // X=D Y=.
    // 未暂存的删除：index 里还在，`ls-files` 看得到——上一条的对照面
    rmSync(join(cwd, 'worktree-deleted.txt')); // X=. Y=D

    // 未跟踪的符号链接：`git status -uall` 报 `? <链接>`，git 给的是 mode 120000、正文是**链接目
    // 标字符串本身**。目标故意落在仓库外：读磁盘那条路一旦用回 stat,OUTSIDE_SECRET 就会进补丁
    if (!WINDOWS) {
      // Windows 上建符号链接需要开发者模式或管理员权限，不能作为 fixture 的前提
      const outside = join(dest, 'outside-secret.txt');
      writeFileSync(outside, `${OUTSIDE_SECRET}\n`);
      symlinkSync(outside, join(cwd, 'link-to-outside'));
    }
    repos.deletions = cwd;
  }

  // 4. 无上游的新建分支——**不输出 `# branch.ab` 行**，此时必须展示「无上游」而不是 0/0
  if (wanted('noUpstream')) {
    const cwd = init('no-upstream');
    write(cwd, 'readme.txt', 'hello\n');
    commit(cwd, 'initial');
    git(cwd, 'checkout', '--quiet', '-b', 'feature/no-upstream');
    write(cwd, 'readme.txt', 'hello there\n');
    repos.noUpstream = cwd;
  }

  // 4b. 有上游、且 ahead/behind 都非零——上一项的对照面。没有它，「解析 `# branch.ab`」这条路径
  //     一次都走不到，而那时 upstream 恒为 null 的实现看起来一样绿
  if (wanted('upstreamTracking')) {
    const origin = init('upstream-origin');
    write(origin, 'shared.txt', 'v1\n');
    commit(origin, 'initial');

    const cwd = join(dest, 'upstream-tracking');
    git(dest, 'clone', '--quiet', origin, cwd);
    git(cwd, 'config', 'core.autocrlf', 'false');
    write(cwd, 'local.txt', 'local work\n');
    commit(cwd, 'local commit 1');
    write(cwd, 'local.txt', 'local work, more\n');
    commit(cwd, 'local commit 2'); // ahead 2

    write(origin, 'shared.txt', 'v2\n');
    commit(origin, 'upstream moved'); // behind 1
    git(cwd, 'fetch', '--quiet', 'origin');
    write(cwd, 'local.txt', 'uncommitted tweak\n');
    repos.upstreamTracking = cwd;
  }

  // 5. 空仓库——HEAD 不存在、`git diff HEAD` 直接 fatal，基准须降级为空树哈希。**放一个已 add
  //    的文件**：否则全是未跟踪，空树基准那条路径一次都走不到
  if (wanted('empty')) {
    const cwd = init('empty');
    write(cwd, 'staged-before-first-commit.txt', 'no commits yet\n');
    git(cwd, 'add', 'staged-before-first-commit.txt');
    write(cwd, 'untracked.txt', 'also here\n');
    repos.empty = cwd;
  }

  // 6. 300+ 文件变更——验懒加载（agent 单次改 300+ 文件是常态）
  if (wanted('manyFiles')) {
    const cwd = init('many-files');
    for (let i = 0; i < 320; i += 1) {
      write(cwd, `pkg/mod${String(i).padStart(3, '0')}.ts`, `export const value${i} = ${i};\n`);
    }
    commit(cwd, 'add 320 files');
    for (let i = 0; i < 320; i += 1) {
      write(cwd, `pkg/mod${String(i).padStart(3, '0')}.ts`, `export const value${i} = ${i + 1};\n`);
    }
    repos.manyFiles = cwd;
  }

  // 7. diff 边界：新增 / 二进制 / 超大 / 超多行——这一批决定的是**取 diff 之前那道判定**
  if (wanted('diffEdges')) {
    const cwd = init('diff-edges');
    // 三者都要有「改前」的一面，否则它们只是新增文件，已跟踪那条判定路径一次都走不到
    write(cwd, 'assets/icon.bin', binaryBytes('v1'));
    write(cwd, 'huge.txt', 'small for now\n');
    write(cwd, 'wide.txt', 'small for now\n');
    // **大文件 + 小改动**：6MB 出头但只改一行。按「文件多大」拒绝的写法会把它一并挡掉，而它的补
    // 丁只有几 KB——这是「卡补丁字节数而不是文件字节数」唯一能被证伪的形态
    const bulkyLine = 'x'.repeat(1023);
    write(
      cwd,
      'bulky.txt',
      lines(6 * 1024, (i) => (i === 3000 ? `${i}: before` : bulkyLine)),
    );
    commit(cwd, 'add a binary, two small files and one bulky file');

    write(
      cwd,
      'bulky.txt',
      lines(6 * 1024, (i) => (i === 3000 ? `${i}: after` : bulkyLine)),
    );

    // 已跟踪的二进制变更——git 自己（含 .gitattributes）的判定，numstat 输出 `-\t-`
    write(cwd, 'assets/icon.bin', binaryBytes('v2 with different length'));

    // **两个阈值刻意各自只被一个文件触发，互为对照**：huge.txt 是「一行 6MB」，行数阈值挡不住
    // 它；wide.txt 是「60,000 行短文本」约 700KB，体积阈值挡不住它，而前端只拿到体积时会显示「文
    // 件过大(0 MB)」
    write(cwd, 'huge.txt', `${'x'.repeat(OVER_SIZE_BYTES)}\n`);
    write(
      cwd,
      'wide.txt',
      lines(OVER_LINE_COUNT, (i) => `line ${i}`),
    );

    // 未跟踪的对照面：同样两类，走的却是另一条判定路径（NUL 探测 + lstat 体积）
    write(cwd, 'untracked.bin', binaryBytes('never committed'));
    write(cwd, 'untracked-huge.txt', `${'y'.repeat(OVER_SIZE_BYTES)}\n`);

    // 已暂存的新增文件(X=A)：走的是 git diff，与未跟踪的新文件（手工构造）是两条代码路径
    write(cwd, 'added-staged.txt', 'brand new line one\nbrand new line two\n');
    git(cwd, 'add', 'added-staged.txt');
    repos.diffEdges = cwd;
  }

  // 8. git 异常状态。这一批要证的不是「解析对不对」也不是「拦不拦得住」，而是**这些仓库形态下工
  //    具还能不能正常工作**，以及分支状态那一栏说的是不是实话

  // 8a. detached HEAD——`# branch.head` 给的是字面量 `(detached)`，原样画出去等于凭空多一个分支
  if (wanted('detachedHead')) {
    const cwd = init('detached-head');
    write(cwd, 'a.txt', 'one\n');
    commit(cwd, 'first');
    write(cwd, 'a.txt', 'two\n');
    commit(cwd, 'second');
    git(cwd, 'checkout', '--quiet', '--detach', 'HEAD~1');
    // 留下改动：没有它这个仓库在列表那一侧是空的，而「分支状态之外一切照常」是本项的另一半
    write(cwd, 'a.txt', 'edited while detached\n');
    write(cwd, 'untracked-while-detached.txt', 'brand new\n');
    repos.detachedHead = cwd;
  }

  // 8b. merge 进行中（冲突停下）——`MERGE_HEAD` + 一条 `u UU` 记录。冲突条目是**三个分组谓词唯一
  //     无法从 XY 读出来的东西**：两位都不是 `.`，不单独成组就会同时落进两组
  if (wanted('mergeConflict')) {
    const cwd = init('merge-conflict');
    diverge(cwd);
    gitMayFail(cwd, 'merge', 'side');
    expectPath(cwd, ['.git', 'MERGE_HEAD'], 'git merge 没有停在冲突上，这个 fixture 就是空的');
    repos.mergeConflict = cwd;
  }

  // 8c. rebase 进行中（冲突停下）——`rebase-merge/`，**同时**还有 merge 留下的 `MERGE_MSG` /
  //     `AUTO_MERGE`，这正是判据表要「rebase 先判」的理由；此时 status 报的也是 `(detached)`
  if (wanted('rebaseInProgress')) {
    const cwd = init('rebase-in-progress');
    diverge(cwd);
    gitMayFail(cwd, 'rebase', 'side');
    expectPath(cwd, ['.git', 'rebase-merge'], 'git rebase 没有停在冲突上，这个 fixture 就是空的');
    repos.rebaseInProgress = cwd;
  }

  // 8d. linked worktree——`.git` 是**文件**不是目录，真正的 git 目录在
  //     `<主仓库>/.git/worktrees/<名>`；按 `<root>/.git` 拼路径的写法在这里永远读不到，且不报错
  if (wanted('linkedWorktree')) {
    const main = init('worktree-main');
    write(main, 'shared.txt', 'v1\n');
    commit(main, 'initial');
    const cwd = join(dest, 'worktree-linked');
    git(main, 'worktree', 'add', '--quiet', '-b', 'wt', cwd);
    write(cwd, 'shared.txt', 'changed in the linked worktree\n');
    write(cwd, 'only-here.txt', 'brand new\n');
    repos.linkedWorktree = cwd;
  }

  // 8e. submodule——同上的另一种形态：git 目录在 `<父仓库>/.git/modules/<路径>`。
  //     一次生成给出**两个**入口：`submodule` 是子模块自己的工作区（用户在里面敲命令的那
  //     个目录），`submoduleParent` 是父仓库——目录树那一侧要的是后者，gitlink 只在父仓库
  //     的 `ls-files` 里才有
  if (wanted('submodule') || wanted('submoduleParent')) {
    const child = init('submodule-child');
    write(child, 'child.txt', 'c1\n');
    commit(child, 'child initial');

    const parent = init('submodule-parent');
    write(parent, 'parent.txt', 'p1\n');
    commit(parent, 'parent initial');
    // 本地路径的 submodule 自 git 2.38(CVE-2022-39253)起默认被拒，生成期显式放开一次
    const url = '../submodule-child';
    git(
      parent,
      '-c',
      'protocol.file.allow=always',
      'submodule',
      'add',
      '--quiet',
      url,
      'vendor/child',
    );
    commit(parent, 'add the submodule');

    const cwd = join(parent, 'vendor', 'child');
    write(cwd, 'child.txt', 'changed inside the submodule\n');
    write(cwd, 'untracked-in-submodule.txt', 'brand new\n');
    repos.submodule = cwd;
    repos.submoduleParent = parent;
  }

  // 8f. bare 仓库——`rev-parse --show-toplevel` 直接以 128 退出，要的是一句话拒绝，不是崩溃
  if (wanted('bare')) {
    repos.bare = init('bare.git', '--bare');
  }

  // 8g. SHA-256 的空仓库——空树哈希那个常量的实测来源。同样放一个已 add 的文件
  if (wanted('sha256Empty')) {
    const cwd = init('sha256-empty', '--object-format=sha256');
    write(cwd, 'staged-before-first-commit.txt', 'no commits yet, and sha-256 at that\n');
    git(cwd, 'add', 'staged-before-first-commit.txt');
    repos.sha256Empty = cwd;
  }

  /**
   * 9. 带 `.gitignore` 的仓库——目录树那两条 `ls-files` 唯一能被证伪的形态。
   *
   * **被忽略的整目录**（`vendor/`）挡的是漏掉 `--directory`
   * ——漏了它那个目录会展开成逐个文件，而 git 照常 exit 0；**被忽略的单文件**（`.env`）挡的
   * 是漏掉 `--ignored`，漏了它那一档整个不出现；**目录里既有可见文件又有被忽略的文件**
   * （`src/` 底下 `app.ts` 与 `app.log`）挡的是去重时把可见的那条也标成灰的。空目录覆盖
   * `--no-empty-directory` 过滤掉的条目，以及目录折叠时从磁盘补齐的条目。
   */
  if (wanted('ignoredTree')) {
    const cwd = init('ignored-tree');
    write(cwd, '.gitignore', 'vendor/\n.env\n*.log\nig/\n*.o\n');
    write(cwd, 'src/app.ts', 'export const app = 1;\n');
    write(cwd, 'README.md', '# ignored-tree\n');
    commit(cwd, 'initial');

    write(cwd, '.env', 'SECRET=1\n');
    write(cwd, 'src/app.log', 'noise\n');
    write(cwd, 'vendor/a.js', 'module.exports = 1;\n');
    write(cwd, 'vendor/nested/b.js', 'module.exports = 2;\n');
    // **被忽略那一片里的第三层**：`--ignored` 那条在这里以 `internal error - directory entry
    // not superset of prefix` fatal。深度 ≤ 2 恒安全，所以只到 `vendor/nested` 的 fixture
    // 一条都证伪不了
    write(cwd, 'vendor/nested/deeper/c.js', 'module.exports = 3;\n');
    // 未跟踪但**不**被忽略：可见那一档在「已跟踪」之外还得覆盖到它
    write(cwd, 'src/new.ts', 'export const fresh = true;\n');
    // **整目录未跟踪且未被忽略**——`--others` 那条同样会把它折叠成 `fresh/`，
    // 于是折叠兜底在「不灰显」这一侧也得成立（继承的是 ignored: false）
    write(cwd, 'fresh/deep/u.ts', 'export const u = 1;\n');
    // **不灰显那一侧的第三层**：上面那条 fatal 只出在 `--ignored` 那条上，不带它的那条从
    // pathspec 处开始遍历、最高只折叠到 pathspec 自己，所以这一侧深多少层都答得出
    write(cwd, 'fresh/deep/deeper/v.ts', 'export const v = 1;\n');
    // 未忽略查询折叠 `untracked/` 后，从磁盘补出的 `ig/` 仍需按 Git 规则灰显。
    write(cwd, 'untracked/keep.ts', 'export const keep = 1;\n');
    write(cwd, 'untracked/ig/hidden.ts', 'export const hidden = 1;\n');
    // 文件通配规则可折叠整个有产物的目录，旁边的空目录仍按自身的规则判断。
    write(cwd, 'glob-build/objects/main.o', 'object\n');
    write(cwd, 'glob-build/objects/other.o', 'object\n');
    for (const dir of [
      'empty',
      'glob-build/empty',
      'src/empty-only/leaf',
      'src/ig',
      'untracked/mixed/ig',
      'untracked/mixed/visible',
    ]) {
      mkdirSync(join(cwd, dir), { recursive: true });
    }
    // 二进制与符号链接各一份：只读读文件那条路的两个分支，后者同样指向仓库外。**扩展名刻意不是
    // 图片**：图片是二进制里被放行的那一支，这里钉的是没被放行的那一档
    writeFileSync(join(cwd, 'logo.bin'), binaryBytes('logo'));
    if (!WINDOWS) {
      const outside = join(dest, 'outside-secret.txt');
      writeFileSync(outside, `${OUTSIDE_SECRET}\n`);
      symlinkSync(outside, join(cwd, 'link-to-outside'));
      /**
       * **指向仓库外一个目录**的符号链接。它挡的是与上面那条不同的一件事：`lstat` 只保护
       * 路径的**最后一段**，中间段照跟不误——`linkdir/secret.txt` 在字面上老实待在仓库内，
       * 而 `readFile` 会顺着 `linkdir` 走出去。列目录那侧更直接，`readdir` 本来就跟。
       */
      const outsideDir = join(dest, 'outside-dir');
      mkdirSync(outsideDir, { recursive: true });
      writeFileSync(join(outsideDir, 'secret.txt'), `${OUTSIDE_SECRET}\n`);
      symlinkSync(outsideDir, join(cwd, 'linkdir'));
    }
    repos.ignoredTree = cwd;
  }

  // 10. 图片：二进制里被放行的那一支。**五种形态各钉一件事**：修改（两侧都有）、删除（只有旧）、
  //     `git mv`（旧侧在 oldPath）、未跟踪（只有新、走 NUL 探测那条路）、外加两个对照面——非图片
  //     扩展名的二进制（不放行）与内容是文本的 `.png`（判据是「二进制 ∧ 扩展名」，单看扩展名会
  //     把它画成破图）。SVG 是文本那一支上挂的预览：改写的 `img/logo.svg` 两侧都有、未跟踪的
  //     `new.svg` 只有新侧，含 NUL 的 `binary.svg` 仍是二进制（svg 不进图片表）
  if (wanted('images')) {
    const cwd = init('images');
    write(cwd, 'README.md', '# images\n');
    write(cwd, 'img/a.png', tinyPng(PNG_RED));
    write(cwd, 'img/gone.png', tinyPng(PNG_GREEN));
    write(cwd, 'img/old.png', tinyPng(PNG_BLUE));
    write(cwd, 'blob.bin', binaryBytes('v1'));
    write(cwd, 'fake.png', 'not really a png\n');
    write(cwd, 'img/logo.svg', SVG_RED);
    write(cwd, 'binary.svg', Buffer.from('<svg>\0</svg>\n'));
    commit(cwd, 'add images');

    write(cwd, 'img/a.png', tinyPng(PNG_BLUE));
    rmSync(join(cwd, 'img/gone.png'));
    git(cwd, 'mv', 'img/old.png', 'img/moved.png');
    write(cwd, 'new.png', tinyPng(PNG_GREEN));
    write(cwd, 'blob.bin', binaryBytes('v2 with different length'));
    write(cwd, 'fake.png', 'still not a png\n');
    write(cwd, 'img/logo.svg', SVG_BLUE);
    write(cwd, 'new.svg', SVG_RED);
    write(cwd, 'binary.svg', Buffer.from('<svg>\0\0</svg>\n'));
    repos.images = cwd;
  }

  // 11. 提交历史：根提交、修改、`git mv` 重命名、改写一张 PNG、一次 `--no-ff` 合并，再补足到过
  //     50 条——**每一样钉一件事**：根提交没有父（对比端是空树）、`--name-status -z` 的重命名
  //     记录占三段、图片两侧都从对象库读、合并提交只对第一父求 diff、第二页存在且不与第一页重叠。
  //     时间逐条递增：所有提交同一秒时 `log` 的顺序只剩拓扑序，断言「第一条是最新的」就没了依据
  if (wanted('history')) {
    const cwd = init('history');
    let tick = 0;
    /** 下一秒的时间戳下跑一条 git 命令（commit / merge 都要它）。 */
    const atNextTick = (...args) => {
      tick += 1;
      const date = new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString();
      execFileSync('git', args, {
        cwd,
        env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    };
    const commitAt = (message) => {
      git(cwd, 'add', '-A');
      atNextTick('commit', '--quiet', '--allow-empty', '-m', message);
    };
    write(cwd, 'README.md', '# history\n');
    write(
      cwd,
      'src/a.txt',
      lines(10, (i) => `line ${i}`),
    );
    write(cwd, 'img/p.png', tinyPng(PNG_RED));
    commitAt('root commit');

    write(
      cwd,
      'src/a.txt',
      lines(10, (i) => (i === 3 ? 'changed' : `line ${i}`)),
    );
    commitAt('edit a');

    git(cwd, 'mv', 'src/a.txt', 'src/b.txt');
    commitAt('rename a to b');

    write(cwd, 'img/p.png', tinyPng(PNG_BLUE));
    commitAt('recolor png');

    git(cwd, 'checkout', '--quiet', '-b', 'side');
    write(cwd, 'side.txt', 'from side\n');
    commitAt('side work');
    git(cwd, 'checkout', '--quiet', 'main');
    write(cwd, 'main.txt', 'from main\n');
    commitAt('main work');
    atNextTick('merge', '--quiet', '--no-ff', '-m', 'merge side', 'side');

    // 第一条补足提交顺带放一个超行数闸的文件：提交 diff 被拒时报不报体积，只有它证伪得了
    write(
      cwd,
      'wide.txt',
      lines(OVER_LINE_COUNT, (i) => `wide ${i}`),
    );
    commitAt('step 0');
    // 其余补足到过 50 条只为翻页：空提交即可，省掉每条一次 `add`
    for (let i = 1; i < 52; i += 1) {
      atNextTick('commit', '--quiet', '--allow-empty', '-m', `step ${i}`);
    }
    // 分支列表那条 `for-each-ref` 的每种形态各一条：本地分支已有 `side`；附注标签（本体是标签
    // 对象，提交信息要解引用才拿得到）、轻量标签、指向树的标签（两组字段都空）；远程 ref 不联网，
    // 直接写 `origin/main` 与一条 symref `origin/HEAD`——克隆出来的仓库就长这样，后者要被滤掉
    atNextTick('tag', '-a', 'v1.0', '-m', 'release 1.0', 'HEAD~1');
    git(cwd, 'tag', 'light', 'side');
    git(cwd, 'tag', 'tree-tag', 'HEAD^{tree}');
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD~2');
    git(cwd, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    repos.history = cwd;
  }

  // 12. 两个「读一下就写库」的陷阱同住一个仓库：**`blob:none` 的 partial clone**（旧提交的 blob
  //     不在本地，git 默认当场从 promisor remote 取回来写进 `.git/objects`）+ **配了
  //     `cachetextconv` 的 textconv 驱动**（补丁形态的 `git diff` 把转换结果写进
  //     `refs/notes/textconv/<驱动>`）。工作区再改一下，让工作区 diff 那条路也踩一次。两者都不让任
  //     何命令失败、不改 status 输出，只有 `.git` 逐字节比对看得见。textconv 用 `cat`：它只需要
  //     「真的跑了一个外部程序」，Windows 档的 Git for Windows 也带着它
  if (wanted('driverTraps')) {
    const origin = init('driverTraps-origin');
    git(origin, 'config', 'uploadpack.allowFilter', 'true');
    write(origin, '.gitattributes', '*.x diff=up\n');
    write(origin, 'f.x', 'one\n');
    commit(origin, 'first');
    write(origin, 'f.x', 'two\n');
    commit(origin, 'second');
    write(origin, 'f.x', 'three\n');
    commit(origin, 'third');

    const cwd = join(dest, 'driverTraps');
    git(
      dest,
      'clone',
      '--quiet',
      '--no-local',
      '--filter=blob:none',
      pathToFileURL(origin).href,
      cwd,
    );
    git(cwd, 'config', 'core.autocrlf', 'false');
    git(cwd, 'config', 'diff.up.textconv', 'cat');
    git(cwd, 'config', 'diff.up.cachetextconv', 'true');
    write(cwd, 'f.x', 'dirty\n');
    repos.driverTraps = cwd;
  }

  // 没生成的仓库不能是 undefined：调用方会拿着它去 spawn,cwd 变成进程当前目录，
  // 报出来的错与真正的原因（「你没把这个仓库列进 only」）八竿子打不着
  for (const name of ALL_REPOS) {
    if (name in repos) continue;
    Object.defineProperty(repos, name, {
      get() {
        throw new Error(`fixture 仓库 ${name} 没有生成——把它加进 makeFixtures 的 only 参数`);
      },
    });
  }

  return repos;
}

// 直接执行时写进默认目录（已在 .gitignore 里）。用 pathToFileURL / fileURLToPath 而不是手拼
// `file://`:Windows 上盘符路径两头都对不上，而这个脚本在 matrix 的 Windows 档要跑。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2] ?? fileURLToPath(new URL('./repos/', import.meta.url));
  const repos = makeFixtures(target);
  for (const [name, path] of Object.entries(repos)) console.log(`${name.padEnd(18)} ${path}`);
}
