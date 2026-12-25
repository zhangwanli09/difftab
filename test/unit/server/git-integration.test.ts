import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readDiff } from '../../../src/server/git/diff.ts';
import { locateRepo, type RepoInfo, resolveDiffBase } from '../../../src/server/git/repo.ts';
import { GitError, runGit } from '../../../src/server/git/run.ts';
import { readStatus } from '../../../src/server/git/status.ts';
import { WorktreeError } from '../../../src/server/git/worktree.ts';
import {
  type DiffPayload,
  type FileEntry,
  hasStagedChange,
  hasUnstagedChange,
  isConflicted,
} from '../../../src/server/shared/protocol.ts';
import {
  type FixtureRepos,
  makeFixtures,
  OUTSIDE_SECRET,
  TRICKY_PATHS,
} from '../../fixtures/make.mjs';

function patchOf(payload: DiffPayload): string {
  if (payload.kind !== 'text' && payload.kind !== 'untracked-text') {
    throw new Error(`期望的是带补丁的 payload，拿到的是 ${payload.kind}`);
  }
  return payload.patch;
}

const located = new Map<string, Promise<RepoInfo>>();
const statusOf = (dir: string) => {
  const info = located.get(dir) ?? locateRepo(dir);
  located.set(dir, info);
  return info.then(readStatus);
};

let dest: string;
let repos: FixtureRepos;

beforeAll(() => {
  dest = mkdtempSync(join(tmpdir(), 'difftab-fixtures-'));
  repos = makeFixtures(dest);
}, 60_000);

afterAll(() => {
  rmSync(dest, { recursive: true, force: true });
});

describe('路径转义（不出现 \\351\\234\\200 这类残留）', () => {
  test('列表里的非 ASCII / 空格 / 引号路径原样出现', async () => {
    const { files } = await statusOf(repos.unicodePaths);
    const paths = files.map((f) => f.path);
    for (const tricky of TRICKY_PATHS) expect(paths).toContain(tricky);
    for (const path of paths) {
      expect(path).not.toMatch(/\\[0-7]{3}/);
      expect(path.startsWith('"')).toBe(false);
    }
  });

  test('补丁正文的头部行同样原样——`-z` 管不到这里，靠 core.quotePath=false', async () => {
    const tricky = TRICKY_PATHS[0] as string;
    const payload = await readDiff(repos.unicodePaths, { path: tricky });
    expect(payload.kind).toBe('text');
    const patch = patchOf(payload);
    expect(patch).toContain(`diff --git a/${tricky} b/${tricky}`);
    expect(patch).not.toMatch(/\\[0-7]{3}/);
  });

  test('未跟踪的非 ASCII 路径也能取到 diff', async () => {
    const payload = await readDiff(repos.unicodePaths, { path: 'docs/未跟踪 文件.md' });
    expect(payload.kind).toBe('untracked-text');
    expect(payload).toHaveProperty('patch', expect.stringContaining('+brand new'));
  });
});

describe('路径是字面量而不是通配模式(GIT_LITERAL_PATHSPECS)', () => {
  const posixOnly = process.platform === 'win32' ? test.skip : test;

  posixOnly('名字里带 `*` 的文件只回它自己的补丁，不捎带邻居', async () => {
    const payload = await readDiff(repos.unicodePaths, { path: 'docs/star*.md' });
    const patch = patchOf(payload);
    expect(patch).toContain('docs/star*.md');
    expect(patch).not.toContain('MATCHED-BY-WILDCARD-NOT-BY-NAME');
    expect(patch.match(/^diff --git /gm)).toHaveLength(1);
  });

  posixOnly('纯模式取不到任何东西——`*` 不该变成一份整仓 diff', async () => {
    await expect(readDiff(repos.unicodePaths, { path: '*' })).rejects.toThrow(WorktreeError);
    await expect(readDiff(repos.unicodePaths, { path: 'docs/*' })).rejects.toThrow(WorktreeError);
  });
});

