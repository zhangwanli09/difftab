#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..');
const binPath = join(repoRoot, 'bin', 'difftab.js');
const distDir = join(repoRoot, 'dist');

const GUARD_MARKER = 'difftab: requires Node.js ';

const hash = (buf) => createHash('sha256').update(buf).digest('hex');

function readGitMode(args, what) {
  const r = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  if (r.status !== 0 || typeof r.stdout !== 'string' || r.stdout.trim() === '') {
    const why = [r.error?.message, (r.stderr ?? '').trim()].filter(Boolean).join('\n');
    console.error(
      `check-bin-untouched: 读不到 bin/difftab.js 的 ${what} 记录(git exit ${r.status})。` +
        (why ? `\n${why}` : ''),
    );
    process.exit(1);
  }
  return r.stdout.trim().split(/\s+/)[0];
}

function assertExecutableBit() {
  const headMode = readGitMode(['ls-tree', 'HEAD', '--', 'bin/difftab.js'], 'HEAD');
  const indexMode = readGitMode(['ls-files', '-s', '--', 'bin/difftab.js'], 'index');

  if (headMode === '100755' && indexMode === '100755') {
    console.log('PASS  bin/difftab.js 以 100755 入库（HEAD 与 index 两侧一致）');
    return;
  }

  const staged = headMode !== '100755' && indexMode === '100755';
  console.error(
    `FAIL bin/difftab.js 缺可执行位(HEAD=${headMode} / index=${indexMode})。\n` +
      '      在本仓库目录里跑 `npx difftab` 时，npm 会 chmod 工作区里的这个文件，\n' +
      '      于是冒出一个内容零差异的变更；把它 discard 掉，下一次执行就是 Permission denied。\n' +
      (staged
        ? '      可执行位只到了暂存区——提交之后 clone 下来的人才拿得到，所以这里仍然红。'
        : '      修法：chmod +x bin/difftab.js && git update-index --chmod=+x bin/difftab.js'),
  );
  process.exit(1);
}

assertExecutableBit();

const before = readFileSync(binPath);
if (!before.includes(GUARD_MARKER)) {
  console.error(
    `check-bin-untouched: bin/difftab.js 里找不到守卫特征串 "${GUARD_MARKER}"。\n` +
      '文案改了就把本脚本的 GUARD_MARKER 一并改掉——否则第 3 项断言会静默失效。',
  );
  process.exit(1);
}

const build = spawnSync('pnpm', ['run', 'build'], {
  cwd: repoRoot,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (build.status !== 0) {
  console.error('check-bin-untouched: 构建失败。');
  process.exit(1);
}

const after = readFileSync(binPath);
if (hash(before) !== hash(after)) {
  console.error('FAIL 构建改动了 bin/difftab.js——它进了构建管线，版本守卫已不可信。');
  process.exit(1);
}
console.log('PASS  构建前后 bin/difftab.js 逐字节一致');

const leaked = readdirSync(distDir, { withFileTypes: true, recursive: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
  .filter((f) => readFileSync(f, 'utf8').includes(GUARD_MARKER));

if (leaked.length > 0) {
  console.error(
    `FAIL  守卫代码出现在构建产物里：${leaked.map((f) => relative(repoRoot, f)).join(', ')}\n` +
      '      说明 bin/difftab.js 被当作了打包入口或被合并进主模块。',
  );
  process.exit(1);
}
console.log('PASS  守卫代码未出现在 dist/ 的任何产物中');
