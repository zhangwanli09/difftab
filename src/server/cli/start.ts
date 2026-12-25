import { writeSync } from 'node:fs';
import { locateRepo } from '../git/repo.ts';
import { startServer } from '../http/server.ts';
import { openBrowser } from './browser.ts';
import { findLiveInstance } from './probe.ts';
import { removeRegistry, writeRegistry } from './registry.ts';

export interface StartOptions {
  cwd: string;
  noOpen: boolean;
}

export async function start(options: StartOptions): Promise<void> {
  function announce(url: string, note: string): void {
    process.stdout.write(`${url}\n`);
    process.stdout.write(`${note}\n`);
    if (!options.noOpen) openBrowser(url);
  }

  const repo = await locateRepo(options.cwd);

  const existing = await findLiveInstance(repo.root);
  if (existing) {
    announce(
      existing.url,
      `difftab: reusing the instance already serving this repository (pid ${existing.pid}).`,
    );
    return;
  }

  const server = await startServer(repo, {
    onIdle: () => stop(0, 'difftab: no tabs left — exiting.\n'),
  });

  writeRegistry({
    pid: process.pid,
    port: server.port,
    token: server.token,
    repoRoot: repo.root,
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
  process.on('exit', () => removeRegistry(repo.root));

  announce(server.url, 'difftab: read-only view of this repository. Press Ctrl+C to stop.');
}
