import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { registryPath, removeRegistry, writeRegistry } from '../../../src/server/cli/registry.ts';
import { locateRepo } from '../../../src/server/git/repo.ts';
import { type DifftabServer, startServer } from '../../../src/server/http/server.ts';

const repoRoot = process.cwd();

let backend: DifftabServer;
let vite: ViteDevServer;
let viteOrigin: string;
let saved: string | null = null;

beforeAll(async () => {
  try {
    saved = readFileSync(registryPath(repoRoot), 'utf8');
  } catch {
    saved = null;
  }

  backend = await startServer(await locateRepo(repoRoot));
  writeRegistry({
    pid: process.pid,
    port: backend.port,
    token: backend.token,
    repoRoot,
    startedAt: Date.now(),
  });

  vite = await createViteServer({
    configFile: `${repoRoot}/vite.config.ts`,
    logLevel: 'silent',
    server: { port: 0, strictPort: false },
  });
  await vite.listen();
  const local = vite.resolvedUrls?.local[0];
  if (!local) throw new Error('dev server 没有给出可访问的地址');
  viteOrigin = local.replace(/\/$/, '');
}, 60_000);

afterAll(async () => {
  await vite?.close();
  await backend?.close();
  removeRegistry(repoRoot);
  rmSync(registryPath(repoRoot), { force: true });
  if (saved !== null) writeFileSync(registryPath(repoRoot), saved, { mode: 0o600 });
});

test('直连后端：带着 dev server 的 Origin、且没有 cookie——被拒', async () => {
  const direct = await fetch(`http://127.0.0.1:${backend.port}/api/state`, {
    headers: { Origin: viteOrigin },
  });
  expect(direct.status).toBe(403);
});

test('经 vite 代理：同一个请求拿到 /api/state', async () => {
  const viaProxy = await fetch(`${viteOrigin}/api/state`, { headers: { Origin: viteOrigin } });
  expect(viaProxy.status).toBe(200);

  const state = (await viaProxy.json()) as { branch: unknown; files: unknown[]; watch: unknown };
  expect(state.branch).toBeTruthy();
  expect(Array.isArray(state.files)).toBe(true);
  expect(state.watch).toBeTruthy();
});