describe('未跟踪（展开到文件粒度，不折叠成 `dir/`）', () => {
  test('整个目录未跟踪时，列表里是里面的每个文件', async () => {
    const { files } = await statusOf(repos.unicodePaths);
    const paths = files.map((f) => f.path);
    expect(paths).toContain('未跟踪目录/a.md');
    expect(paths).toContain('未跟踪目录/sub/b.md');
    expect(paths.filter((p) => p.endsWith('/'))).toEqual([]);
  });

  test('这些文件点得开——未跟踪那条路读磁盘构造补丁', async () => {
    const payload = await readDiff(repos.unicodePaths, { path: '未跟踪目录/sub/b.md' });
    expect(payload.kind).toBe('untracked-text');
    expect(payload).toHaveProperty('patch', expect.stringContaining('+nested two'));
  });
});

describe('重命名', () => {
  test('status 给出新旧两个路径', async () => {
    const { files } = await statusOf(repos.renames);
    const renamed = files.find((f) => f.path === 'src/kept-renamed.txt');
    expect(renamed?.oldPath).toBe('src/kept.txt');
  });

  test('传两个路径才拿得到 rename from/to；只传新路径会退化成全新增', async () => {
    const both = await readDiff(repos.renames, {
      path: 'src/kept-renamed.txt',
      oldPath: 'src/kept.txt',
    });
    expect(both).toHaveProperty('patch', expect.stringContaining('rename from src/kept.txt'));
    expect(both).toHaveProperty('patch', expect.stringContaining('similarity index'));

    const onlyNew = await readDiff(repos.renames, { path: 'src/kept-renamed.txt' });
    expect(onlyNew).toHaveProperty('patch', expect.stringContaining('new file mode'));
    expect(onlyNew).toHaveProperty('patch', expect.not.stringContaining('rename from'));
  });

  test('status 说是重命名、diff 配不上对时，行数按两条记录**合计**算', async () => {
    const { files } = await statusOf(repos.renames);
    const entry = files.find((f) => f.path === 'src/unpaired-z.txt');
    expect(entry?.oldPath).toBe('src/unpaired-a.txt');

    const payload = await readDiff(repos.renames, {
      path: 'src/unpaired-z.txt',
      oldPath: 'src/unpaired-a.txt',
    });
    expect(payload).toMatchObject({ kind: 'too-large', reason: 'lines' });
  });

  test('相似度阈值之下的改名被 git 拆成删除 + 新增，不带 oldPath', async () => {
    const { files } = await statusOf(repos.renames);
    const added = files.find((f) => f.path === 'src/rewritten-renamed.txt');
    const deleted = files.find((f) => f.path === 'src/rewritten.txt');
    expect(added?.staged).toBe('A');
    expect(added?.oldPath).toBeUndefined();
    expect(deleted?.staged).toBe('D');
  });
});

describe('已暂存改动', () => {
  test('双状态位与 git status 一致', async () => {
    const { files } = await statusOf(repos.staged);
    const byPath = Object.fromEntries(files.map((f) => [f.path, [f.staged, f.unstaged]]));
    expect(byPath).toEqual({
      'a.txt': ['M', '.'],
      'b.txt': ['.', 'M'],
      'c.txt': ['M', 'M'],
      'd.txt': ['A', '.'],
      'e.txt': ['M', 'M'],
    });
  });

  test('基准是 `git diff HEAD`：已 add 的改动仍在 diff 里，不遗漏', async () => {
    const payload = await readDiff(repos.staged, { path: 'a.txt' });
    expect(payload).toHaveProperty('patch', expect.stringContaining('+a1 staged'));
  });
});

