import { expect, test } from 'vitest';
import { parseGitVersion } from '../../../src/server/git/repo.ts';

test('从 `git --version` 的各种发行版变体里取出主次版本号', () => {
  expect(parseGitVersion('git version 2.50.1 (Apple Git-155)\n')).toEqual({ major: 2, minor: 50 });
  expect(parseGitVersion('git version 2.11.0\n')).toEqual({ major: 2, minor: 11 });
  expect(parseGitVersion('git version 2.45.2.windows.1\n')).toEqual({ major: 2, minor: 45 });
});

test('取不到版本号时返回 null——由调用方决定「不确定就不拒绝」', () => {
  expect(parseGitVersion('')).toBe(null);
  expect(parseGitVersion('not a version string')).toBe(null);
});
