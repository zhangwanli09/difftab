import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectTier } from '../../../src/server/watch/tier.ts';

const repoRoot = new URL('../../../', import.meta.url);

const JOBS = [
  { file: '.github/workflows/ci.yml', job: 'build' },
  { file: '.github/workflows/ci.yml', job: 'inotify-quota' },
  { file: '.github/workflows/release.yml', job: 'publish' },
] as const;

function jobSection(workflow: string, job: string): string {
  const lines = workflow.split(/\r?\n/);
  const jobsAt = lines.indexOf('jobs:');
  if (jobsAt === -1) throw new Error('workflow 里找不到顶层的 jobs:');
  const start = lines.findIndex((line, i) => i > jobsAt && line === `  ${job}:`);
  if (start === -1) throw new Error(`找不到作业 ${job}——改了作业键的话这里的 JOBS 跟着改`);
  const next = lines.findIndex((line, i) => i > start && /^ {0,2}[\w-]+:/.test(line));
  return lines.slice(start, next === -1 ? undefined : next).join('\n');
}

function nodeVersionOf(file: string, job: string): string {
  const section = jobSection(readFileSync(new URL(file, repoRoot), 'utf8'), job);
  const values = [...section.matchAll(/^\s+node-version:\s*(.+?)\s*(?:\s#.*)?$/gm)].map((m) =>
    String(m[1]).replace(/^(['"])(.*)\1$/, '$2'),
  );
  if (values.length !== 1) {
    throw new Error(`${file} 的 ${job} 作业里应恰好有一条 node-version，实际 ${values.length} 条`);
  }
  return String(values[0]);
}

function lowestVersion(spec: string): string {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(spec);
  if (!m) throw new Error(`本断言不认识的 node-version 写法：${spec}`);
  return `${m[1]}.${m[2] ?? 0}.${m[3] ?? 0}`;
}

describe('构建用的 Node 版本', () => {
  it('build、inotify-quota、publish 三处是同一个字面量', () => {
    const found = JOBS.map(({ file, job }) => ({ file, job, version: nodeVersionOf(file, job) }));
    const listed = found
      .map(({ file, job, version }) => `${file} · ${job} = ${version}`)
      .join('；');
    expect(
      new Set(found.map(({ version }) => version)).size,
      `三处的 node-version 漂开了，要一起换：${listed}`,
    ).toBe(1);
  });

  it('这个版本在 Linux 上判到监听 A 档——否则 inotify-quota 打印 SKIP 后照样变绿', () => {
    const spec = nodeVersionOf('.github/workflows/ci.yml', 'inotify-quota');
    expect(detectTier(lowestVersion(spec), 'linux'), `node-version: ${spec}`).toBe('A');
    expect(detectTier(lowestVersion('24'), 'linux')).toBe('C');
  });
});
