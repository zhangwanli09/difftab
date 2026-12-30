import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Roots, rootsDigest, setKey } from '../http/roots.ts';

export interface RegistryEntry {
  pid: number;
  port: number;
  token: string;
  repoRoot: string;
  repoRoots?: string[];
  startedAt: number;
}

function registryDir(): string {
  return join(tmpdir(), 'difftab');
}

export function matchesRoots(
  entry: { repoRoot?: string; repoRoots?: string[] },
  expected: Roots,
): boolean {
  const valid = (root: unknown): root is string =>
    typeof root === 'string' && root !== '' && !root.includes('\0');
  if (!valid(entry.repoRoot)) return false;
  const roots = entry.repoRoots;
  if (roots === undefined) return setKey(entry.repoRoot) === setKey(expected);
  return (
    Array.isArray(roots) &&
    roots[0] === entry.repoRoot &&
    roots.every(valid) &&
    setKey(roots) === setKey(expected)
  );
}

export function registryPath(repoRoot: Roots): string {
  const hash = rootsDigest(repoRoot).slice(0, 32);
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
  const path = registryPath(entry.repoRoots ?? entry.repoRoot);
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

export function readRegistry(repoRoot: Roots): RegistryEntry | null {
  try {
    const raw = readFileSync(registryPath(repoRoot), 'utf8');
    const parsed = JSON.parse(raw) as Partial<RegistryEntry>;
    if (!matchesRoots(parsed, repoRoot)) return null;
    if (typeof parsed.token !== 'string' || parsed.token === '') return null;
    if (!Number.isInteger(parsed.port) || (parsed.port ?? 0) <= 0 || (parsed.port ?? 0) > 65_535) {
      return null;
    }
    return parsed as RegistryEntry;
  } catch {
    return null;
  }
}

export function removeRegistry(repoRoot: Roots): void {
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