describe('删除与符号链接——决定「已跟踪 / 未跟踪」的分流判据', () => {
  test('两种删除都进变更列表，状态位一暂存一未暂存', async () => {
    const { files } = await statusOf(repos.deletions);
    const byPath = Object.fromEntries(files.map((f) => [f.path, [f.staged, f.unstaged]]));
    expect(byPath['staged-deleted.txt']).toEqual(['D', '.']);
    expect(byPath['worktree-deleted.txt']).toEqual(['.', 'D']);
  });

  test('已暂存的删除给出删除补丁——它已不在 index 里，但仍是已跟踪文件', async () => {
    const payload = await readDiff(repos.deletions, { path: 'staged-deleted.txt' });
    expect(payload.kind).toBe('text');
    expect(payload).toHaveProperty('patch', expect.stringContaining('deleted file mode'));
    expect(payload).toHaveProperty('patch', expect.stringContaining('-gone from the index'));
  });

  test('未暂存的删除同样给出删除补丁（index 里还在，走的是另一半判据）', async () => {
    const payload = await readDiff(repos.deletions, { path: 'worktree-deleted.txt' });
    expect(payload.kind).toBe('text');
    expect(payload).toHaveProperty('patch', expect.stringContaining('deleted file mode'));
  });

  test.skipIf(process.platform === 'win32')(
    '未跟踪的符号链接按 mode 120000 + 链接目标展示，绝不吐出目标文件的内容',
    async () => {
      const { files } = await statusOf(repos.deletions);
      expect(files.find((f) => f.path === 'link-to-outside')?.unstaged).toBe('?');

      const payload = await readDiff(repos.deletions, { path: 'link-to-outside' });
      const patch = patchOf(payload);
      expect(patch).not.toContain(OUTSIDE_SECRET);
      expect(patch).toContain('new file mode 120000');
      expect(patch).toContain('outside-secret.txt');
    },
  );

  test.skipIf(process.platform === 'win32')(
    '路径中间那一段是符号链接时同样取不到——`lstat` 只保护最后一段',
    async () => {
      await expect(
        readDiff(repos.ignoredTree, { path: 'linkdir/secret.txt' }),
      ).rejects.toBeInstanceOf(WorktreeError);
    },
  );
});

describe('分支状态', () => {
  test('无上游 → upstream 为 null', async () => {
    const { branch } = await statusOf(repos.noUpstream);
    expect(branch.head).toBe('feature/no-upstream');
    expect(branch.detached).toBe(false);
    expect(branch.upstream).toBe(null);
  });

  test('有上游 → 名字与 ahead / behind 与 git 一致', async () => {
    const { branch } = await statusOf(repos.upstreamTracking);
    expect(branch.upstream).toEqual({ name: 'origin/main', ahead: 2, behind: 1 });
  });
});

describe('空仓库', () => {
  test('列表与分支状态正常，不崩溃', async () => {
    const { branch, files } = await statusOf(repos.empty);
    expect(branch.head).toBe('main');
    expect(branch.upstream).toBe(null);
    expect(files.map((f) => f.path).sort()).toEqual([
      'staged-before-first-commit.txt',
      'untracked.txt',
    ]);
  });

  test('diff 基准降级为空树哈希，而不是 fatal 在 HEAD 上', async () => {
    expect(await resolveDiffBase(repos.empty)).toEqual({
      ref: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
      oid: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
    });
    const base = await resolveDiffBase(repos.staged);
    expect(base.ref).toBe('HEAD');
    expect(base.oid).toMatch(/^[0-9a-f]{40}$/);
  });

  test('SHA-256 仓库取的是另一个常量，而且它真的当得了基准', async () => {
    const base = await resolveDiffBase(repos.sha256Empty);
    expect(base.ref).toBe('6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321');

    const payload = await readDiff(repos.sha256Empty, { path: 'staged-before-first-commit.txt' });
    expect(payload.kind).toBe('text');
    expect(payload).toHaveProperty('patch', expect.stringContaining('+no commits yet'));
  });

  test('空仓库里已 add 的文件能取到 diff', async () => {
    const payload = await readDiff(repos.empty, { path: 'staged-before-first-commit.txt' });
    expect(payload.kind).toBe('text');
    expect(payload).toHaveProperty('patch', expect.stringContaining('+no commits yet'));
  });
});

