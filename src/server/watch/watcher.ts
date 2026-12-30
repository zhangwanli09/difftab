import { type FSWatcher, statSync, watch } from 'node:fs';
import { join } from 'node:path';
import type { WatchState } from '../shared/protocol.ts';
import { isIgnored } from './ignore.ts';
import { initialMode, type WatchTier } from './tier.ts';

export const DEBOUNCE_MS = 150;

export const POLL_MS = 1500;

export const SAFETY_POLL_MS = 30_000;

export interface WatcherOptions {
  gitDir: string;
  repoRoot: string;
  tier: WatchTier;
  onChange: () => void;
  pollStatus: () => Promise<string>;
  onDegrade: (cause: Error) => void;
  debounceMs?: number;
  pollMs?: number;
  safetyPollMs?: number;
}

export interface WatchHandle {
  close(): void;
  readonly size: number;
  readonly mode: WatchState['mode'];
}

export function gitWatchDirs(gitDir: string): string[] {
  const dirs: string[] = [];
  for (const rel of ['', 'refs', 'refs/heads', 'refs/remotes']) {
    const dir = rel === '' ? gitDir : join(gitDir, ...rel.split('/'));
    try {
      if (statSync(dir).isDirectory()) dirs.push(dir);
    } catch {}
  }
  return dirs;
}

type IgnoringWatchOptions = {
  recursive: true;
  persistent: false;
  ignore: (path: string) => boolean;
};

export function createWatcher(options: WatcherOptions): WatchHandle {
  const {
    gitDir,
    repoRoot,
    tier,
    onChange,
    pollStatus,
    onDegrade,
    debounceMs = DEBOUNCE_MS,
    pollMs = POLL_MS,
    safetyPollMs = SAFETY_POLL_MS,
  } = options;

  const gitWatchers: FSWatcher[] = [];
  let workspaceWatcher: FSWatcher | null = null;
  let timer: NodeJS.Timeout | null = null;
  let pollTimer: NodeJS.Timeout | null = null;
  let failed = false;
  let lastSnapshot: string | null = null;
  let polling = false;
  let pollLoopStarted = false;
  let pollInFlight = false;
  let closed = false;

  const schedule = () => {
    if (closed || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, debounceMs);
    timer.unref();
  };

  const pollOnce = async () => {
    pollInFlight = true;
    try {
      const snapshot = await pollStatus();
      if (closed) {
        pollInFlight = false;
        return;
      }
      if (failed || (lastSnapshot !== null && snapshot !== lastSnapshot)) schedule();
      failed = false;
      lastSnapshot = snapshot;
    } catch {
      if (!failed) schedule();
      failed = true;
    }
    pollInFlight = false;
    if (closed) return;
    armPoll();
  };

  const armPoll = () => {
    if (closed) return;
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => void pollOnce(), polling ? pollMs : safetyPollMs);
    pollTimer.unref();
  };

  const startPolling = () => {
    if (pollLoopStarted) return;
    pollLoopStarted = true;
    void pollOnce();
  };

  const usePolling = (cause: Error | null) => {
    if (closed || polling) return;
    polling = true;
    if (!pollLoopStarted) startPolling();
    else if (!pollInFlight) armPoll();
    if (cause) onDegrade(cause);
  };

  const toError = (cause: unknown): Error =>
    cause instanceof Error ? cause : new Error(String(cause));

  if (initialMode(tier) === 'polling') {
    usePolling(null);
  } else {
    startPolling();
  }

  for (const dir of gitWatchDirs(gitDir)) {
    const primary = dir === gitDir;
    try {
      const w = watch(dir, { persistent: false }, () => schedule());
      w.on('error', (cause: Error) => {
        const at = gitWatchers.indexOf(w);
        if (at !== -1) gitWatchers.splice(at, 1);
        if (!closed && primary) usePolling(cause);
      });
      gitWatchers.push(w);
    } catch (cause) {
      if (primary) usePolling(toError(cause));
    }
  }

  if (tier !== 'C') {
    try {
      const handler = (_event: string, filename: string | Buffer | null) => {
        if (tier === 'B' && typeof filename === 'string' && isIgnored(filename)) return;
        schedule();
      };

      const options: IgnoringWatchOptions | { recursive: true; persistent: false } =
        tier === 'A'
          ? { recursive: true, persistent: false, ignore: isIgnored }
          : { recursive: true, persistent: false };
      const w = watch(repoRoot, options, handler);

      w.on('error', (cause: Error) => {
        w.close();
        workspaceWatcher = null;
        if (!closed) usePolling(cause);
      });
      workspaceWatcher = w;
    } catch (cause) {
      usePolling(toError(cause));
    }
  }

  return {
    get size() {
      return gitWatchers.length;
    },
    get mode() {
      return polling ? 'polling' : 'native';
    },
    close() {
      closed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      for (const w of gitWatchers) w.close();
      gitWatchers.length = 0;
      workspaceWatcher?.close();
      workspaceWatcher = null;
    },
  };
}
