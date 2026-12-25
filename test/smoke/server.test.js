import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import {
  makeFixtures,
  OUTSIDE_SECRET,
  PNG_BLUE,
  PNG_RED,
  SVG_BLUE,
  tinyPng,
} from '../fixtures/make.mjs';
import {
  authedGet,
  BIN,
  cleanupOnExit,
  expectStartupRefusal,
  httpGet,
  once,
  REPO_ROOT,
  startDifftab,
} from './helpers.js';

const NEEDED = ['unicodePaths', 'staged', 'empty', 'diffEdges', 'ignoredTree', 'images'];

const NON_IDEMPOTENT = ['POST', 'PUT', 'DELETE', 'PATCH'];

const WEB_ASSETS = ['index.html', 'app.js', 'app.css'];

const ATTACKER_HOST = { Host: 'evil.example' };

let workdir;
let repos;
let server;
let ignored;
let images;
cleanupOnExit(() => workdir);

function listFiles(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out.sort();
}

const setup = once(async () => {
  workdir = mkdtempSync(join(tmpdir(), 'difftab-server-'));
  repos = makeFixtures(join(workdir, 'repos'), NEEDED);
  [server, ignored, images] = await Promise.all([
    startDifftab({ cwd: repos.unicodePaths }),
    startDifftab({ cwd: repos.ignoredTree }),
    startDifftab({ cwd: repos.images }),
  ]);
});

test('stdout 的第一行是且只是 URL——冷启动门禁以它为 ready 判据', async () => {
  await setup();
  const first = server.stdout.split('\n')[0];
  assert.match(first, /^http:\/\/127\.0\.0\.1:\d+\/\?token=\d+\./);
  assert.equal(first, server.url);
  assert.ok(!first.includes('0.0.0.0'));
});

test('第 1 道：Host 不是 127.0.0.1/localhost 加本端口一律 403', async () => {
  await setup();
  for (const host of ['evil.example', `evil.example:${server.port}`, '127.0.0.1', 'localhost']) {
    const res = await authedGet(server.port, server.token, '/api/state', { Host: host });
    assert.equal(res.status, 403, `Host: ${host} 竟然通过了`);
  }
  assert.equal((await authedGet(server.port, server.token, '/api/state')).status, 200);
  const viaLocalhost = await authedGet(server.port, server.token, '/api/state', {
    Host: `localhost:${server.port}`,
  });
  assert.equal(viaLocalhost.status, 200);
});

test('三道校验排在其余一切判定之前——没过的请求一律与那句 forbidden 逐字节一致', async () => {
  await setup();
  const baseline = await authedGet(server.port, server.token, '/api/state', ATTACKER_HOST);
  assert.equal(baseline.status, 403, '基准：攻击者 Host 下的普通 GET 应当是 403');

  const shapes = [
    ...NON_IDEMPOTENT.map((method) => [`${method} /api/state`, '/api/state', method]),
    ['未知路径', '/nope', 'GET'],
    ['缺参数的 /api/diff', '/api/diff', 'GET'],
    ['SSE', '/api/events', 'GET'],
    ['/api/instance', '/api/instance', 'GET'],
  ];
  for (const [name, path, method] of shapes) {
    const res = await authedGet(server.port, server.token, path, ATTACKER_HOST, method);
    assert.equal(res.status, baseline.status, `${name}：状态码与基准不同(${res.status})`);
    assert.equal(res.body, baseline.body, `${name}：响应体把本服务认了出来——${res.body}`);
  }
  const noToken = await httpGet(server.port, '/api/state', ATTACKER_HOST, 'POST');
  assert.equal(noToken.status, baseline.status);
  assert.equal(noToken.body, baseline.body);
});

test('第 2 道：Origin 非空且不等于自身则 403，且响应不带任何 CORS 头', async () => {
  await setup();
  const bad = await authedGet(server.port, server.token, '/api/state', {
    Origin: 'http://evil.example',
  });
  assert.equal(bad.status, 403);

  const good = await authedGet(server.port, server.token, '/api/state', {
    Origin: `http://127.0.0.1:${server.port}`,
  });
  assert.equal(good.status, 200);
  for (const header of Object.keys(good.headers)) {
    assert.ok(!header.toLowerCase().startsWith('access-control-'), `出现了 CORS 头 ${header}`);
  }
});

