export const IDLE_EXIT_MS = 45_000;

export const IDLE_ENV = 'DIFFTAB_IDLE_MS';

export class IdleConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdleConfigError';
  }
}

export function resolveIdleMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[IDLE_ENV];
  if (raw === undefined || raw === '') return IDLE_EXIT_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new IdleConfigError(
      `${IDLE_ENV} must be a positive number of milliseconds, got "${raw}"`,
    );
  }
  return parsed;
}

export interface IdleWatchdogOptions {
  idleMs: number;
  hasClients: () => boolean;
  onIdle: () => void;
}

export interface IdleWatchdog {
  touch(): void;
  stop(): void;
}

export function createIdleWatchdog(options: IdleWatchdogOptions): IdleWatchdog {
  const { idleMs, hasClients, onIdle } = options;
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;

  const disarm = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  };

  return {
    touch() {
      disarm();
      if (stopped || hasClients()) return;
      timer = setTimeout(() => {
        timer = null;
        if (stopped || hasClients()) return;
        onIdle();
      }, idleMs);
      timer.unref();
    },
    stop() {
      stopped = true;
      disarm();
    },
  };
}