describe('仓库定位', () => {
  test('子目录下启动也能定位到工作区根', async () => {
    const fromSubdir = await locateRepo(join(repos.renames, 'src'));
    const fromRoot = await locateRepo(repos.renames);
    expect(fromSubdir.root).toBe(fromRoot.root);
    expect(fromRoot.gitDir).toContain('.git');
    expect(fromRoot.gitDir).not.toBe('.git');
  });

  test('不是仓库的目录给出 PreflightError 而不是 Node 异常栈', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'difftab-not-a-repo-'));
    try {
      await expect(locateRepo(outside)).rejects.toMatchObject({ code: 'not-a-repo' });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('diff 边界（二进制只提示、超大不预览、新文件展示为全新增）', () => {
  test('已跟踪的二进制变更只回 binary——判定来自 git 自己而不是我们探 NUL', async () => {
    const payload = await readDiff(repos.diffEdges, { path: 'assets/icon.bin' });
    expect(payload).toEqual({ kind: 'binary' });
  });

  test('未跟踪的二进制走 NUL 探测，同样只回 binary', async () => {
    const payload = await readDiff(repos.diffEdges, { path: 'untracked.bin' });
    expect(payload).toEqual({ kind: 'binary' });
  });

  test('补丁超过 5MB 时按体积拒绝，补丁一个字节都不发出去', async () => {
    const payload = await readDiff(repos.diffEdges, { path: 'huge.txt' });
    expect(payload).toMatchObject({ kind: 'too-large', reason: 'size' });
    if (payload.kind === 'too-large') expect(payload.size).toBeGreaterThan(5 * 1024 * 1024);
  });

  test('超限时以 overflow 收尾，而不是 kill 自己引发的那个错误', async () => {
    const failure = await runGit(['diff', 'HEAD', '--', 'bulky.txt'], repos.diffEdges, {
      maxStdoutBytes: 1024,
    }).then(
      () => null,
      (cause: unknown) => cause,
    );
    expect(failure).toBeInstanceOf(GitError);
    expect((failure as GitError).kind).toBe('overflow');
  });

  test('6MB 的文件只改一行照样看得见——卡的是补丁不是文件', async () => {
    const payload = await readDiff(repos.diffEdges, { path: 'bulky.txt' });
    expect(payload.kind).toBe('text');
    const patch = patchOf(payload);
    expect(patch).toContain('+3000: after');
    expect(patch).toContain('-3000: before');
    expect(patch.length).toBeLessThan(64 * 1024);
  });

  test('已跟踪的超多行文件按行数拒绝——它的体积远不到 5MB', async () => {
    const payload = await readDiff(repos.diffEdges, { path: 'wide.txt' });
    expect(payload).toMatchObject({ kind: 'too-large', reason: 'lines' });
    if (payload.kind === 'too-large') expect(payload.size).toBeLessThan(5 * 1024 * 1024);
  });

  test('未跟踪的超大文件同样按体积拒绝，而不是读进内存', async () => {
    const payload = await readDiff(repos.diffEdges, { path: 'untracked-huge.txt' });
    expect(payload).toMatchObject({ kind: 'too-large', reason: 'size' });
  });

  test('已暂存的新文件是一份完整的新增补丁（走 git diff，不是手工构造）', async () => {
    const payload = await readDiff(repos.diffEdges, { path: 'added-staged.txt' });
    expect(payload.kind).toBe('text');
    const patch = patchOf(payload);
    expect(patch).toContain('new file mode');
    expect(patch).toContain('+brand new line one');
    expect(patch).toContain('+brand new line two');
  });

  test('二进制与超大都不该在列表里消失——点不开与看不见是两回事', async () => {
    const { files } = await statusOf(repos.diffEdges);
    const paths = files.map((f) => f.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'assets/icon.bin',
        'huge.txt',
        'wide.txt',
        'untracked.bin',
        'untracked-huge.txt',
        'added-staged.txt',
      ]),
    );
  });
});

