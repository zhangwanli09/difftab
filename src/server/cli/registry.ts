import { createHash } from 'node:crypto';
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export interface RegistryEntry {
  pid: number;
  port: number;
  token: string;
  repoRoot: string;
  startedAt: number;
}

function registryDir(): string {
  return join(tmpdir(), 'difftab');
}

export function normalizeRepoKey(repoRoot: string): string {
  const abs = resolve(repoRoot);
  try {
    return realpathSync.native(abs);
  } catch {
    return abs;
  }
}

export function registryPath(repoRoot: string): string {
  const hash = createHash('sha256').update(normalizeRepoKey(repoRoot)).digest('hex').slice(0, 32);
  return join(registryDir(), `${hash}.json`);
}

function writeExclusive(path: string, payload: string): void {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeFileSync(fd, payload);
  } finally {
    closeSync(fd);
  }
}

export function writeRegistry(entry: RegistryEntry): string {
  const path = registryPath(entry.repoRoot);
  mkdirSync(registryDir(), { recursive: true, mode: 0o700 });

  const payload = JSON.stringify(entry);
  try {
    writeExclusive(path, payload);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause;
    unlinkSync(path);
    writeExclusive(path, payload);
  }
  return path;
}

export function readRegistry(repoRoot: string): RegistryEntry | null {
  try {
    const raw = readFileSync(registryPath(repoRoot), 'utf8');
    const parsed = JSON.parse(raw) as Partial<RegistryEntry>;
    if (typeof parsed.token !== 'string' || parsed.token === '') return null;
    if (!Number.isInteger(parsed.port) || (parsed.port ?? 0) <= 0 || (parsed.port ?? 0) > 65_535) {
      return null;
    }
    return parsed as RegistryEntry;
  } catch {
    return null;
  }
}

export function removeRegistry(repoRoot: string): void {
  const path = registryPath(repoRoot);

  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    return;
  }

  let entry: Partial<RegistryEntry> | null = null;
  try {
    entry = JSON.parse(raw) as Partial<RegistryEntry>;
  } catch {}

  if (!entry || entry.pid !== process.pid) return;

  try {
    unlinkSync(path);
  } catch {}
}
