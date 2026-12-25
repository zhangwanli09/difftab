import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readFileContent } from '../../../src/server/git/file.ts';
import { readTree } from '../../../src/server/git/tree.ts';
import { WorktreeError } from '../../../src/server/git/worktree.ts';
import type { TreePayload } from '../../../src/server/shared/protocol.ts';
import { type FixtureRepos, makeFixtures, OUTSIDE_SECRET } from '../../fixtures/make.mjs';

const WINDOWS = process.platform === 'win32';

let dest: string;
let repos: FixtureRepos;
let root: string;

beforeAll(() => {
  dest = mkdtempSync(join(tmpdir(), 'difftab-tree-'));
  repos = makeFixtures(dest, ['ignoredTree', 'manyFiles', 'deletions', 'submoduleParent']);
  root = repos.ignoredTree;
}, 60_000);

afterAll(() => {
  rmSync(dest, { recursive: true, force: true });
});

const byName = (payload: TreePayload) => new Map(payload.entries.map((e) => [e.name, e]));

describe('readTree', () => {
  test('根那一层：已跟踪、未跟踪、被忽略的三类都在，且各自的 kind 与 ignored 都对', async () => {
    const entries = byName(await readTree(root, ''));

    expect(entries.get('src')).toEqual({
      name: 'src',
      path: 'src',
      kind: 'directory',
      ignored: false,
    });
    expect(entries.get('README.md')?.kind).toBe('file');
    expect(entries.get('README.md')?.ignored).toBe(false);
    expect(entries.get('.env')).toEqual({
      name: '.env',
      path: '.env',
      kind: 'file',
      ignored: true,
    });
  });

  test('根层、嵌套的空目录和被忽略的空目录都能展开', async () => {
    for (const [parent, name, ignored] of [
      ['', 'empty', false],
      ['src', 'empty-only', false],
      ['src', 'ig', true],
      ['src/empty-only', 'leaf', false],
      ['untracked', 'mixed', false],
      ['untracked/mixed', 'ig', true],
      ['untracked/mixed', 'visible', false],
    ] as const) {
      const path = parent ? `${parent}/${name}` : name;
      expect(byName(await readTree(root, parent)).get(name)).toEqual({
        name,
        path,
        kind: 'directory',
        ignored,
      });
    }
    for (const path of ['empty', 'src/ig', 'src/empty-only/leaf']) {
      expect(await readTree(root, path)).toEqual({ path, entries: [] });
    }
  });

  test('被忽略的整目录折叠成一条——这是 `--directory` 唯一能被证伪的形态', async () => {
    const entries = byName(await readTree(root, ''));
    const vendor = entries.get('vendor');
    expect(vendor).toEqual({ name: 'vendor', path: 'vendor', kind: 'directory', ignored: true });
    expect([...entries.keys()]).not.toContain('a.js');
  });

  test('按文件通配规则折叠整棵产物树，展开后仍能看见旁边的空目录', async () => {
    expect(byName(await readTree(root, '')).get('glob-build')?.ignored).toBe(true);
    const children = byName(await readTree(root, 'glob-build'));
    expect(children.get('objects')?.kind).toBe('directory');
    expect(children.get('empty')).toEqual({
      name: 'empty',
      path: 'glob-build/empty',
      kind: 'directory',
      ignored: false,
    });
    expect(byName(await readTree(root, 'glob-build/objects')).get('main.o')?.ignored).toBe(true);
  });

  test('展开被折叠的那个目录：git 答不出内层，靠读一层磁盘兜底，且整棵子树继承 ignored', async () => {
    const entries = byName(await readTree(root, 'vendor'));
    expect([...entries.keys()].sort()).toEqual(['a.js', 'nested']);
    expect(entries.get('nested')).toEqual({
      name: 'nested',
      path: 'vendor/nested',
      kind: 'directory',
      ignored: true,
    });
    expect(entries.get('a.js')?.ignored).toBe(true);
  });

  test('被折叠区域的**更深处**同样答得出——`--directory` 折叠在最高那一层', async () => {
    const entries = byName(await readTree(root, 'vendor/nested'));
    expect([...entries.keys()].sort()).toEqual(['b.js', 'deeper']);
    expect(entries.get('b.js')).toEqual({
      name: 'b.js',
      path: 'vendor/nested/b.js',
      kind: 'file',
      ignored: true,
    });
  });

  test('被忽略那一片的第三层：pathspec 给完整路径时 git 直接 fatal，只能给第一段', async () => {
    const entries = byName(await readTree(root, 'vendor/nested/deeper'));
    expect([...entries.keys()]).toEqual(['c.js']);
    expect(entries.get('c.js')?.ignored).toBe(true);
  });

  test('一层只回直接子项——更深处的路径只贡献它的第一段', async () => {
    const entries = byName(await readTree(root, 'src'));
    expect([...entries.keys()].sort()).toEqual(['app.log', 'app.ts', 'empty-only', 'ig', 'new.ts']);
    expect(entries.get('app.ts')?.path).toBe('src/app.ts');
  });

  test('目录里既有可见文件又有被忽略的文件时，这个目录本身不灰显', async () => {
    expect(byName(await readTree(root, '')).get('src')?.ignored).toBe(false);
    const inSrc = byName(await readTree(root, 'src'));
    expect(inSrc.get('app.ts')?.ignored).toBe(false);
    expect(inSrc.get('new.ts')?.ignored).toBe(false);
    expect(inSrc.get('app.log')?.ignored).toBe(true);
  });

  test('整目录未跟踪且未被忽略时，折叠兜底继承的是「不灰显」', async () => {
    expect(byName(await readTree(root, '')).get('fresh')?.ignored).toBe(false);
    const deep = byName(await readTree(root, 'fresh/deep'));
    expect(deep.get('u.ts')).toEqual({
      name: 'u.ts',
      path: 'fresh/deep/u.ts',
      kind: 'file',
      ignored: false,
    });
  });

  test('不灰显那一侧深多少层都答得出——fatal 只出在 `--ignored` 那条上', async () => {
    const entries = byName(await readTree(root, 'fresh/deep/deeper'));
    expect([...entries.keys()]).toEqual(['v.ts']);
    expect(entries.get('v.ts')?.ignored).toBe(false);
  });

  test('未跟踪目录折叠后，补齐的直接子项按 Git 规则灰显', async () => {
    const inside = byName(await readTree(root, 'untracked/ig'));
    expect(inside.get('hidden.ts')?.ignored).toBe(true);
    const entries = byName(await readTree(root, 'untracked'));
    expect(entries.get('ig')?.ignored).toBe(true);
    expect(entries.get('keep.ts')?.ignored).toBe(false);
  });

  test('把未跟踪目录里的一个文件当目录展开是 400，不是兜底出来的 ENOTDIR', async () => {
    await expect(readTree(root, 'fresh/deep/u.ts')).rejects.toBeInstanceOf(WorktreeError);
  });

  test('submodule 是目录不是文件，且展开得进去', async () => {
    const entries = byName(await readTree(repos.submoduleParent, ''));
    expect(entries.get('vendor')?.kind).toBe('directory');
    expect(byName(await readTree(repos.submoduleParent, 'vendor')).get('child')).toEqual({
      name: 'child',
      path: 'vendor/child',
      kind: 'directory',
      ignored: false,
    });
    const inside = byName(await readTree(repos.submoduleParent, 'vendor/child'));
    expect(inside.get('child.txt')?.kind).toBe('file');
    expect(inside.has('.git')).toBe(false);
  });

  test('目录在前，各自按名字排序', async () => {
    const kinds = (await readTree(root, '')).entries.map((entry) => entry.kind);
    expect(kinds.indexOf('file')).toBeGreaterThan(kinds.lastIndexOf('directory'));
  });

  test('工作区已删、但仍在 index 里的文件仍列出（`--cached` 给的是 index）', async () => {
    const entries = byName(await readTree(repos.deletions, ''));
    expect(entries.has('worktree-deleted.txt')).toBe(true);
  });

  test('走出仓库的路径被挡下；尾斜杠一类的拼法归一而不是拒绝', async () => {
    await expect(readTree(root, '../..')).rejects.toBeInstanceOf(WorktreeError);
    expect((await readTree(root, 'src/')).path).toBe('src');
  });

  test('把一个文件或不存在的路径当目录问，是错误而不是「空目录」', async () => {
    await expect(readTree(root, 'README.md')).rejects.toBeInstanceOf(WorktreeError);
    await expect(readTree(root, 'does-not-exist')).rejects.toBeInstanceOf(WorktreeError);
  });

  test.skipIf(WINDOWS)('指向仓库外的符号链接目录列不出来——字面量那道边界挡不住它', async () => {
    await expect(readTree(root, 'linkdir')).rejects.toBeInstanceOf(WorktreeError);
  });

  test.skipIf(WINDOWS)('从磁盘补齐空目录时不展开仓库内的符号链接', async () => {
    const link = join(root, 'link-to-src');
    symlinkSync('src', link);
    try {
      await expect(readTree(root, 'link-to-src')).rejects.toBeInstanceOf(WorktreeError);
      expect((await readTree(root, 'link-to-src/empty-only')).entries).toEqual([]);
    } finally {
      rmSync(link);
    }
  });

  test('空仓库的根层可以直接请求，且不显示 `.git`', async () => {
    const bare = mkdtempSync(join(tmpdir(), 'difftab-bare-'));
    execFileSync('git', ['init', '--quiet', '--initial-branch=main'], { cwd: bare });
    try {
      expect((await readTree(bare, '')).entries).toEqual([]);
      expect((await readTree(bare, '.git')).entries).toEqual([]);
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });
});

describe('readFileContent', () => {
  test('普通文本文件给的是工作区那一份正文', async () => {
    expect(await readFileContent(root, 'src/app.ts')).toEqual({
      kind: 'text',
      content: 'export const app = 1;\n',
    });
  });

  test('被忽略的文件照样读得到——树上点得到，就得看得到', async () => {
    expect(await readFileContent(root, '.env')).toEqual({ kind: 'text', content: 'SECRET=1\n' });
  });

  test('二进制走 NUL 字节探测，不返回正文', async () => {
    expect(await readFileContent(root, 'logo.bin')).toEqual({ kind: 'binary' });
  });

  test.skipIf(WINDOWS)('符号链接给的是**目标字符串**，不是目标内容', async () => {
    const payload = await readFileContent(root, 'link-to-outside');
    expect(payload.kind).toBe('symlink');
    expect(JSON.stringify(payload)).not.toContain(OUTSIDE_SECRET);
  });

  test('.md / .markdown 的正文另带 `markdown: true`，扩展名不分大小写；别的文本不带', async () => {
    for (const path of ['notes.md', 'GUIDE.MD', 'docs.markdown']) {
      writeFileSync(join(root, path), '# Title\n');
      expect(await readFileContent(root, path)).toEqual({
        kind: 'text',
        content: '# Title\n',
        markdown: true,
      });
    }
    expect(await readFileContent(root, 'src/app.ts')).not.toHaveProperty('markdown');
  });

  test('超过体积上限只报大小，不读进内存', async () => {
    writeFileSync(join(root, 'huge.bin'), Buffer.alloc(6 * 1024 * 1024, 0x61));
    const payload = await readFileContent(root, 'huge.bin');
    expect(payload).toEqual({ kind: 'too-large', size: 6 * 1024 * 1024, reason: 'size' });
  });

  test('体积没超、行数超了——`reason` 区分的就是这条路径', async () => {
    writeFileSync(join(root, 'many-lines.txt'), 'x\n'.repeat(50_001));
    const payload = await readFileContent(root, 'many-lines.txt');
    expect(payload.kind === 'too-large' && payload.reason).toBe('lines');
  });

  test('路径穿越与不存在的文件各自被挡下', async () => {
    for (const bad of ['../outside-secret.txt', '/etc/passwd', 'a\0b']) {
      await expect(readFileContent(root, bad)).rejects.toBeInstanceOf(WorktreeError);
    }
    await expect(readFileContent(root, 'nope.txt')).rejects.toThrow(/no longer exists/);
  });

  test.skipIf(WINDOWS)('中间段是符号链接同样走不出去——`lstat` 只保护最后一段', async () => {
    await expect(readFileContent(root, 'linkdir/secret.txt')).rejects.toBeInstanceOf(WorktreeError);
    expect((await readFileContent(root, 'linkdir')).kind).toBe('symlink');
  });
});
