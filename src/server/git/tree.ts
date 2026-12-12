// 文件浏览器的目录树。
//
// **按目录懒加载，一次只回一层的直接子项**——与「禁止一次性取全仓 diff」同一条取向，
// 而且更严重：`node_modules` 会让一份全量树的 JSON 比整仓 diff 还大，且每次 SSE 刷新
// 都要重发一遍。

import { readdir } from 'node:fs/promises';
import type { FileList, TreeEntry, TreePayload } from '../shared/protocol.ts';
import { GitError, runGit, runGitStrict } from './run.ts';
import { resolveInRepo, WorktreeError } from './worktree.ts';

/**
 * 未跟踪那两条调用共用的参数。
 *
 * - `-z` 让路径原样输出，按 NUL 切分。
 * - `--directory` 与 `--no-empty-directory` 一起折叠整目录。省掉后者会让忽略查询逐条返回
 *   被 `*.o` 等文件通配规则忽略的后代。过滤掉的空目录从磁盘补齐。
 * - `--exclude-standard`：读 `.gitignore` / `.git/info/exclude` / 全局 exclude。**它对
 *   `--ignored` 那条是强制的**——单独出现时 git 直接 fatal（`needs some exclude pattern`）。
 */
const OTHERS_ARGS = ['-z', '--exclude-standard', '--directory', '--no-empty-directory'] as const;

/**
 * 已跟踪的那一条**带 `--stage`**，为的是拿到 mode。
 *
 * 判据是 **`160000` 即 gitlink（submodule）**：它在普通输出里就是一条不带尾斜杠的路径，与
 * 一个文件长得一模一样——照文件画出来的话，树上那一行没有展开箭头，点下去还会以「不是普通
 * 文件」告终，而 difftab 明确支持在含 submodule 的仓库里跑。
 *
 * **`--stage` 与 `--others` 不能合成一条**：加上它之后 git 把未跟踪那部分整个丢掉（已实测），
 * 所以这里是三条调用而不是两条。三条并发发出，墙上时间仍是一条的量级。
 */
const CACHED_ARGS = ['ls-files', '-z', '--stage', '--cached'] as const;

/**
 * gitlink 的 mode，`--stage` 记录（`<mode> <object> <stage>\t<path>`）的开头。git 自己对
 * submodule 的编码，不是我们的约定。按 `indexOf('\t')` 切、不上正则：这一段每个已跟踪文件
 * 各跑一次，而要的只是「\t 后面那截」与「开头六个字符」。
 */
const GITLINK_MODE = '160000';

/** `CACHED_ARGS` 的输出逐条拆成路径与「是不是 gitlink」。目录树与全量文件列表共用这一份。 */
function parseStaged(output: string): { path: string; gitlink: boolean }[] {
  const entries: { path: string; gitlink: boolean }[] = [];
  for (const segment of output.split('\0')) {
    const tab = segment.indexOf('\t');
    if (tab !== -1) {
      entries.push({ path: segment.slice(tab + 1), gitlink: segment.startsWith(GITLINK_MODE) });
    }
  }
  return entries;
}

/** 批量查询本层的磁盘补项，目录带尾斜杠。`./` 前缀让路径开头的冒号按普通字符处理。 */
async function ignoredPaths(root: string, paths: readonly string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const args = ['check-ignore', '--no-index', '-z', '--stdin'] as const;
  const input = paths.map((path) => `./${path}\0`).join('');
  const { stdout, stderr, code } = await runGit(args, root, { input });
  if (code !== 0 && code !== 1) throw new GitError('exit', args, stderr, code);
  return new Set(
    stdout
      .split('\0')
      .filter(Boolean)
      .map((path) => path.slice(2)),
  );
}

/** 补齐 Git 滤掉的直接子目录。折叠目录和子模块也可能缺文件。 */
async function readMissingPaths(
  abs: string,
  prefix: string,
  byName: ReadonlyMap<string, TreeEntry>,
  includeFiles: boolean,
): Promise<string[]> {
  const children = await readdir(abs, { withFileTypes: true }).catch(
    (cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOTDIR') throw new WorktreeError('invalid-path', 'not a directory');
      if (cause.code === 'ENOENT') throw new WorktreeError('not-found', 'no longer exists');
      throw cause;
    },
  );
  const missing: string[] = [];
  for (const child of children) {
    if (child.name === '.git' || byName.has(child.name)) continue;
    const isDirectory = child.isDirectory();
    if (!includeFiles && !isDirectory) continue;
    missing.push(`${prefix}${child.name}${isDirectory ? '/' : ''}`);
  }
  return missing;
}

/**
 * 一层的直接子项。
 *
 * 收敛判据是**「相对本层的第一段」**：`src/web/main.tsx` 相对 `src` 的第一段是 `web`，
 * 后面还跟着 `/`，所以 `web` 是目录；`--directory` 折叠出来的 `node_modules/` 以 `/` 结尾，
 * 同样是目录。去重后目录在前、各自按名字排序（照 VS Code 的排法）。
 *
 * `dir` 为空串即仓库根，此时不带 `--`：`ls-files` 不带 pathspec 就是整仓。
 */