test('第 3 道：URL 上的 token 换成 HttpOnly cookie 并 302 掉 query', async () => {
  await setup();
  const res = await httpGet(server.port, `/?token=${encodeURIComponent(server.token)}`);
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/');
  const setCookie = String(res.headers['set-cookie']);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.ok(!String(res.headers.location).includes('token'));
});

test('第 3 道：没有 token 一律 403，静态资源与 SSE 端点无例外', async () => {
  await setup();
  for (const path of [
    '/',
    '/app.js',
    '/app.css',
    '/api/state',
    '/api/diff?path=a',
    '/api/blob?path=a.png&side=new',
    '/api/commits',
    '/api/events',
  ]) {
    const res = await httpGet(server.port, path);
    assert.equal(res.status, 403, `${path} 在没有 token 时返回了 ${res.status}`);
  }
  const wrong = await authedGet(server.port, `${server.port}.wrong`, '/api/state');
  assert.equal(wrong.status, 403);
});

test('安全响应头出现在每一个响应上，包括被拒的那些', async () => {
  await setup();
  const responses = [
    await httpGet(server.port, '/api/state'),
    await authedGet(server.port, server.token, '/api/state'),
    await authedGet(server.port, server.token, '/'),
  ];
  for (const res of responses) {
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    const csp = res.headers['content-security-policy'];
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /form-action 'none'/);
    assert.ok(!csp.includes('unsafe-inline'));
  }
});

test('静态资源按白名单映射，拼路径读文件的写法一个都不留', async () => {
  await setup();
  const ok = await authedGet(server.port, server.token, '/app.js');
  assert.equal(ok.status, 200);
  assert.match(ok.headers['content-type'], /javascript/);

  for (const path of [
    '/../package.json',
    '/..%2fpackage.json',
    '/app.js/../../package.json',
    '/dist/server/main.js',
    '/nope.txt',
  ]) {
    const res = await authedGet(server.port, server.token, path);
    assert.ok(res.status === 404 || res.status === 400, `${path} 返回了 ${res.status}`);
    assert.ok(!res.body.includes('"name": "difftab"'), `${path} 把 package.json 读出来了`);
  }
});

test('只有 GET——出现非幂等方法即 405', async () => {
  await setup();
  for (const method of NON_IDEMPOTENT) {
    const res = await authedGet(server.port, server.token, '/api/state', {}, method);
    assert.equal(res.status, 405, `${method} 返回了 ${res.status}`);
  }
});

test('/api/state 的 repoName 是工作区根目录名——标签页标题的项目标识', async () => {
  await setup();
  const state = JSON.parse((await authedGet(server.port, server.token, '/api/state')).body);
  assert.equal(state.repoName, basename(repos.unicodePaths));
  assert.doesNotMatch(state.repoName, /[/\\]/, `repoName 里有路径分隔符：${state.repoName}`);
});

test('路径含非 ASCII / 空格 / 引号的文件，在产物上也不出现转义残留', async () => {
  await setup();
  const state = JSON.parse((await authedGet(server.port, server.token, '/api/state')).body);
  const tricky = state.files.find((f) => f.path.includes('需求'));
  assert.ok(tricky, `列表里没有非 ASCII 路径：${JSON.stringify(state.files.map((f) => f.path))}`);
  for (const file of state.files) {
    assert.doesNotMatch(file.path, /\\[0-7]{3}/, `路径里有 C 风格转义残留：${file.path}`);
  }

  const diff = JSON.parse(
    (
      await authedGet(
        server.port,
        server.token,
        `/api/diff?path=${encodeURIComponent(tricky.path)}`,
      )
    ).body,
  );
  assert.equal(diff.kind, 'text');
  assert.ok(diff.patch.includes(`diff --git a/${tricky.path}`));
  assert.doesNotMatch(diff.patch, /\\[0-7]{3}/);
});

test('query 里的路径是字面量：`path=*` 取不到东西，更不是一份整仓 diff', async () => {
  await setup();
  for (const path of ['*', 'docs/*', '?ocs/**']) {
    const res = await authedGet(
      server.port,
      server.token,
      `/api/diff?path=${encodeURIComponent(path)}`,
    );
    assert.notEqual(res.status, 200, `path=${path} 竟然取到了 diff：${res.body.slice(0, 200)}`);
    assert.ok(!res.body.includes('diff --git'), `path=${path} 回了补丁正文`);
  }
});

const onIgnoredTree = (path) => authedGet(ignored.port, ignored.token, path);

const q = (path) => `path=${encodeURIComponent(path)}`;

