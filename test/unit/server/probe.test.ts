import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { findLiveInstance } from '../../../src/server/cli/probe.ts';
import { registryPath, writeRegistry } from '../../../src/server/cli/registry.ts';
import { startServer } from '../../../src/server/http/server.ts';

const TOKEN_SECRET = 'secret-from-the-registry';

const dirs: string[] = [];
const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(registryPath(dir), { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'difftab-probe-'));
  dirs.push(dir);
  return dir;
}

async function rawInstance(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ port: number }> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (typeof address === 'string' || address === null) throw new Error('no port');
  return { port: address.port };
}

async function fakeInstance(
  respond: (req: IncomingMessage) => { status: number; body: string } | null,
): Promise<{ port: number; requests: IncomingMessage[] }> {
  const requests: IncomingMessage[] = [];
  const { port } = await rawInstance((req, res) => {
    requests.push(req);
    const answer = respond(req);
    if (answer === null) return;
    res.writeHead(answer.status, { 'Content-Type': 'application/json' });
    res.end(answer.body);
  });
  return { port, requests };
}

function register(repoRoot: string, port: number): void {
  writeRegistry({
    pid: 4242,
    port,
    token: `${port}.${TOKEN_SECRET}`,
    repoRoot,
    startedAt: Date.now(),
  });
}

describe('命中', () => {
  test('200 + 路径对得上 → 拿回可直接打开的 URL', async () => {
    const repo = tempRepo();
    const instance = await fakeInstance(() => ({
      status: 200,
      body: JSON.stringify({ repoRoot: repo, pid: 4242 }),
    }));
    register(repo, instance.port);

    const live = await findLiveInstance(repo);
    expect(live).not.toBe(null);
    expect(live?.pid).toBe(4242);
    expect(live?.url).toBe(
      `http://127.0.0.1:${instance.port}/?token=${encodeURIComponent(`${instance.port}.${TOKEN_SECRET}`)}`,
    );
  });

  test('探活自己也过三道校验：带合规的 Host 与注册表里的 token', async () => {
    const repo = tempRepo();
    const instance = await fakeInstance(() => ({
      status: 200,
      body: JSON.stringify({ repoRoot: repo, pid: 1 }),
    }));
    register(repo, instance.port);

    await findLiveInstance(repo);
    const req = instance.requests[0];
    expect(req?.url).toBe('/api/instance');
    expect(req?.headers.host).toBe(`127.0.0.1:${instance.port}`);
    expect(req?.headers.cookie).toBe(
      `difftab_token_${instance.port}=${instance.port}.${TOKEN_SECRET}`,
    );
  });

  test('两侧路径写法不同也认得出——归一化与注册表键同一份', async () => {
    const repo = tempRepo();
    const instance = await fakeInstance(() => ({
      status: 200,
      body: JSON.stringify({ repoRoot: join(repo, '.'), pid: 7 }),
    }));
    register(repo, instance.port);

    expect(await findLiveInstance(repo)).not.toBe(null);
  });
});

describe('判为陈旧', () => {
  test('没有注册表条目——常态，不发任何请求', async () => {
    expect(await findLiveInstance(tempRepo())).toBe(null);
  });

  test('端口已经没人听了（实例被 SIGKILL 掉、条目没来得及清）', async () => {
    const repo = tempRepo();
    const instance = await fakeInstance(() => ({ status: 200, body: '{}' }));
    register(repo, instance.port);
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }

    expect(await findLiveInstance(repo)).toBe(null);
  });

  test('403——那个端口已经归了别的 difftab（它的 token 不是我们记下的这个）', async () => {
    const repo = tempRepo();
    const instance = await fakeInstance(() => ({ status: 403, body: '{"error":{}}' }));
    register(repo, instance.port);

    expect(await findLiveInstance(repo)).toBe(null);
  });

  test('**200 但路径不是这个仓库**——复用它等于把用户带到别人的页面', async () => {
    const repo = tempRepo();
    const other = tempRepo();
    const instance = await fakeInstance(() => ({
      status: 200,
      body: JSON.stringify({ repoRoot: other, pid: 9 }),
    }));
    register(repo, instance.port);

    expect(await findLiveInstance(repo)).toBe(null);
  });

  test('答的不是 JSON、或形状不对', async () => {
    const repo = tempRepo();
    const instance = await fakeInstance(() => ({ status: 200, body: '<html>hello</html>' }));
    register(repo, instance.port);
    expect(await findLiveInstance(repo)).toBe(null);

    const repo2 = tempRepo();
    const instance2 = await fakeInstance(() => ({ status: 200, body: '{"pid":1}' }));
    register(repo2, instance2.port);
    expect(await findLiveInstance(repo2)).toBe(null);
  });

  test('**答了响应头就不说话了**——超时照样得管用', async () => {
    const repo = tempRepo();
    const instance = await rawInstance((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"repoRoot":');
    });
    register(repo, instance.port);

    expect(await findLiveInstance(repo, { timeoutMs: 150 })).toBe(null);
  });

  test('正文没完没了——超过上限就断，同样得 settle', async () => {
    const repo = tempRepo();
    const instance = await rawInstance((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const pump = () => {
        if (res.writableEnded || res.destroyed) return;
        res.write('x'.repeat(8 * 1024));
        setTimeout(pump, 1);
      };
      pump();
    });
    register(repo, instance.port);

    expect(await findLiveInstance(repo, { timeoutMs: 5000 })).toBe(null);
  });

  test('对端不答话——超时是整次探活的墙钟上限，不是 socket 空闲', async () => {
    const repo = tempRepo();
    const instance = await fakeInstance(() => null);
    register(repo, instance.port);

    const started = Date.now();
    expect(await findLiveInstance(repo, { timeoutMs: 120 })).toBe(null);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

test('根目录清单超过 64 KiB 时仍能反序探活，成员变化则拒绝复用', async () => {
  const base = tempRepo();
  const roots = Array.from({ length: 400 }, (_, i) => join(base, 'x'.repeat(170) + i));
  expect(JSON.stringify(roots).length).toBeGreaterThan(65536);
  const server = await startServer(
    roots.map((root) => ({ root, gitDir: root, commonDir: root, gitVersion: null })),
  );
  const other = [...roots.slice(0, -1), base];
  try {
    for (const repoRoots of [roots, other]) {
      writeRegistry({
        repoRoot: repoRoots[0] ?? '',
        repoRoots,
        port: server.port,
        token: server.token,
        pid: process.pid,
        startedAt: Date.now(),
      });
    }
    expect((await findLiveInstance(roots.toReversed()))?.url).toBe(server.url);
    expect(await findLiveInstance(other)).toBeNull();
  } finally {
    await server.close();
    for (const set of [roots, other]) rmSync(registryPath(set), { force: true });
  }
});
