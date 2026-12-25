import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { resolve } from 'node:path';

export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
export const BIN = resolve(REPO_ROOT, 'bin', 'difftab.js');

export function once(factory) {
  let pending;
  return () => (pending ??= factory());
}

export function cleanupOnExit(getDir) {
  process.on('exit', () => {
    const dir = getDir();
    if (dir) removeDir(dir);
  });
}

const alive = new Set();
process.on('exit', () => {
  for (const child of alive) child.kill();
});

export function startDifftab({
  cwd,
  env = {},
  timeoutMs = 20_000,
  command = process.execPath,
  args = [BIN],
  shell = false,
} = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      shell,
      env: {
        ...process.env,
        DIFFTAB_NO_OPEN: '1',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    alive.add(child);
    child.on('close', () => alive.delete(child));

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      rejectPromise(new Error(`启动超时。\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const match = /^(http:\/\/127\.0\.0\.1:(\d+)\/\?token=(\S+))$/m.exec(stdout);
      if (!match || settled) return;
      settled = true;
      clearTimeout(timer);
      child.unref();
      child.stdout.unref();
      child.stderr.unref();
      resolvePromise({
        child,
        url: match[1],
        port: Number(match[2]),
        token: decodeURIComponent(match[3]),
        get stdout() {
          return stdout;
        },
        get stderr() {
          return stderr;
        },
        stop: () =>
          new Promise((done) => {
            if (child.exitCode !== null || child.signalCode !== null) return done();
            child.ref();
            child.once('close', () => done());
            child.kill();
          }),
      });
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(
        new Error(`进程以 ${code} 退出而未打印 URL。\nstdout: ${stdout}\nstderr: ${stderr}`),
      );
    });
    child.on('error', rejectPromise);
  });
}

export function expectStartupRefusal(assert, cwd) {
  const r = spawnSync(process.execPath, [BIN], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, DIFFTAB_NO_OPEN: '1' },
  });

  assert.equal(r.status, 1, `期望以 1 退出；stdout: ${r.stdout} stderr: ${r.stderr}`);
  assert.equal(r.stdout, '');
  assert.doesNotMatch(r.stderr, /^\s+at /m, `报错里带了栈：\n${r.stderr}`);
  assert.doesNotMatch(r.stderr, /Error:/, `报错里带了异常类名：\n${r.stderr}`);
  return r.stderr;
}

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export async function waitUntil(predicate, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(50);
  }
  throw new Error(`等 ${what} 超时(${timeoutMs}ms)`);
}

export function removeDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  } catch (cause) {
    process.stderr.write(`# 清理临时目录失败（不影响断言结果）：${cause.message}\n`);
  }
}

export function openEvents(port, token, { timeoutMs = 15_000 } = {}) {
  let body = '';
  let req;
  const connected = new Promise((resolvePromise, rejectPromise) => {
    req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path: '/api/events',
        headers: { Host: `127.0.0.1:${port}`, Cookie: cookieHeader(port, token) },
      },
      (res) => {
        if (res.statusCode !== 200) {
          req.destroy();
          rejectPromise(new Error(`SSE 返回 ${res.statusCode}`));
          return;
        }
        const timer = setTimeout(() => {
          req.destroy();
          rejectPromise(new Error('等 SSE 连上超时'));
        }, timeoutMs);
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
          if (body.includes(': connected')) {
            clearTimeout(timer);
            resolvePromise({ status: res.statusCode, headers: res.headers });
          }
        });
      },
    );
    req.on('error', rejectPromise);
    req.end();
  });
  return {
    connected,
    get body() {
      return body;
    },
    get count() {
      return (body.match(/^event: change$/gm) ?? []).length;
    },
    close() {
      req.destroy();
    },
  };
}

export function httpGet(port, path, headers = {}, method = 'GET') {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method, headers: { Host: `127.0.0.1:${port}`, ...headers } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const bytes = Buffer.concat(chunks);
          resolvePromise({
            status: res.statusCode,
            headers: res.headers,
            body: bytes.toString('utf8'),
            bytes,
          });
        });
      },
    );
    req.on('error', rejectPromise);
    req.end();
  });
}

export function parseTrace(log) {
  const commands = [];
  for (const line of log.split('\n')) {
    const m = /\btrace: (built-in|exec|run_command|alias expansion): (.+)$/.exec(line);
    if (!m) continue;
    let tokens = m[2].trim().split(/\s+/);
    if (tokens[0] === 'git') tokens = tokens.slice(1);
    else if (tokens[0]?.startsWith('git-')) tokens = [tokens[0].slice(4), ...tokens.slice(1)];
    if (tokens.length > 0) commands.push({ kind: m[1], subcommand: tokens[0], argv: tokens });
  }
  return commands;
}