test('/api/tree 一次只回一层，被忽略的整目录折叠成一条并打上 ignored', async () => {
  await setup();
  const root = JSON.parse((await onIgnoredTree('/api/tree')).body);
  assert.equal(root.path, '');
  const byName = new Map(root.entries.map((entry) => [entry.name, entry]));

  assert.deepEqual(byName.get('vendor'), {
    name: 'vendor',
    path: 'vendor',
    kind: 'directory',
    ignored: true,
  });
  assert.equal(byName.get('.env')?.ignored, true);
  assert.equal(byName.get('README.md')?.ignored, false);
  assert.equal(byName.get('src')?.ignored, false);
  assert.ok(!byName.has('app.ts'));

  const vendor = JSON.parse((await onIgnoredTree(`/api/tree?${q('vendor')}`)).body);
  assert.deepEqual(vendor.entries.map((entry) => [entry.name, entry.kind, entry.ignored]).sort(), [
    ['a.js', 'file', true],
    ['nested', 'directory', true],
  ]);

  const nested = JSON.parse((await onIgnoredTree(`/api/tree?${q('vendor/nested')}`)).body);
  assert.deepEqual(nested.entries.map((entry) => [entry.name, entry.kind, entry.ignored]).sort(), [
    ['b.js', 'file', true],
    ['deeper', 'directory', true],
  ]);

  const deeper = await onIgnoredTree(`/api/tree?${q('vendor/nested/deeper')}`);
  assert.equal(deeper.status, 200, `被忽略那一片的第三层没回 200：${deeper.body.slice(0, 200)}`);
  assert.deepEqual(
    JSON.parse(deeper.body).entries.map((entry) => [entry.name, entry.kind, entry.ignored]),
    [['c.js', 'file', true]],
  );

  assert.equal(byName.get('fresh')?.ignored, false);
  const fresh = JSON.parse((await onIgnoredTree(`/api/tree?${q('fresh/deep')}`)).body);
  assert.deepEqual(fresh.entries.map((entry) => [entry.name, entry.kind, entry.ignored]).sort(), [
    ['deeper', 'directory', false],
    ['u.ts', 'file', false],
  ]);
  const freshDeeper = await onIgnoredTree(`/api/tree?${q('fresh/deep/deeper')}`);
  assert.equal(
    freshDeeper.status,
    200,
    `未忽略那一侧的第三层没回 200：${freshDeeper.body.slice(0, 200)}`,
  );
  assert.deepEqual(
    JSON.parse(freshDeeper.body).entries.map((entry) => [entry.name, entry.kind, entry.ignored]),
    [['v.ts', 'file', false]],
  );
});

test('/api/file 只读回内容，各 kind 各回各的，且不跟随符号链接', async () => {
  await setup();
  const at = async (path) => JSON.parse((await onIgnoredTree(`/api/file?${q(path)}`)).body);

  assert.deepEqual(await at('src/app.ts'), { kind: 'text', content: 'export const app = 1;\n' });
  assert.deepEqual(await at('.env'), { kind: 'text', content: 'SECRET=1\n' });
  assert.deepEqual(await at('logo.bin'), { kind: 'binary' });

  if (process.platform !== 'win32') {
    const link = await at('link-to-outside');
    assert.equal(link.kind, 'symlink');
    assert.ok(!JSON.stringify(link).includes(OUTSIDE_SECRET));
  }
});

