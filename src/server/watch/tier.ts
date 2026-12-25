import type { WatchState } from '../shared/protocol.ts';

export type WatchTier = 'A' | 'B' | 'C';

const IGNORE_SINCE = { major: 24, minor: 14, patch: 0 };

export const TIER_ENV = 'DIFFTAB_WATCH_TIER';

export class WatchTierError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WatchTierError';
  }
}

function parseNodeVersion(
  version: string,
): { major: number; minor: number; patch: number; prerelease: boolean } | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(-.*)?$/.exec(version.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] !== undefined,
  };
}

export function supportsIgnoreOption(nodeVersion: string): boolean {
  const v = parseNodeVersion(nodeVersion);
  if (!v) return false;
  if (v.major !== IGNORE_SINCE.major) return v.major > IGNORE_SINCE.major;
  if (v.minor !== IGNORE_SINCE.minor) return v.minor > IGNORE_SINCE.minor;
  if (v.patch !== IGNORE_SINCE.patch) return v.patch > IGNORE_SINCE.patch;
  return !v.prerelease;
}

export function detectTier(nodeVersion: string, platform: string): WatchTier {
  if (supportsIgnoreOption(nodeVersion)) return 'A';
  return platform === 'linux' ? 'C' : 'B';
}

function forcedTier(env: NodeJS.ProcessEnv): WatchTier | null {
  const forced = env[TIER_ENV];
  if (forced === undefined || forced.trim() === '') return null;

  const tier = forced.trim().toUpperCase();
  if (tier !== 'A' && tier !== 'B' && tier !== 'C') {
    throw new WatchTierError(`${TIER_ENV} must be one of A, B, C — got ${JSON.stringify(forced)}.`);
  }
  return tier;
}

export function resolveTier(
  env: NodeJS.ProcessEnv = process.env,
  nodeVersion: string = process.versions.node,
  platform: string = process.platform,
): WatchTier {
  return forcedTier(env) ?? detectTier(nodeVersion, platform);
}

export function initialMode(tier: WatchTier): WatchState['mode'] {
  return tier === 'C' ? 'polling' : 'native';
}

export function forcedTierWarning(
  env: NodeJS.ProcessEnv = process.env,
  nodeVersion: string = process.versions.node,
): string | null {
  if (forcedTier(env) !== 'A' || supportsIgnoreOption(nodeVersion)) return null;
  const since = `${IGNORE_SINCE.major}.${IGNORE_SINCE.minor}.${IGNORE_SINCE.patch}`;
  return `${TIER_ENV}=A on Node ${nodeVersion}: fs.watch has no "ignore" option before ${since}, so the recursive watch runs unfiltered — this is not tier A.`;
}
