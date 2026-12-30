import { writeSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { locateRepo, PreflightError, type RepoInfo } from '../git/repo.ts';
import { normalizeRepoKey } from '../http/roots.ts';
import { startServer } from '../http/server.ts';
import { openBrowser } from './browser.ts';
import { findLiveInstance } from './probe.ts';
import { removeRegistry, writeRegistry } from './registry.ts';

export interface StartOptions {
  cwd: string;
  paths: string[];
  noOpen: boolean;
}

async function directory(path: string): Promise<string> {
  const dir = await realpath(path);
  if (!(await stat(dir)).isDirectory()) throw new Error('not a directory');
  return dir;
}

async function resolveDirectory(cwd: string, path: string): Promise<string> {
  if (!path) throw new Error('not a directory');
  const { root } = parse(path);
  let dir = resolve(cwd, root);
  const parts = path.slice(root.length).split(sep === '\\' ? /[\\/]/ : '/');
  for (const part of parts) {
    if (part === '..') dir = dirname(await directory(dir));
    else if (part && part !== '.') dir = join(dir, part);
  }
  return directory(dir);
}

async function locateAll({ cwd, paths }: StartOptions): Promise<RepoInfo[]> {
  if (!paths.length) return [await locateRepo(cwd)];
  const results = await Promise.allSettled(
    paths.map(async (path) => {
      const dir = await resolveDirectory(cwd, path);
      return locateRepo(dir);
    }),
  );
  const errors: string[] = [];
  const repos = new Map<string, RepoInfo>();
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      const cause = result.reason;
      const reason = cause.code === 'ENOENT' ? 'directory does not exist' : cause.message;
      errors.push(`${paths[index] || '""'}: ${reason}`);
    } else {
      const root = normalizeRepoKey(result.value.root);
      if (!repos.has(root)) repos.set(root, { ...result.value, root });
    }
  });
  if (errors.length) throw new PreflightError('not-a-repo', errors.join('\n'));
  return [...repos.values()];
}

export async function start(options: StartOptions): Promise<void> {
  function announce(url: string, note: string): void {
    process.stdout.write(`${url}\n`);
    process.stdout.write(`${note}\n`);
    if (!options.noOpen) openBrowser(url);
  }

  const repos = await locateAll(options);
  const roots = repos.map((repo) => repo.root);
  const repo = repos[0];
  if (!repo) throw new Error('No workspace selected');

  const scope = roots.length === 1 ? 'this repository' : `${roots.length} workspaces`;
  const existing = await findLiveInstance(roots);
  if (existing) {
    announce(
      existing.url,
      `difftab: reusing the instance already serving ${scope} (pid ${existing.pid}).`,
    );
    return;
  }

  const server = await startServer(repos, {
    onIdle: () => stop(0, 'difftab: no tabs left — exiting.\n'),
  });

  writeRegistry({
    pid: process.pid,
    port: server.port,
    token: server.token,
    repoRoot: repo.root,
    ...(roots.length > 1 ? { repoRoots: roots } : {}),
    startedAt: Date.now(),
  });

  let closing = false;
  const stop = (code: number, note?: string) => {
    if (closing) return;
    closing = true;
    if (note) {
      try {
        writeSync(1, note);
      } catch {}
    }
    void server.close().finally(() => {
      process.exit(code);
    });
  };

  process.on('SIGINT', () => stop(130));
  process.on('SIGTERM', () => stop(143));
  process.on('exit', () => removeRegistry(roots));

  announce(server.url, `difftab: read-only view of ${scope}. Press Ctrl+C to stop.`);
}