test('/api/file 与 /api/tree 上的路径同样是字面量，且走不出仓库', async () => {
  await setup();
  for (const endpoint of ['/api/file', '/api/tree']) {
    for (const path of ['../..', '/etc/passwd']) {
      const res = await onIgnoredTree(`${endpoint}?${q(path)}`);
      assert.notEqual(res.status, 200, `${endpoint}?path=${path} 竟然回了 200`);
    }
  }
  for (const path of ['../../x.png', '/etc/passwd.png']) {
    for (const side of ['old', 'new']) {
      const res = await onIgnoredTree(`/api/blob?${q(path)}&side=${side}`);
      assert.notEqual(res.status, 200, `/api/blob?path=${path}&side=${side} 竟然回了 200`);
    }
  }
  if (process.platform !== 'win32') {
    for (const endpoint of ['/api/file', '/api/diff']) {
      const res = await onIgnoredTree(`${endpoint}?${q('linkdir/secret.txt')}`);
      assert.notEqual(res.status, 200, `${endpoint} 穿过符号链接读到了仓库外`);
      assert.ok(!res.body.includes(OUTSIDE_SECRET), `${endpoint} 把仓库外的内容吐回来了`);
    }
    const listed = await onIgnoredTree(`/api/tree?${q('linkdir')}`);
    assert.notEqual(listed.status, 200, '/api/tree 列出了仓库外那个目录');
    assert.equal(
      JSON.parse((await onIgnoredTree(`/api/file?${q('linkdir')}`)).body).kind,
      'symlink',
    );
  }

  for (const endpoint of ['/api/tree', '/api/file']) {
    const res = await onIgnoredTree(`${endpoint}?${q('*')}`);
    assert.notEqual(res.status, 200, `${endpoint}?path=* 竟然回了 200：${res.body.slice(0, 200)}`);
    assert.ok(!res.body.includes('README.md'), `${endpoint}?path=* 把整仓的条目回来了`);
  }
  assert.notEqual((await onIgnoredTree(`/api/tree?${q('README.md')}`)).status, 200);
  assert.equal((await onIgnoredTree('/api/tree')).status, 200);
  assert.equal((await onIgnoredTree('/api/file')).status, 400);
});

test('/api/files 与 /api/search：被忽略的不列也不搜，查询坏了一律 400', async () => {
  await setup();
  const { paths } = JSON.parse((await onIgnoredTree('/api/files')).body);
  assert.ok(paths.includes('src/app.ts') && paths.includes('src/new.ts'), paths.join(', '));
  assert.ok(!paths.some((p) => p.startsWith('vendor/') || p === '.env'), paths.join(', '));

  const search = async (params) => onIgnoredTree(`/api/search?${new URLSearchParams(params)}`);
  const hits = JSON.parse((await search({ q: 'module.exports' })).body);
  assert.deepEqual(hits, { files: [], truncated: false }, '被忽略的 vendor/ 被搜到了');
  const fresh = JSON.parse((await search({ q: 'FRESH' })).body);
  assert.deepEqual(
    fresh.files.map((f) => f.path),
    ['src/new.ts'],
  );

  for (const q of ['', 'a\nb', 'a\rb', 'x'.repeat(1001)]) {
    const res = await search({ q });
    assert.equal(res.status, 400, `q=${JSON.stringify(q.slice(0, 20))} 回了 ${res.status}`);
  }
});

test('图片：payload 只带两侧元数据，字节由 /api/blob 以精确 MIME 逐字节给', async () => {
  await setup();
  const onImages = (path) => authedGet(images.port, images.token, path);

  const diff = JSON.parse((await onImages(`/api/diff?${q('img/a.png')}`)).body);
  assert.equal(diff.kind, 'image');
  assert.deepEqual(
    [diff.old.path, diff.old.size, diff.new.path, diff.new.size],
    ['img/a.png', tinyPng(PNG_RED).length, 'img/a.png', tinyPng(PNG_BLUE).length],
  );
  assert.ok(diff.old.version && diff.new.version);
  const old = await onImages(`/api/blob?${q('img/a.png')}&side=old`);
  assert.equal(old.status, 200);
  assert.equal(old.headers['content-type'], 'image/png');
  assert.equal(old.headers['x-content-type-options'], 'nosniff');
  assert.ok(old.bytes.equals(tinyPng(PNG_RED)), 'old 侧的字节与 HEAD 里那份不一致');
  const fresh = await onImages(`/api/blob?${q('img/a.png')}&side=new`);
  assert.ok(fresh.bytes.equals(tinyPng(PNG_BLUE)), 'new 侧的字节与工作区那份不一致');

  const moved = JSON.parse(
    (await onImages(`/api/diff?${q('img/moved.png')}&oldPath=${encodeURIComponent('img/old.png')}`))
      .body,
  );
  assert.equal(moved.old.path, 'img/old.png');
  assert.equal((await onImages(`/api/blob?${q('img/old.png')}&side=old`)).status, 200);

  const file = JSON.parse((await onImages(`/api/file?${q('img/a.png')}`)).body);
  assert.deepEqual([file.kind, file.size], ['image', tinyPng(PNG_BLUE).length]);
  assert.ok(file.version);

  const svg = JSON.parse((await onImages(`/api/diff?${q('img/logo.svg')}`)).body);
  assert.equal(svg.kind, 'text');
  assert.deepEqual([svg.preview.old.path, svg.preview.new.path], ['img/logo.svg', 'img/logo.svg']);
  for (const side of ['old', 'new']) {
    const res = await onImages(`/api/blob?${q('img/logo.svg')}&side=${side}`);
    assert.equal(res.status, 200, `svg 的 ${side} 侧回了 ${res.status}`);
    assert.equal(res.headers['content-type'], 'image/svg+xml');
    assert.match(res.headers['content-security-policy'], /(^|; )sandbox($|;)/);
    assert.match(res.headers['content-security-policy'], /default-src 'none'/);
  }
  assert.ok(
    (await onImages(`/api/blob?${q('img/logo.svg')}&side=new`)).bytes.equals(Buffer.from(SVG_BLUE)),
  );
  assert.doesNotMatch(old.headers['content-security-policy'], /sandbox/);

  assert.deepEqual(JSON.parse((await onImages(`/api/diff?${q('blob.bin')}`)).body), {
    kind: 'binary',
  });
  assert.equal(JSON.parse((await onImages(`/api/diff?${q('fake.png')}`)).body).kind, 'text');

  for (const path of [
    `/api/blob?${q('img/a.png')}&side=sideways`,
    `/api/blob?${q('img/a.png')}`,
    `/api/blob?${q('blob.bin')}&side=new`,
    `/api/blob?${q('README.md')}&side=old`,
    `/api/blob?${q('fake.png')}&side=new`,
    `/api/blob?${q('binary.svg')}&side=new`,
    '/api/blob?side=new',
  ]) {
    const res = await onImages(path);
    assert.equal(res.status, 400, `${path} 回了 ${res.status}`);
  }
  assert.equal((await onImages(`/api/blob?${q('new.png')}&side=old`)).status, 400);
});

