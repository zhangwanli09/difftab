import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import vitestConfig from '../../../vitest.config.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const unitRoot = join(repoRoot, 'test', 'unit');

const rel = (absolute: string) => relative(repoRoot, absolute).split(sep).join('/');

function globToRegExp(glob: string): RegExp {
  let source = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob.charAt(i);
    if (char === '*') {
      if (glob.charAt(i + 1) === '*' && glob.charAt(i + 2) === '/') {
        source += '(?:[^/]+/)*';
        i += 2;
      } else if (glob.charAt(i + 1) === '*') {
        source += '.*';
        i += 1;
      } else {
        source += '[^/]*';
      }
    } else if (char === '{') {
      const close = glob.indexOf('}', i);
      const alts = glob.slice(i + 1, close).split(',');
      source += `(?:${alts.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`;
      i = close;
    } else {
      source += char.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`);
}

function includePatterns(): string[] {
  const projects: unknown[] = vitestConfig.test?.projects ?? [];
  return projects.flatMap((project) => {
    if (typeof project !== 'object' || project === null || !('test' in project)) {
      throw new Error(`vitest.config.ts 出现了本断言不认识的 project 形态：${String(project)}`);
    }
    const include = (project as { test?: { include?: string[] } }).test?.include;
    return include ?? [];
  });
}

it('test/unit 下的每个用例文件都落在某个 vitest project 的 include 里', () => {
  const patterns = includePatterns();
  const matchers = patterns.map(globToRegExp);

  const files = readdirSync(unitRoot, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.test\.tsx?$/.test(entry.name))
    .map((entry) => rel(join(entry.parentPath, entry.name)));

  expect(patterns.length).toBeGreaterThan(0);
  expect(files.length).toBeGreaterThan(5);
  expect(files).toContain(rel(fileURLToPath(import.meta.url)));

  const orphans = files.filter((file) => !matchers.some((re) => re.test(file)));
  expect(
    orphans,
    `这些用例文件不匹配 vitest.config.ts 里任何一条 include，永远不会被跑：` +
      `${orphans.join(', ')}。现有 include：${patterns.join(', ')}。` +
      '要么挪进已覆盖的目录、要么在 vitest.config.ts 里给它补一个 project',
  ).toEqual([]);
});
