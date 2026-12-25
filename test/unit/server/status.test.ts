import { describe, expect, test } from 'vitest';
import { parseStatus, STATUS_ARGS } from '../../../src/server/git/status.ts';

const z = (...records: string[]) => records.map((r) => `${r}\0`).join('');

describe('parseStatus', () => {
  test('重命名记录占两个 NUL 段，旧路径不能被当成下一条记录', () => {
    const raw = z(
      '# branch.oid 9f9500cb',
      '# branch.head main',
      '2 RM N... 100644 100644 100644 af8a489d af8a489d R100 src/kept-renamed.txt',
      'src/kept.txt',
      '1 A. N... 000000 100644 100644 00000000 2d155f2d src/rewritten-renamed.txt',
    );

    const { files } = parseStatus(raw);

    expect(files).toHaveLength(2);
    expect(files[0]).toEqual({
      path: 'src/kept-renamed.txt',
      oldPath: 'src/kept.txt',
      kind: 'tracked',
      staged: 'R',
      unstaged: 'M',
    });
    expect(files[1]?.path).toBe('src/rewritten-renamed.txt');
  });

  test('无上游时没有 `# branch.ab` 行——upstream 为 null，不是 0/0', () => {
    const raw = z('# branch.oid 277e9d6a', '# branch.head feature/no-upstream');
    expect(parseStatus(raw).branch).toEqual({
      head: 'feature/no-upstream',
      detached: false,
      upstream: null,
    });
  });

  test('有上游时解出名字与 ahead / behind', () => {
    const raw = z(
      '# branch.oid a6650872',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
    );
    expect(parseStatus(raw).branch.upstream).toEqual({ name: 'origin/main', ahead: 2, behind: 1 });
  });

  test('远端分支已删（gone）：只有 `# branch.upstream`、没有 `# branch.ab` → 仍为 null', () => {
    const raw = z('# branch.oid a6650872', '# branch.head main', '# branch.upstream origin/gone');
    expect(parseStatus(raw).branch.upstream).toBe(null);
  });

  test('detached HEAD 由字面量 `(detached)` 判定', () => {
    const raw = z('# branch.oid a6650872', '# branch.head (detached)');
    const { branch } = parseStatus(raw);
    expect(branch.detached).toBe(true);
    expect(branch.head).toBe('(detached)');
  });

  test('双状态位的四种组合各自落到 staged / unstaged', () => {
    const raw = z(
      '# branch.head main',
      '1 M. N... 100644 100644 100644 da0f8ed9 64c33da8 a.txt',
      '1 .M N... 100644 100644 100644 c9c6af7f c9c6af7f b.txt',
      '1 MM N... 100644 100644 100644 ae930457 eb51ac65 c.txt',
      '1 A. N... 000000 100644 100644 00000000 5e338b89 d.txt',
    );
    expect(parseStatus(raw).files.map((f) => [f.path, f.staged, f.unstaged])).toEqual([
      ['a.txt', 'M', '.'],
      ['b.txt', '.', 'M'],
      ['c.txt', 'M', 'M'],
      ['d.txt', 'A', '.'],
    ]);
  });

  test('路径里的空格不会把字段切错——段内是空格分隔，路径是最后一段的剩余全部', () => {
    const raw = z(
      '# branch.head main',
      '1 .M N... 100644 100644 100644 4cb29ea3 4cb29ea3 docs/she "said" it\'s 需求 文档.md',
      '? docs/未跟踪 文件.md',
    );
    const { files } = parseStatus(raw);
    expect(files[0]?.path).toBe('docs/she "said" it\'s 需求 文档.md');
    expect(files[1]).toEqual({
      path: 'docs/未跟踪 文件.md',
      kind: 'untracked',
      staged: '.',
      unstaged: '?',
    });
  });

  test('未合并记录(u)有 10 个前置字段，不按 1 的 8 个切', () => {
    const raw = z(
      '# branch.head main',
      '1 .M N... 100644 100644 100644 c9c6af7f c9c6af7f after.txt',
      'u UU N... 100644 100644 100644 100644 aaaa bbbb cccc conflict me.txt',
    );
    const { files } = parseStatus(raw);
    const conflict = files.find((f) => f.staged === 'U');
    expect(conflict?.path).toBe('conflict me.txt');
    expect(conflict?.unstaged).toBe('U');
  });

  test('`u` 记录一律带 conflicted,`DD` 这种两位都不是 U 的也不例外', () => {
    const raw = z(
      '# branch.head main',
      'u DD N... 100644 100644 100644 100644 aaaa bbbb cccc both-deleted.txt',
      'u AA N... 100644 100644 100644 100644 aaaa bbbb cccc both-added.txt',
      '1 .M N... 100644 100644 100644 c9c6af7f c9c6af7f plain.txt',
    );
    const { files } = parseStatus(raw);
    const conflicted = files.filter((f) => f.conflicted);
    expect(conflicted.map((f) => f.path)).toEqual(['both-deleted.txt', 'both-added.txt']);
    expect(files.find((f) => f.path === 'plain.txt')).not.toHaveProperty('conflicted');
  });

  test('`# branch.oid` 只收完整对象名：空仓库的 `(initial)` 与截短的都不进 oid', () => {
    const full = 'a'.repeat(40);
    expect(parseStatus(z(`# branch.oid ${full}`, '# branch.head main')).branch.oid).toBe(full);
    expect(
      parseStatus(z('# branch.oid (initial)', '# branch.head main')).branch,
    ).not.toHaveProperty('oid');
    expect(parseStatus(z('# branch.oid 9f9500cb', '# branch.head main')).branch).not.toHaveProperty(
      'oid',
    );
  });

  test('空输出不崩溃，分支退化为「无上游」', () => {
    expect(parseStatus('')).toEqual({
      branch: { head: '', detached: false, upstream: null },
      files: [],
    });
  });
});

test('主查询的参数逐字固定——S3b 的降级轮询要复用同一条', () => {
  expect([...STATUS_ARGS]).toEqual(['status', '--porcelain=v2', '--branch', '-uall', '-z']);
});