test('提交历史：只认完整对象名，坏参数一律 400 而不是 500', async () => {
  await setup();
  const get = (path) => authedGet(server.port, server.token, path);
  const page = await get('/api/commits');
  assert.equal(page.status, 200);
  const { head, commits } = JSON.parse(page.body);
  assert.match(head, /^[0-9a-f]{40}$/);
  assert.ok(commits.length > 0);

  const missing = 'f'.repeat(40);
  for (const path of [
    '/api/commits?skip=-1',
    '/api/commits?skip=abc',
    '/api/commits?head=HEAD',
    `/api/commits?head=${encodeURIComponent('--output=x')}`,
    `/api/commits?head=${missing}`,
    `/api/commits/incoming?head=${head}`,
    `/api/commits/incoming?head=${head}&upstream=${encodeURIComponent('@{u}')}`,
    `/api/commits/incoming?head=${head}&upstream=${head}..${head}`,
    `/api/commits/incoming?head=${head}&upstream=${missing}`,
    '/api/commit',
    '/api/commit?sha=HEAD',
    `/api/commit?sha=${missing}`,
    `/api/commit-diff?sha=${head}`,
    `/api/commit-diff?sha=HEAD&path=a`,
    `/api/blob?${q('a.png')}&side=new&commit=HEAD`,
  ]) {
    const res = await get(path);
    assert.equal(res.status, 400, `${path} 回了 ${res.status}：${res.body}`);
  }
  assert.equal(JSON.parse((await get(`/api/commit?sha=${missing}`)).body).error.code, 'not-found');
});

test('注册表落在 os.tmpdir()，权限 0600，仓库目录内无任何新增文件', async () => {
  await setup();
  const before = listFiles(repos.staged);
  const other = await startDifftab({ cwd: repos.staged });
  try {
    const dir = join(tmpdir(), 'difftab');
    const entries = readdirSync(dir).map((name) => join(dir, name));
    const mine = entries.find((path) => {
      try {
        return JSON.parse(readFileSync(path, 'utf8')).port === other.port;
      } catch {
        return false;
      }
    });
    assert.ok(mine, `os.tmpdir()/difftab 下找不到本次会话的注册表项`);

    const entry = JSON.parse(readFileSync(mine, 'utf8'));
    assert.equal(entry.token, other.token);
    assert.ok(entry.repoRoot.endsWith('staged'), `repoRoot 记错了：${entry.repoRoot}`);

    if (process.platform !== 'win32') {
      assert.equal(statSync(mine).mode & 0o777, 0o600, '注册表文件不是 0600——里面存着 token');
    }

    assert.deepEqual(listFiles(repos.staged), before, '工具在仓库目录里新增了文件');
  } finally {
    await other.stop();
  }
});

