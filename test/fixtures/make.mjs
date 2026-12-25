#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

function fixtureEnv(destDir) {
  return {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(destDir, 'no-such-gitconfig'),
    GIT_AUTHOR_NAME: 'difftab Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'difftab Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00+0000',
    GIT_COMMITTER_DATE: '2026-01-01T00:00:00+0000',
  };
}

const WINDOWS = process.platform === 'win32';

export const OUTSIDE_SECRET = 'SHOULD-NEVER-APPEAR-IN-ANY-DIFF';

export const TRICKY_PATHS = [
  'docs/需求 文档.md',
  'docs/ドキュメント.md',
  'docs/🚀 rocket.md',
  "docs/it's fine.md",
  ...(WINDOWS ? [] : ['docs/she "said".md', 'docs/star*.md']),
];

export const ALL_REPOS = [
  'unicodePaths',
  'renames',
  'staged',
  'deletions',
  'noUpstream',
  'upstreamTracking',
  'empty',
  'manyFiles',
  'diffEdges',
  'detachedHead',
  'mergeConflict',
  'rebaseInProgress',
  'linkedWorktree',
  'submodule',
  'submoduleParent',
  'bare',
  'sha256Empty',
  'ignoredTree',
  'images',
  'history',
  'driverTraps',
];

function binaryBytes(seed) {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0x00, 0x01, 0x02, 0x00]),
    Buffer.from(seed, 'utf8'),
    Buffer.from([0x00]),
  ]);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    let c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export function tinyPng([r, g, b]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const scanline = Buffer.from([0, r, g, b]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(scanline)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export const PNG_RED = [255, 0, 0];
export const PNG_GREEN = [0, 255, 0];
export const PNG_BLUE = [0, 0, 255];

export const SVG_RED =
  '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4">\n<rect width="4" height="4" fill="red"/>\n</svg>\n';
export const SVG_BLUE = SVG_RED.replace('red', 'blue');

const OVER_SIZE_BYTES = 6 * 1024 * 1024;
const OVER_LINE_COUNT = 60_000;

export function makeFixtures(destDir, only) {
  const dest = resolve(destDir);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const env = fixtureEnv(dest);

  for (const name of only ?? []) {
    if (!ALL_REPOS.includes(name)) throw new Error(`未知的 fixture 仓库：${name}`);
  }
  const wanted = (name) => only === undefined || only.includes(name);

  const git = (cwd, ...args) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  const write = (cwd, relPath, content) => {
    const file = join(cwd, relPath);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };

  const lines = (count, render) =>
    `${Array.from({ length: count }, (_, i) => render(i)).join('\n')}\n`;

  const init = (name, ...extra) => {
    const cwd = join(dest, name);
    mkdirSync(cwd, { recursive: true });
    git(cwd, 'init', '--quiet', '--initial-branch=main', ...extra);
    git(cwd, 'config', 'core.autocrlf', 'false');
    return cwd;
  };

  const commit = (cwd, message) => {
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '--quiet', '--allow-empty', '-m', message);
  };

  const gitMayFail = (cwd, ...args) => {
    try {
      git(cwd, ...args);
    } catch {}
  };

  const expectPath = (cwd, segments, why) => {
    if (existsSync(join(cwd, ...segments))) return;
    throw new Error(`fixture ${cwd} 缺少 ${segments.join('/')}——${why}`);
  };

  const diverge = (cwd) => {
    write(cwd, 'conflict.txt', 'base\n');
    write(cwd, 'kept.txt', 'no conflict here\n');
    commit(cwd, 'base');
    git(cwd, 'checkout', '--quiet', '-b', 'side');
    write(cwd, 'conflict.txt', 'side\n');
    commit(cwd, 'side changes the line');
    git(cwd, 'checkout', '--quiet', 'main');
    write(cwd, 'conflict.txt', 'main\n');
    commit(cwd, 'main changes the same line');
  };

  const repos = {};

  if (wanted('unicodePaths')) {
    const cwd = init('unicode-paths');
    for (const path of TRICKY_PATHS) write(cwd, path, 'one\ntwo\nthree\n');
    if (!WINDOWS) write(cwd, 'docs/starlight.md', 'plain\n');
    commit(cwd, 'add files with tricky paths');
    for (const path of TRICKY_PATHS) write(cwd, path, 'one\ntwo modified\nthree\n');
    if (!WINDOWS) write(cwd, 'docs/starlight.md', 'MATCHED-BY-WILDCARD-NOT-BY-NAME\n');
    write(cwd, 'docs/未跟踪 文件.md', 'brand new\n');
    write(cwd, '未跟踪目录/a.md', 'nested one\n');
    write(cwd, '未跟踪目录/sub/b.md', 'nested two\n');
    repos.unicodePaths = cwd;
  }

  if (wanted('renames')) {
    const cwd = init('renames');
    write(
      cwd,
      'src/kept.txt',
      lines(20, (i) => `line ${i}`),
    );
    write(
      cwd,
      'src/rewritten.txt',
      lines(20, (i) => `old ${i}`),
    );
    write(
      cwd,
      'src/unpaired-a.txt',
      lines(20, (i) => `keep ${i}`),
    );
    commit(cwd, 'add files to rename');

    git(cwd, 'mv', 'src/kept.txt', 'src/kept-renamed.txt');
    write(
      cwd,
      'src/kept-renamed.txt',
      lines(20, (i) => (i === 3 ? 'line three, edited' : `line ${i}`)),
    );
    git(cwd, 'mv', 'src/rewritten.txt', 'src/rewritten-renamed.txt');
    write(
      cwd,
      'src/rewritten-renamed.txt',
      lines(20, (i) => `completely different content ${i}`),
    );
    git(cwd, 'add', '-A', 'src/rewritten-renamed.txt');

    git(cwd, 'mv', 'src/unpaired-a.txt', 'src/unpaired-z.txt');
    write(
      cwd,
      'src/unpaired-z.txt',
      lines(OVER_LINE_COUNT, (i) => `nothing alike ${i}`),
    );
    repos.renames = cwd;
  }

  if (wanted('staged')) {
    const cwd = init('staged');
    write(cwd, 'a.txt', 'a1\n');
    write(cwd, 'b.txt', 'b1\n');
    write(cwd, 'c.txt', 'c1\n');
    write(cwd, 'e.txt', 'e1\n');
    commit(cwd, 'add four files');

    write(cwd, 'a.txt', 'a1 staged\n');
    git(cwd, 'add', 'a.txt');
    write(cwd, 'b.txt', 'b1 unstaged\n');
    write(cwd, 'c.txt', 'c1 staged\n');
    git(cwd, 'add', 'c.txt');
    write(cwd, 'c.txt', 'c1 staged then changed again\n');
    write(cwd, 'd.txt', 'brand new, staged\n');
    git(cwd, 'add', 'd.txt');
    write(cwd, 'e.txt', 'e1 staged\n');
    git(cwd, 'add', 'e.txt');
    write(cwd, 'e.txt', 'e1\n');
    repos.staged = cwd;
  }

  if (wanted('deletions')) {
    const cwd = init('deletions');
    write(cwd, 'staged-deleted.txt', 'gone from the index\n');
    write(cwd, 'worktree-deleted.txt', 'gone from the worktree\n');
    write(cwd, 'kept.txt', 'still here\n');
    commit(cwd, 'add files to delete');

    git(cwd, 'rm', '--quiet', 'staged-deleted.txt');
    rmSync(join(cwd, 'worktree-deleted.txt'));

    if (!WINDOWS) {
      const outside = join(dest, 'outside-secret.txt');
      writeFileSync(outside, `${OUTSIDE_SECRET}\n`);
      symlinkSync(outside, join(cwd, 'link-to-outside'));
    }
    repos.deletions = cwd;
  }

  if (wanted('noUpstream')) {
    const cwd = init('no-upstream');
    write(cwd, 'readme.txt', 'hello\n');
    commit(cwd, 'initial');
    git(cwd, 'checkout', '--quiet', '-b', 'feature/no-upstream');
    write(cwd, 'readme.txt', 'hello there\n');
    repos.noUpstream = cwd;
  }

  if (wanted('upstreamTracking')) {
    const origin = init('upstream-origin');
    write(origin, 'shared.txt', 'v1\n');
    commit(origin, 'initial');

    const cwd = join(dest, 'upstream-tracking');
    git(dest, 'clone', '--quiet', origin, cwd);
    git(cwd, 'config', 'core.autocrlf', 'false');
    write(cwd, 'local.txt', 'local work\n');
    commit(cwd, 'local commit 1');
    write(cwd, 'local.txt', 'local work, more\n');
    commit(cwd, 'local commit 2');

    write(origin, 'shared.txt', 'v2\n');
    commit(origin, 'upstream moved');
    git(cwd, 'fetch', '--quiet', 'origin');
    write(cwd, 'local.txt', 'uncommitted tweak\n');
    repos.upstreamTracking = cwd;
  }

  if (wanted('empty')) {
    const cwd = init('empty');
    write(cwd, 'staged-before-first-commit.txt', 'no commits yet\n');
    git(cwd, 'add', 'staged-before-first-commit.txt');
    write(cwd, 'untracked.txt', 'also here\n');
    repos.empty = cwd;
  }

  if (wanted('manyFiles')) {
    const cwd = init('many-files');
    for (let i = 0; i < 320; i += 1) {
      write(cwd, `pkg/mod${String(i).padStart(3, '0')}.ts`, `export const value${i} = ${i};\n`);
    }
    commit(cwd, 'add 320 files');
    for (let i = 0; i < 320; i += 1) {
      write(cwd, `pkg/mod${String(i).padStart(3, '0')}.ts`, `export const value${i} = ${i + 1};\n`);
    }
    repos.manyFiles = cwd;
  }

  if (wanted('diffEdges')) {
    const cwd = init('diff-edges');
    write(cwd, 'assets/icon.bin', binaryBytes('v1'));
    write(cwd, 'huge.txt', 'small for now\n');
    write(cwd, 'wide.txt', 'small for now\n');
    const bulkyLine = 'x'.repeat(1023);
    write(
      cwd,
      'bulky.txt',
      lines(6 * 1024, (i) => (i === 3000 ? `${i}: before` : bulkyLine)),
    );
    commit(cwd, 'add a binary, two small files and one bulky file');

    write(
      cwd,
      'bulky.txt',
      lines(6 * 1024, (i) => (i === 3000 ? `${i}: after` : bulkyLine)),
    );

    write(cwd, 'assets/icon.bin', binaryBytes('v2 with different length'));

    write(cwd, 'huge.txt', `${'x'.repeat(OVER_SIZE_BYTES)}\n`);
    write(
      cwd,
      'wide.txt',
      lines(OVER_LINE_COUNT, (i) => `line ${i}`),
    );

    write(cwd, 'untracked.bin', binaryBytes('never committed'));
    write(cwd, 'untracked-huge.txt', `${'y'.repeat(OVER_SIZE_BYTES)}\n`);

    write(cwd, 'added-staged.txt', 'brand new line one\nbrand new line two\n');
    git(cwd, 'add', 'added-staged.txt');
    repos.diffEdges = cwd;
  }

  if (wanted('detachedHead')) {
    const cwd = init('detached-head');
    write(cwd, 'a.txt', 'one\n');
    commit(cwd, 'first');
    write(cwd, 'a.txt', 'two\n');
    commit(cwd, 'second');
    git(cwd, 'checkout', '--quiet', '--detach', 'HEAD~1');
    write(cwd, 'a.txt', 'edited while detached\n');
    write(cwd, 'untracked-while-detached.txt', 'brand new\n');
    repos.detachedHead = cwd;
  }

  if (wanted('mergeConflict')) {
    const cwd = init('merge-conflict');
    diverge(cwd);
    gitMayFail(cwd, 'merge', 'side');
    expectPath(cwd, ['.git', 'MERGE_HEAD'], 'git merge 没有停在冲突上，这个 fixture 就是空的');
    repos.mergeConflict = cwd;
  }

  if (wanted('rebaseInProgress')) {
    const cwd = init('rebase-in-progress');
    diverge(cwd);
    gitMayFail(cwd, 'rebase', 'side');
    expectPath(cwd, ['.git', 'rebase-merge'], 'git rebase 没有停在冲突上，这个 fixture 就是空的');
    repos.rebaseInProgress = cwd;
  }

  if (wanted('linkedWorktree')) {
    const main = init('worktree-main');
    write(main, 'shared.txt', 'v1\n');
    commit(main, 'initial');
    const cwd = join(dest, 'worktree-linked');
    git(main, 'worktree', 'add', '--quiet', '-b', 'wt', cwd);
    write(cwd, 'shared.txt', 'changed in the linked worktree\n');
    write(cwd, 'only-here.txt', 'brand new\n');
    repos.linkedWorktree = cwd;
  }

  if (wanted('submodule') || wanted('submoduleParent')) {
    const child = init('submodule-child');
    write(child, 'child.txt', 'c1\n');
    commit(child, 'child initial');

    const parent = init('submodule-parent');
    write(parent, 'parent.txt', 'p1\n');
    commit(parent, 'parent initial');
    const url = '../submodule-child';
    git(
      parent,
      '-c',
      'protocol.file.allow=always',
      'submodule',
      'add',
      '--quiet',
      url,
      'vendor/child',
    );
    commit(parent, 'add the submodule');

    const cwd = join(parent, 'vendor', 'child');
    write(cwd, 'child.txt', 'changed inside the submodule\n');
    write(cwd, 'untracked-in-submodule.txt', 'brand new\n');
    repos.submodule = cwd;
    repos.submoduleParent = parent;
  }

  if (wanted('bare')) {
    repos.bare = init('bare.git', '--bare');
  }

  if (wanted('sha256Empty')) {
    const cwd = init('sha256-empty', '--object-format=sha256');
    write(cwd, 'staged-before-first-commit.txt', 'no commits yet, and sha-256 at that\n');
    git(cwd, 'add', 'staged-before-first-commit.txt');
    repos.sha256Empty = cwd;
  }

  if (wanted('ignoredTree')) {
    const cwd = init('ignored-tree');
    write(cwd, '.gitignore', 'vendor/\n.env\n*.log\nig/\n*.o\n');
    write(cwd, 'src/app.ts', 'export const app = 1;\n');
    write(cwd, 'README.md', '# ignored-tree\n');
    commit(cwd, 'initial');

    write(cwd, '.env', 'SECRET=1\n');
    write(cwd, 'src/app.log', 'noise\n');
    write(cwd, 'vendor/a.js', 'module.exports = 1;\n');
    write(cwd, 'vendor/nested/b.js', 'module.exports = 2;\n');
    write(cwd, 'vendor/nested/deeper/c.js', 'module.exports = 3;\n');
    write(cwd, 'src/new.ts', 'export const fresh = true;\n');
    write(cwd, 'fresh/deep/u.ts', 'export const u = 1;\n');
    write(cwd, 'fresh/deep/deeper/v.ts', 'export const v = 1;\n');
    write(cwd, 'untracked/keep.ts', 'export const keep = 1;\n');
    write(cwd, 'untracked/ig/hidden.ts', 'export const hidden = 1;\n');
    write(cwd, 'glob-build/objects/main.o', 'object\n');
    write(cwd, 'glob-build/objects/other.o', 'object\n');
    for (const dir of [
      'empty',
      'glob-build/empty',
      'src/empty-only/leaf',
      'src/ig',
      'untracked/mixed/ig',
      'untracked/mixed/visible',
    ]) {
      mkdirSync(join(cwd, dir), { recursive: true });
    }
    writeFileSync(join(cwd, 'logo.bin'), binaryBytes('logo'));
    if (!WINDOWS) {
      const outside = join(dest, 'outside-secret.txt');
      writeFileSync(outside, `${OUTSIDE_SECRET}\n`);
      symlinkSync(outside, join(cwd, 'link-to-outside'));
      const outsideDir = join(dest, 'outside-dir');
      mkdirSync(outsideDir, { recursive: true });
      writeFileSync(join(outsideDir, 'secret.txt'), `${OUTSIDE_SECRET}\n`);
      symlinkSync(outsideDir, join(cwd, 'linkdir'));
    }
    repos.ignoredTree = cwd;
  }

  if (wanted('images')) {
    const cwd = init('images');
    write(cwd, 'README.md', '# images\n');
    write(cwd, 'img/a.png', tinyPng(PNG_RED));
    write(cwd, 'img/gone.png', tinyPng(PNG_GREEN));
    write(cwd, 'img/old.png', tinyPng(PNG_BLUE));
    write(cwd, 'blob.bin', binaryBytes('v1'));
    write(cwd, 'fake.png', 'not really a png\n');
    write(cwd, 'img/logo.svg', SVG_RED);
    write(cwd, 'binary.svg', Buffer.from('<svg>\0</svg>\n'));
    commit(cwd, 'add images');

    write(cwd, 'img/a.png', tinyPng(PNG_BLUE));
    rmSync(join(cwd, 'img/gone.png'));
    git(cwd, 'mv', 'img/old.png', 'img/moved.png');
    write(cwd, 'new.png', tinyPng(PNG_GREEN));
    write(cwd, 'blob.bin', binaryBytes('v2 with different length'));
    write(cwd, 'fake.png', 'still not a png\n');
    write(cwd, 'img/logo.svg', SVG_BLUE);
    write(cwd, 'new.svg', SVG_RED);
    write(cwd, 'binary.svg', Buffer.from('<svg>\0\0</svg>\n'));
    repos.images = cwd;
  }

  if (wanted('history')) {
    const cwd = init('history');
    let tick = 0;
    const atNextTick = (...args) => {
      tick += 1;
      const date = new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString();
      execFileSync('git', args, {
        cwd,
        env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    };
    const commitAt = (message) => {
      git(cwd, 'add', '-A');
      atNextTick('commit', '--quiet', '--allow-empty', '-m', message);
    };
    write(cwd, 'README.md', '# history\n');
    write(
      cwd,
      'src/a.txt',
      lines(10, (i) => `line ${i}`),
    );
    write(cwd, 'img/p.png', tinyPng(PNG_RED));
    commitAt('root commit');

    write(
      cwd,
      'src/a.txt',
      lines(10, (i) => (i === 3 ? 'changed' : `line ${i}`)),
    );
    commitAt('edit a');

    git(cwd, 'mv', 'src/a.txt', 'src/b.txt');
    commitAt('rename a to b');

    write(cwd, 'img/p.png', tinyPng(PNG_BLUE));
    commitAt('recolor png');

    git(cwd, 'checkout', '--quiet', '-b', 'side');
    write(cwd, 'side.txt', 'from side\n');
    commitAt('side work');
    git(cwd, 'checkout', '--quiet', 'main');
    write(cwd, 'main.txt', 'from main\n');
    commitAt('main work');
    atNextTick('merge', '--quiet', '--no-ff', '-m', 'merge side', 'side');

    write(
      cwd,
      'wide.txt',
      lines(OVER_LINE_COUNT, (i) => `wide ${i}`),
    );
    commitAt('step 0');
    for (let i = 1; i < 52; i += 1) {
      atNextTick('commit', '--quiet', '--allow-empty', '-m', `step ${i}`);
    }
    atNextTick('tag', '-a', 'v1.0', '-m', 'release 1.0', 'HEAD~1');
    git(cwd, 'tag', 'light', 'side');
    git(cwd, 'tag', 'tree-tag', 'HEAD^{tree}');
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD~2');
    git(cwd, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    repos.history = cwd;
  }

  if (wanted('driverTraps')) {
    const origin = init('driverTraps-origin');
    git(origin, 'config', 'uploadpack.allowFilter', 'true');
    write(origin, '.gitattributes', '*.x diff=up\n');
    write(origin, 'f.x', 'one\n');
    commit(origin, 'first');
    write(origin, 'f.x', 'two\n');
    commit(origin, 'second');
    write(origin, 'f.x', 'three\n');
    commit(origin, 'third');

    const cwd = join(dest, 'driverTraps');
    git(
      dest,
      'clone',
      '--quiet',
      '--no-local',
      '--filter=blob:none',
      pathToFileURL(origin).href,
      cwd,
    );
    git(cwd, 'config', 'core.autocrlf', 'false');
    git(cwd, 'config', 'diff.up.textconv', 'cat');
    git(cwd, 'config', 'diff.up.cachetextconv', 'true');
    write(cwd, 'f.x', 'dirty\n');
    repos.driverTraps = cwd;
  }

  for (const name of ALL_REPOS) {
    if (name in repos) continue;
    Object.defineProperty(repos, name, {
      get() {
        throw new Error(`fixture 仓库 ${name} 没有生成——把它加进 makeFixtures 的 only 参数`);
      },
    });
  }

  return repos;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2] ?? fileURLToPath(new URL('./repos/', import.meta.url));
  const repos = makeFixtures(target);
  for (const [name, path] of Object.entries(repos)) console.log(`${name.padEnd(18)} ${path}`);
}
