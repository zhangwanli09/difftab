import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

const ci = readFileSync(
  new URL('../../../.github/workflows/ci.yml', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');
const release = readFileSync(
  new URL('../../../.github/workflows/release.yml', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');
const { plan } = createRequire(import.meta.url)('../../../scripts/ci-plan.mjs');

it('只豁免明确的维护文档，混合改动合并检查', () => {
  expect(plan('pull_request', ['docs/design/build.md', 'AGENTS.md'])).toMatchObject({
    product: false,
    pack: false,
    site: false,
  });
  for (const path of ['README.md', 'README.zh-CN.md', 'LICENSE']) {
    expect(plan('push', [path], () => true)).toMatchObject({
      pack: true,
      site: false,
      product: false,
    });
    expect(plan('push', [path, 'site/index.html', 'assets/mark.svg'], () => true)).toMatchObject({
      pack: true,
      site: true,
      product: false,
    });
  }
  expect(plan('pull_request', ['vercel.json'])).toMatchObject({
    site: true,
    pack: false,
    product: false,
  });
  for (const paths of [
    [],
    ['docs/a.js'],
    ['docs/a.md', 'src/a.ts'],
    ['README.md', 'unknown'],
    ['.github/workflows/ci.yml'],
  ]) {
    expect(plan('push', paths).product).toBe(true);
  }
});

it('普通推送只有在前一提交检查成功时才允许裁剪', () => {
  expect(plan('push', ['docs/a.md'], () => false).product).toBe(true);
  expect(plan('push', ['docs/a.md'], () => true).product).toBe(false);
  const unexpected = () => {
    throw new Error('不应查询上次运行');
  };
  expect(plan('pull_request', ['docs/a.md'], unexpected).product).toBe(false);
  expect(plan('push', ['src/a'], unexpected).product).toBe(true);
});

it('PR 精简矩阵，main、手动触发和发布覆盖三平台双版本', () => {
  const pr = [
    { os: 'ubuntu-latest', node: '22.0.x' },
    { os: 'ubuntu-latest', node: '26' },
    { os: 'windows-latest', node: '22.0.x' },
  ];
  expect(plan('pull_request', ['src/a']).matrix).toEqual(pr);
  for (const mode of ['push', 'workflow_dispatch', 'release']) {
    const result = plan(mode, [mode === 'push' ? 'src/a' : 'docs/a.md']);
    expect(result.product).toBe(true);
    expect(result.matrix).toEqual([
      ...pr,
      { os: 'windows-latest', node: '26' },
      { os: 'macos-latest', node: '22.0.x' },
    ]);
  }
  const matrix = ci.split('  matrix:\n    name:')[1]?.split('  inotify-quota:')[0];
  expect(matrix).toMatch(
    /runner.os == 'macOS'[\s\S]+node-version: 26[\s\S]+bash scripts\/ci-smoke.sh/,
  );
});

it('只有发布和推送指向同一提交时才省略推送检查', () => {
  const main = release.split('  main-ci:\n')[1]?.split('  gates:')[0];
  expect(main).toContain(
    "!cancelled() && (needs.release-please.outputs.release_created != 'true' || needs.release-please.outputs.sha != github.sha)",
  );
});

it('同一次运行中的发布和推送检查隔离并发组与产物', () => {
  expect(ci).toMatch(/group: ci-.*inputs.release/);
  const artifacts = ci.match(/name: dist-.*inputs.release.*/g);
  expect(artifacts).toHaveLength(3);
  expect(new Set(artifacts).size).toBe(1);
});

it('发布门禁固定使用发布 SHA 和完整模式，发布依赖门禁成功', () => {
  const gates = release.split('  gates:\n')[1]?.split('  publish:')[0];
  expect(gates).toMatch(/ref: \$\{\{ needs.release-please.outputs.sha \}\}/);
  expect(gates).toContain('release: true');
  expect(ci).toContain("inputs.release && 'release' || github.event_name");
  expect(release).toContain('needs: [release-please, gates]');
});

it('汇总只接受计划内跳过，拒绝失败、取消和缺失结果', () => {
  const script = ci.split('  passed:\n')[1]?.split('run: |\n')[1];
  expect(ci.split('  passed:\n')[1]).toContain('shell: node {0}');
  expect(script).toBeDefined();
  function passes(product: string, matrix: string, quota: string, build = 'success') {
    return (
      spawnSync(process.execPath, ['-e', script ?? 'process.exit(1)'], {
        env: { ...process.env, PRODUCT: product, MATRIX: matrix, QUOTA: quota, BUILD: build },
      }).status === 0
    );
  }
  expect(passes('true', 'success', 'success')).toBe(true);
  expect(passes('false', 'skipped', 'skipped')).toBe(true);
  expect(passes('', 'skipped', 'skipped')).toBe(false);
  for (const result of ['skipped', 'failure', 'cancelled', '']) {
    expect(passes('true', result, 'success')).toBe(false);
    expect(passes('true', 'success', result)).toBe(false);
    expect(passes('false', 'skipped', 'skipped', result)).toBe(false);
  }
});
