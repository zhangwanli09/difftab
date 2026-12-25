#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..');
const entry = join(repoRoot, 'bin', 'difftab.js');

const BUDGET_MS = 300;
const RUNS = 7;
const READY_PATTERN = /^http:\/\/127\.0\.0\.1:\d+\//;
const HANG_TIMEOUT_MS = BUDGET_MS * 20;

if (!existsSync(join(repoRoot, 'dist', 'server', 'main.js'))) {
  console.error('bench:startup: 找不到 dist/server/main.js。先跑 `pnpm build`。');
  process.exit(1);
}

function measureOnce(cwd) {
  return new Promise((resolvePromise, rejectPromise) => {
    const started = process.hrtime.bigint();
    const child = spawn(process.execPath, [entry], {
      cwd,
      env: { ...process.env, DIFFTAB_NO_OPEN: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let buffer = '';
    let stderr = '';
    let elapsed = null;
    let error = null;

    const settle = (err) => {
      if (elapsed !== null || error !== null) return;
      if (err) error = err;
      else elapsed = Number(process.hrtime.bigint() - started) / 1e6;
      clearTimeout(timer);
      child.kill();
    };

    const timer = setTimeout(() => {
      settle(
        new Error(`等待 ready 行超过 ${HANG_TIMEOUT_MS}ms。\nstdout: ${buffer}\nstderr: ${stderr}`),
      );
    }, HANG_TIMEOUT_MS);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      for (const line of buffer.split('\n')) {
        if (READY_PATTERN.test(line.trim())) {
          settle(null);
          return;
        }
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (elapsed !== null) resolvePromise(elapsed);
      else
        rejectPromise(
          error ??
            new Error(
              `进程以 ${code} 退出但未打印 ready 行。\nstdout: ${buffer}\nstderr: ${stderr}`,
            ),
        );
    });
    child.on('error', rejectPromise);
  });
}

const cwd = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
const samples = [];

await measureOnce(cwd);
for (let i = 0; i < RUNS; i += 1) {
  samples.push(await measureOnce(cwd));
}

samples.sort((a, b) => a - b);
const median = samples[Math.floor(samples.length / 2)];
const fmt = (n) => `${n.toFixed(1)}ms`;

console.log(`bench:startup  仓库 ${cwd}`);
console.log(`  样本（${RUNS} 次）：${samples.map(fmt).join('  ')}`);
console.log(`  中位数 ${fmt(median)} / 门禁 ${BUDGET_MS}ms  最快 ${fmt(samples[0])}`);

if (median > BUDGET_MS) {
  console.error(`\nbench:startup: 冷启动中位数 ${fmt(median)} 超出 ${BUDGET_MS}ms 门禁。`);
  process.exit(1);
}