export async function readTree(root: string, dir: string): Promise<TreePayload> {
  // `readdir` 跟随最后一段链接，先按同样的规则校验边界。后续匹配使用归一化后的路径。
  const { abs, path, alias } = await resolveInRepo(root, dir, { follow: true, allowRoot: true });
  if (path.split('/').includes('.git')) return { path, entries: [] };

  const scope = path === '' ? [] : ['--', path];
  // `--ignored` 查询折叠目录深处时可能因 pathspec 前缀过长而退出。退到首段可绕过报错，
  // 平时仍用完整路径，才能识别把未跟踪文件当成目录的请求。实测见 docs/decisions/git.md。
  const firstSlash = path.indexOf('/');
  const runOthers = (args: readonly string[]) =>
    runGitStrict([...args, ...scope], root).catch((cause: unknown) => {
      // stdout 超限时放宽范围只会返回更多条目。
      if (!(cause instanceof GitError) || cause.kind !== 'exit' || firstSlash === -1) throw cause;
      return runGitStrict([...args, '--', path.slice(0, firstSlash)], root).catch(() => {
        throw cause;
      });
    });
  const [cached, others, ignoredOut] = await Promise.all([
    runGitStrict([...CACHED_ARGS, ...scope], root),
    runOthers(['ls-files', ...OTHERS_ARGS, '--others']),
    runOthers(['ls-files', ...OTHERS_ARGS, '--others', '--ignored']),
  ]);

  const prefix = path === '' ? '' : `${path}/`;
  let collapsed = false;
  // 同一个名字可能被多条调用同时提到（一个目录里既有可见文件又有被忽略的文件），
  // **先到先得**：只要有一条可见的，这个目录就不该灰显
  const byName = new Map<string, TreeEntry>();

  /** 一条路径收敛为当前层的直接子项，gitlink 按目录处理。 */
  const add = (path: string, isIgnored: boolean, gitlink = false) => {
    if (!path.startsWith(prefix)) return;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf('/');
    const name = slash === -1 ? rest : rest.slice(0, slash);
    if (name === '' || byName.has(name)) return;
    byName.set(name, {
      name,
      path: `${prefix}${name}`,
      // 有后续 `/` 说明它在更深处；没有则看是不是 gitlink（submodule 在这里是唯一
      // 一个「没有尾斜杠、却确实是目录」的形态）
      kind: slash === -1 && !gitlink ? 'file' : 'directory',
      ignored: isIgnored,
    });
  };

  /**
   * git 提到了**本层自己**这条路径（而不是它底下的东西），说的是哪一种。两种都要：
   * `gitlink` 是下面那条兜底的第二个正面判据；`file` 说明**问错了**——有人把一个文件当目录
   * 展开，那是坏请求，不是一个空目录。
   */
  let selfKind: 'file' | 'gitlink' | null = null;

  for (const { path: entryPath, gitlink } of parseStaged(cached)) {
    if (entryPath === path) {
      selfKind = gitlink ? 'gitlink' : 'file';
      continue;
    }
    add(entryPath, false, gitlink);
  }

  const collectOthers = (output: string, isIgnored: boolean) => {
    for (const line of output.split('\0')) {
      if (line === '') continue;
      // 折叠记录也可能指向祖先，例如查询 `dist/server` 时得到 `dist/`。
      if (line.endsWith('/') && prefix.startsWith(line)) {
        collapsed = true;
        continue;
      }
      // 未跟踪那两条里，本层自己只会以「不带尾斜杠」的形态出现，那就是一个文件
      if (line === path) {
        selfKind ??= 'file';
        continue;
      }
      add(line, isIgnored);
    }
  };
  collectOthers(others, false);
  collectOthers(ignoredOut, true);

  if (selfKind === 'file') throw new WorktreeError('invalid-path', 'not a directory');

  // Git 拒绝对符号链接下的路径做 check-ignore，因此链接路径只使用 Git 列表。
  if (!alias) {
    const isSubmodule = selfKind === 'gitlink';
    const missing = await readMissingPaths(abs, prefix, byName, collapsed || isSubmodule);
    const ignored = isSubmodule ? new Set<string>() : await ignoredPaths(root, missing);
    for (const entryPath of missing) add(entryPath, ignored.has(entryPath));
  }

  const entries = [...byName.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  /**
   * **回的是完整 payload，`path` 用归一后的那份。** http 那层因此只负责发，与 `/api/diff`、
   * `/api/file` 一致；先前由 http 拿客户端原样传来的 query 去拼，既不对称，也让「归一化」
   * 这件事没有 owner。
   */
  return { path, entries };
}

/**
 * Quick Open 用的全仓文件列表：**两条 `ls-files`、不扩白名单**。
 *
 * - 已跟踪那条与目录树共用 `CACHED_ARGS`（带 `--stage`），经同一份 `parseStaged` 滤掉
 *   submodule——它打不开，列出来只会以「不是普通文件」告终；
 * - 未跟踪那条**不带 `--directory`**：这里要的是文件，折叠成 `dir/` 就打不开了。被忽略的不列，
 *   `node_modules` 因此进不来；未跟踪又未忽略的大目录会整片展开，与 `status -uall` 同一量级。
 *
 * 工作区已删但仍在 index 里的文件照列，与目录树同一个已知偏差（点开得到「文件已不在」）。
 */
export async function listFiles(root: string): Promise<FileList> {
  const [cached, others] = await Promise.all([
    runGitStrict(CACHED_ARGS, root),
    runGitStrict(['ls-files', '-z', '--others', '--exclude-standard'], root),
  ]);
  const paths = new Set<string>();
  for (const { path, gitlink } of parseStaged(cached)) {
    if (!gitlink) paths.add(path);
  }
  // 未跟踪的内嵌仓库即便不带 `--directory` 也只列成一条 `sub/`：它不是文件，打不开，名字一栏还是空的
  for (const path of others.split('\0')) {
    if (path !== '' && !path.endsWith('/')) paths.add(path);
  }
  // 按 UTF-16 码元排、不用 `localeCompare`：只求稳定，几万条路径上 locale 比较慢一个量级
  return { paths: [...paths].sort() };
}
