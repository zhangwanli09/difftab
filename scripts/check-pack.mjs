#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..');

const MUST_BE_EMPTY = ['dependencies', 'optionalDependencies', 'peerDependencies'];

const ALLOWED = [
  { label: 'bin/', test: (p) => p.startsWith('bin/') },
  { label: 'dist/', test: (p) => p.startsWith('dist/') },
  { label: 'README', test: (p) => /^README((\.[a-z]{2}(-[a-z]{2,4})?)?\.md)?$/i.test(p) },
  { label: 'LICENSE', test: (p) => /^LICEN[CS]E(\.md|\.txt)?$/i.test(p) },
  { label: 'package.json', test: (p) => p === 'package.json' },
];

const r = spawnSync('pnpm', ['pack', '--dry-run', '--json'], {
  cwd: repoRoot,
  encoding: 'utf8',
  shell: process.platform === 'win32',
});

if (r.status !== 0) {
  console.error(`check-pack: pnpm pack 失败(exit ${r.status})。\n${r.stderr}`);
  process.exit(1);
}

const start = r.stdout.indexOf('{');
const end = r.stdout.lastIndexOf('}');
if (start === -1 || end === -1) {
  console.error(`check-pack: 无法从输出里解析出 JSON。\n${r.stdout}`);
  process.exit(1);
}

let report;
try {
  report = JSON.parse(r.stdout.slice(start, end + 1));
} catch (err) {
  console.error(`check-pack: JSON 解析失败：${err.message}\n${r.stdout}`);
  process.exit(1);
}

const files = Array.isArray(report.files) ? report.files.map((f) => f.path) : [];
if (files.length === 0 || files.some((p) => typeof p !== 'string')) {
  console.error(
    `check-pack: 无法从 pnpm pack 的输出里读出文件清单（期望 files: [{ path }]）。原始输出：\n${r.stdout}`,
  );
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const nonEmptyDeps = MUST_BE_EMPTY.map((field) => [
  field,
  Object.keys(manifest[field] ?? {}),
]).filter(([, names]) => names.length > 0);

const unexpected = files.filter((p) => !ALLOWED.some((rule) => rule.test(p)));
const missing = ALLOWED.filter((rule) => !files.some((p) => rule.test(p))).map((r2) => r2.label);

console.log(`check-pack: ${files.length} 个文件`);
for (const p of files.slice().sort()) console.log(`  ${p}`);

let failed = false;
if (unexpected.length > 0) {
  console.error(`\nFAIL  白名单外的文件：${unexpected.join(', ')}`);
  failed = true;
}
if (missing.length > 0) {
  console.error(`\nFAIL  缺少应当发布的内容：${missing.join(', ')}`);
  failed = true;
}
if (nonEmptyDeps.length > 0) {
  for (const [field, names] of nonEmptyDeps) {
    console.error(`\nFAIL  ${field} 非空：${names.join(', ')}`);
  }
  console.error('后端只用标准库、dependencies 保持为空（AGENTS.md 红线）');
  failed = true;
} else {
  console.log(`PASS  ${MUST_BE_EMPTY.join(' / ')} 均为空`);
}
if (!failed) {
  console.log('\nPASS 发布产物内容干净');
}

process.exit(failed ? 1 : 0);