describe('300+ 文件变更（列表列全，单个文件的 diff 及时）', () => {
  test('列表一次列全', async () => {
    const { files } = await statusOf(repos.manyFiles);
    expect(files.length).toBeGreaterThanOrEqual(300);
  });

  test('取一个文件的 diff 就只回这一个文件——懒加载的判据在补丁内容上', async () => {
    const payload = await readDiff(repos.manyFiles, { path: 'pkg/mod001.ts' });
    expect(payload.kind).toBe('text');
    const patch = patchOf(payload);
    expect(patch.match(/^diff --git /gm)).toHaveLength(1);
    expect(patch).toContain('pkg/mod001.ts');
  });
});

describe('git 异常状态', () => {
  test('detached HEAD：标成 detached，而分支名那一栏是 git 的字面量', async () => {
    const { branch, files } = await statusOf(repos.detachedHead);
    expect(branch.detached).toBe(true);
    expect(branch.head).toBe('(detached)');
    expect(branch.upstream).toBe(null);
    expect(files.map((f) => f.path).sort()).toEqual(['a.txt', 'untracked-while-detached.txt']);
  });

  test('没有进行中的操作时，`operation` 这个字段压根不出现', async () => {
    const { branch } = await statusOf(repos.staged);
    expect('operation' in branch).toBe(false);
  });

  test('merge 冲突：标成 merge，冲突条目自成一类而不是同时进两组', async () => {
    const { branch, files } = await statusOf(repos.mergeConflict);
    expect(branch.operation).toBe('merge');

    const entry = files.find((f) => f.path === 'conflict.txt') as FileEntry;
    expect(entry?.conflicted).toBe(true);
    expect(entry.staged).toBe('U');
    expect(entry.unstaged).toBe('U');
    expect(hasStagedChange(entry)).toBe(false);
    expect(hasUnstagedChange(entry)).toBe(false);
    expect(isConflicted(entry)).toBe(true);
    expect(files.some((f) => f.path === 'kept.txt')).toBe(false);
  });

  test('冲突文件照常出补丁，正文里就是冲突标记——不需要特殊分支', async () => {
    const payload = await readDiff(repos.mergeConflict, { path: 'conflict.txt' });
    expect(payload.kind).toBe('text');
    const patch = patchOf(payload);
    expect(patch).toContain('<<<<<<<');
    expect(patch).toContain('>>>>>>>');
  });

  test('rebase 进行中：标成 rebase 而不是 merge，且此时同时是 detached', async () => {
    const { branch, files } = await statusOf(repos.rebaseInProgress);
    expect(branch.operation).toBe('rebase');
    expect(branch.detached).toBe(true);
    expect(files.find((f) => f.path === 'conflict.txt')?.conflicted).toBe(true);
  });

  test('linked worktree:gitDir 落在主仓库的 worktrees/ 下，列表照常', async () => {
    const repo = await locateRepo(repos.linkedWorktree);
    expect(repo.root.endsWith('worktree-linked')).toBe(true);
    expect(repo.gitDir).toContain(join('.git', 'worktrees'));
    expect(repo.gitDir.startsWith(repo.root)).toBe(false);

    const { branch, files } = await readStatus(repo);
    expect(branch.head).toBe('wt');
    expect('operation' in branch).toBe(false);
    expect(files.map((f) => f.path).sort()).toEqual(['only-here.txt', 'shared.txt']);
  });

  test('submodule:gitDir 落在父仓库的 modules/ 下，列表照常', async () => {
    const repo = await locateRepo(repos.submodule);
    expect(repo.gitDir).toContain(join('.git', 'modules'));
    expect(repo.gitDir.startsWith(repo.root)).toBe(false);

    const { files } = await readStatus(repo);
    expect(files.map((f) => f.path).sort()).toEqual(['child.txt', 'untracked-in-submodule.txt']);
    const payload = await readDiff(repo.root, { path: 'child.txt' });
    expect(payload).toHaveProperty(
      'patch',
      expect.stringContaining('+changed inside the submodule'),
    );
  });

  test('bare 仓库给的是「没有工作区」这句话，不是「不是仓库」', async () => {
    await expect(locateRepo(repos.bare)).rejects.toMatchObject({ code: 'bare-repo' });
  });
});