export async function runFullFlow(cwd, { env } = {}) {
  const server = await startDifftab({ cwd, ...(env ? { env } : {}) });
  try {
    const state = await authedGet(server.port, server.token, '/api/state');
    const files = JSON.parse(state.body).files ?? [];
    const diffs = [];
    const diffByPath = new Map();
    const blobs = [];
    for (const file of files) {
      const query = new URLSearchParams({ path: file.path });
      if (file.oldPath) query.set('oldPath', file.oldPath);
      const diff = await authedGet(server.port, server.token, `/api/diff?${query}`);
      diffs.push(diff);
      diffByPath.set(file.path, diff);
      diffs.push(
        await authedGet(server.port, server.token, `/api/diff?${withPatchOptions(query)}`),
      );
      const payload = diff.status === 200 ? JSON.parse(diff.body) : null;
      if (payload?.kind === 'image') {
        for (const side of ['old', 'new']) {
          if (!payload[side]) continue;
          const blobQuery = new URLSearchParams({ path: payload[side].path, side });
          blobs.push(await authedGet(server.port, server.token, `/api/blob?${blobQuery}`));
        }
      }
    }

    const root = await authedGet(server.port, server.token, '/api/tree');
    const trees = [root];
    const fileReads = [];
    for (const entry of JSON.parse(root.body).entries ?? []) {
      const query = new URLSearchParams({ path: entry.path });
      if (entry.kind === 'directory') {
        trees.push(await authedGet(server.port, server.token, `/api/tree?${query}`));
      } else {
        fileReads.push(await authedGet(server.port, server.token, `/api/file?${query}`));
      }
    }

    const commitPages = [await authedGet(server.port, server.token, '/api/commits')];
    const firstPage = commitPages[0].status === 200 ? JSON.parse(commitPages[0].body) : null;
    const commitList = [...(firstPage?.commits ?? [])];
    if (firstPage?.hasMore) {
      const query = new URLSearchParams({ head: firstPage.head, skip: String(commitList.length) });
      const second = await authedGet(server.port, server.token, `/api/commits?${query}`);
      commitPages.push(second);
      if (second.status === 200) commitList.push(...JSON.parse(second.body).commits);
    }
    const commits = [];
    const commitDiffs = [];
    const sample =
      commitList.length > 20 ? [...commitList.slice(0, 10), ...commitList.slice(-10)] : commitList;
    for (const summary of sample) {
      const detail = await authedGet(
        server.port,
        server.token,
        `/api/commit?${new URLSearchParams({ sha: summary.sha })}`,
      );
      commits.push(detail);
      if (detail.status !== 200) continue;
      for (const file of JSON.parse(detail.body).files) {
        const query = new URLSearchParams({ sha: summary.sha, path: file.path });
        if (file.oldPath) query.set('oldPath', file.oldPath);
        const diff = await authedGet(server.port, server.token, `/api/commit-diff?${query}`);
        commitDiffs.push(diff);
        commitDiffs.push(
          await authedGet(server.port, server.token, `/api/commit-diff?${withPatchOptions(query)}`),
        );
        const payload = diff.status === 200 ? JSON.parse(diff.body) : null;
        if (payload?.kind !== 'image') continue;
        for (const side of ['old', 'new']) {
          if (!payload[side]) continue;
          const blobQuery = new URLSearchParams({
            path: payload[side].path,
            side,
            commit: summary.sha,
          });
          blobs.push(await authedGet(server.port, server.token, `/api/blob?${blobQuery}`));
        }
      }
    }

    const refs = await authedGet(server.port, server.token, '/api/refs');

    const incoming = [];
    const branch = state.status === 200 ? JSON.parse(state.body).branch : null;
    if (branch?.oid && branch.upstream?.behind > 0 && refs.status === 200) {
      const target = JSON.parse(refs.body).refs.find(
        (ref) => ref.kind !== 'tag' && ref.name === branch.upstream.name,
      );
      if (target) {
        const query = new URLSearchParams({ head: branch.oid, upstream: target.sha });
        incoming.push(await authedGet(server.port, server.token, `/api/commits/incoming?${query}`));
      }
    }

    const fileList = await authedGet(server.port, server.token, '/api/files');
    const searches = [];
    for (const extra of [{}, { case: '1' }, { word: '1' }]) {
      const query = new URLSearchParams({ q: 'a', ...extra });
      searches.push(await authedGet(server.port, server.token, `/api/search?${query}`));
    }
    searches.push(
      await authedGet(server.port, server.token, `/api/search?${new URLSearchParams({ q: '-n' })}`),
    );

    return {
      cwd,
      state,
      files,
      diffs,
      diffByPath,
      blobs,
      trees,
      fileReads,
      commitPages,
      commits,
      commitDiffs,
      refs,
      incoming,
      fileList,
      searches,
      stderr: server.stderr,
    };
  } finally {
    await server.stop();
  }
}

function withPatchOptions(query) {
  const optioned = new URLSearchParams(query);
  optioned.set('ignoreWhitespace', '1');
  optioned.set('fullContext', '1');
  return optioned;
}

export function authedGet(port, token, path, headers = {}, method = 'GET') {
  return httpGet(port, path, { Cookie: cookieHeader(port, token), ...headers }, method);
}

export function cookieHeader(port, token) {
  return `difftab_token_${port}=${token}`;
}

export function waitForExit(server, timeoutMs = 30_000) {
  return new Promise((resolvePromise, rejectPromise) => {
    const { child } = server;
    child.ref();
    if (child.exitCode !== null || child.signalCode !== null) {
      resolvePromise(child.exitCode);
      return;
    }
    const timer = setTimeout(() => {
      rejectPromise(new Error(`等自动退出超时(${timeoutMs}ms)。stdout: ${server.stdout}`));
    }, timeoutMs);
    child.once('close', (code) => {
      clearTimeout(timer);
      resolvePromise(code);
    });
  });
}

export async function assertCleanExit(server, message = '应当是正常退出，不是异常码') {
  assert.equal(await waitForExit(server), 0, `${message}。stderr：\n${server.stderr}`);
}
