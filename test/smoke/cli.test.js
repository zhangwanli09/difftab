import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { makeFixtures } from '../fixtures/make.mjs';
import { BIN, cleanupOnExit, expectStartupRefusal, REPO_ROOT } from './helpers.js';

const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));

const MIN_VERSION = /(\d+\.\d+\.\d+)/.exec(manifest.engines.node)?.[1];

test('CLI 在当前 Node 上正常启动并退出 0，且报的版本就是 package.json 的版本', () => {
  const r = spawnSync(process.execPath, [BIN, '--version'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `stderr: ${r.stderr}`);

  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  assert.equal(r.stdout.trim(), `difftab ${manifest.version}`);
});

test('版本守卫：低于下限时打印友好提示并以非 0 退出，而不是 SyntaxError', () => {
  assert.ok(MIN_VERSION, `engines.node 里读不出下限版本：${manifest.engines?.node}`);
  const belowFloor = `${Number(MIN_VERSION.split('.')[0]) - 1}.19.0`;

  const spoof = [
    `Object.defineProperty(process.versions, 'node', { value: ${JSON.stringify(belowFloor)} });`,
    `await import(${JSON.stringify(pathToFileURL(BIN).href)});`,
  ].join('\n');

  const r = spawnSync(process.execPath, ['--input-type=module', '-e', spoof], {
    encoding: 'utf8',
  });

  assert.equal(r.status, 1, `期望以 1 退出；stdout: ${r.stdout} stderr: ${r.stderr}`);
  assert.match(
    r.stderr,
    new RegExp(`requires Node\\.js ${MIN_VERSION.replace(/\./g, '\\.')} or newer`),
  );
  assert.doesNotMatch(r.stderr, /SyntaxError/);
  assert.equal(r.stdout, '');
});

test('后端产物只 import 标准库——dependencies 为空这条在产物侧的对应断言', () => {
  const source = readFileSync(join(REPO_ROOT, 'dist', 'server', 'main.js'), 'utf8');

  const specifiers = [
    ...source.matchAll(/\bfrom\s*["']([^"']+)["']/g),
    ...source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g),
    ...source.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g),
  ].map((m) => m[1]);

  assert.ok(specifiers.length > 0, '一个 import 都没扫到，正则多半失配了——这条断言等于没跑');

  const external = specifiers.filter((s) => !s.startsWith('node:'));
  assert.deepEqual(
    external,
    [],
    `dist/server/main.js 引用了非标准库模块：${external.join(', ')}。后端只用标准库（AGENTS.md 红线）`,
  );
});

let workdir;
cleanupOnExit(() => workdir);

test('bare 仓库：一句话说清没有工作区，而不是 Node 异常栈', () => {
  workdir = mkdtempSync(join(tmpdir(), 'difftab-bare-'));
  const repos = makeFixtures(join(workdir, 'repos'), ['bare']);

  assert.match(expectStartupRefusal(assert, repos.bare), /bare repository/);
});

function codeLines(source) {
  return source
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return !(trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*'));
    })
    .join('\n');
}

test('bin/difftab.js 退出前的报错一律 writeSync(2, …)', () => {
  assert.doesNotMatch(
    codeLines(readFileSync(BIN, 'utf8')),
    /process\.stderr\.write|console\.error/,
    'bin/difftab.js 出现了 process.stderr.write / console.error——退出前的报错必须走 writeSync(2, …)',
  );
});

test('bin/difftab.js 保持保守语法：不含守卫之后才安全的语法', () => {
  const source = codeLines(readFileSync(BIN, 'utf8'));
  const forbidden = [
    [/\?\./, '可选链 ?.'],
    [/\?\?/, '空值合并 ??'],
    [/^\s*await\s/m, '顶层 await'],
    [/#[A-Za-z_]/, 'class 私有字段 #x'],
    [/\|\|=|&&=/, '逻辑赋值 ||= / &&='],
  ];
  for (const [pattern, name] of forbidden) {
    assert.equal(pattern.test(source), false, `bin/difftab.js 出现了${name}`);
  }
});
