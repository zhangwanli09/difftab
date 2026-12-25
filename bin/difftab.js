#!/usr/bin/env node

// 旧版 Node 也要能解析版本守卫，主模块只在检查通过后动态加载。
import { writeSync } from 'node:fs';

function writeStderr(message) {
  try {
    writeSync(2, message);
  } catch (_cause) {}
}

const MIN_MAJOR = 22;
const MIN_VERSION = `${MIN_MAJOR}.0.0`;

const raw = process.versions.node;
const major = parseInt(raw.split('.')[0], 10);

if (!(major >= MIN_MAJOR)) {
  writeStderr(
    'difftab: requires Node.js ' +
      MIN_VERSION +
      ' or newer, but this is v' +
      raw +
      '.\n' +
      'Please upgrade Node.js and try again: https://nodejs.org/\n',
  );
  process.exit(1);
}

import('../dist/server/main.js')
  .then((mod) => mod.main(process.argv.slice(2)))
  .catch((err) => {
    const detail = err && err.stack ? err.stack : String(err);
    writeStderr(`difftab: failed to start.\n${detail}\n`);
    process.exit(1);
  });
