#!/usr/bin/env node

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const repoRoot = resolve(import.meta.dirname, '..');
const webDir = join(repoRoot, 'dist', 'web');

const JS_HINT = '第一刀砍 hljs 语言清单。';
const CSS_HINT =
  '先看 dist/web/app.css 多出了哪一整片（Tailwind 默认主题、shadow / ring 那套变量）。';

const BUDGETS = [
  { name: '前端 JS（明文）', match: /\.js$/, metric: 'plain', limit: 350 * 1024, hint: JS_HINT },
  { name: '前端 JS（gzip）', match: /\.js$/, metric: 'gzip', limit: 120 * 1024, hint: JS_HINT },
  { name: '前端 CSS（明文）', match: /\.css$/, metric: 'plain', limit: 64 * 1024, hint: CSS_HINT },
  { name: '前端 CSS（gzip）', match: /\.css$/, metric: 'gzip', limit: null },
];

const needsGzip = (path) => BUDGETS.some((b) => b.metric === 'gzip' && b.match.test(path));

function collect(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true, recursive: true });
  } catch {
    console.error(`size: 找不到构建产物目录 ${dir}。先跑 \`pnpm build\`。`);
    process.exit(1);
  }
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const full = join(entry.parentPath, entry.name);
      const path = relative(repoRoot, full);
      const buf = readFileSync(full);
      return { path, plain: buf.length, gzip: needsGzip(path) ? gzipSync(buf).length : 0 };
    });
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

const files = collect(webDir);
const results = BUDGETS.map((budget) => {
  const matched = files.filter((f) => budget.match.test(f.path));
  const actual = matched.reduce((sum, f) => sum + f[budget.metric], 0);
  const ok = budget.limit === null || actual <= budget.limit;
  return { ...budget, actual, files: matched.map((f) => f.path), ok };
});

if (process.argv.includes('--json')) {
  console.log(
    JSON.stringify(
      results.map((r) => ({
        name: r.name,
        actualBytes: r.actual,
        actualKB: Number((r.actual / 1024).toFixed(1)),
        limitKB: r.limit === null ? null : r.limit / 1024,
        files: r.files,
        ok: r.ok,
      })),
      null,
      2,
    ),
  );
} else {
  for (const r of results) {
    const mark = r.limit === null ? 'INFO' : r.ok ? 'PASS' : 'FAIL';
    const budget = r.limit === null ? '' : ` / 门禁 ${kb(r.limit)}`;
    console.log(
      `${mark}  ${r.name.padEnd(20)} ${kb(r.actual).padStart(10)}${budget}  ${r.files.join(', ')}`,
    );
  }
}

const failed = results.filter((r) => !r.ok);
if (failed.length > 0) {
  const hints = [...new Set(failed.map((r) => r.hint))];
  console.error(`\nsize: 超出体积门禁。\n${hints.join('\n')}`);
  process.exit(1);
}