test('空仓库（尚无提交）下不崩溃：列表与分支状态正常，diff 走空树基准', async () => {
  await setup();
  const empty = await startDifftab({ cwd: repos.empty });
  try {
    const state = JSON.parse((await authedGet(empty.port, empty.token, '/api/state')).body);
    assert.equal(state.branch.head, 'main');
    assert.equal(state.branch.upstream, null);
    assert.equal(state.files.length, 2);

    const diff = JSON.parse(
      (await authedGet(empty.port, empty.token, '/api/diff?path=staged-before-first-commit.txt'))
        .body,
    );
    assert.equal(diff.kind, 'text');
    assert.match(diff.patch, /\+no commits yet/);
  } finally {
    await empty.stop();
  }
});

test('diff 边界在产物上也各回各的 kind，且超大文件不会把正文整个吐回来', async () => {
  await setup();
  const edges = await startDifftab({ cwd: repos.diffEdges });
  try {
    const get = async (path) => {
      const res = await authedGet(
        edges.port,
        edges.token,
        `/api/diff?path=${encodeURIComponent(path)}`,
      );
      assert.equal(res.status, 200, `${path} 返回了 ${res.status}:${res.body}`);
      return { payload: JSON.parse(res.body), bytes: Buffer.byteLength(res.body) };
    };

    assert.equal((await get('assets/icon.bin')).payload.kind, 'binary');
    assert.equal((await get('untracked.bin')).payload.kind, 'binary');

    for (const path of ['huge.txt', 'untracked-huge.txt']) {
      const { payload, bytes } = await get(path);
      assert.equal(payload.kind, 'too-large', `${path} 没被拦住`);
      assert.equal(payload.reason, 'size');
      assert.ok(bytes < 1024, `${path} 的响应有 ${bytes} 字节——补丁正文被一并回来了`);
    }

    const bulky = await get('bulky.txt');
    assert.equal(bulky.payload.kind, 'text', '大文件的小改动被误拦了');
    assert.match(bulky.payload.patch, /\+3000: after/);

    const wide = await get('wide.txt');
    assert.equal(wide.payload.kind, 'too-large');
    assert.equal(wide.payload.reason, 'lines');
    assert.ok(wide.bytes < 1024, `wide.txt 的响应有 ${wide.bytes} 字节`);

    const added = await get('added-staged.txt');
    assert.equal(added.payload.kind, 'text');
    assert.match(added.payload.patch, /\+brand new line one/);
  } finally {
    await edges.stop();
  }
});

test('不是 git 仓库时给一句话友好报错，而不是 Node 异常栈', () => {
  const outside = mkdtempSync(join(tmpdir(), 'difftab-outside-'));
  try {
    assert.match(expectStartupRefusal(assert, outside), /not inside a git repository/);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test('--help 打印用法并以 0 退出', () => {
  const r = spawnSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Usage:/);
  assert.match(r.stdout, /--no-open/);
});

test('未知参数给用法提示，而不是抛 parseArgs 的异常', () => {
  const r = spawnSync(process.execPath, [BIN, '--nope'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Usage:/);
  assert.ok(!r.stderr.includes('    at '));
});

test('后端零 dev 分支：产物里的自有环境变量只有这三个', () => {
  const bundle = readFileSync(
    join(import.meta.dirname, '..', '..', 'dist', 'server', 'main.js'),
    'utf8',
  );
  const names = [...new Set([...bundle.matchAll(/\bDIFFTAB_[A-Z0-9_]+/g)].map((m) => m[0]))];
  assert.deepEqual(names.sort(), ['DIFFTAB_IDLE_MS', 'DIFFTAB_NO_OPEN', 'DIFFTAB_WATCH_TIER']);
});

test('dist/ 产物齐备——静态托管的白名单指向的三个文件都在', () => {
  for (const file of WEB_ASSETS) {
    assert.ok(existsSync(join(REPO_ROOT, 'dist', 'web', file)), file);
  }
});

test('前端产物里一个中文字符都没有——界面文案一律英文', () => {
  const CJK = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/gu;
  for (const file of WEB_ASSETS) {
    const text = readFileSync(join(REPO_ROOT, 'dist', 'web', file), 'utf8');
    const hits = [...text.matchAll(CJK)].map((m) =>
      text.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, ' '),
    );
    assert.equal(hits.length, 0, `${file} 里有中文文案：\n  ${hits.slice(0, 5).join('\n  ')}`);
  }
});
