import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

export function normalizeRepoKey(repoRoot: string): string {
  const abs = resolve(repoRoot);
  try {
    return realpathSync.native(abs);
  } catch {
    return abs;
  }
}

export type Roots = string | readonly string[];

export function setKey(roots: Roots): string {
  if (typeof roots === 'string') return normalizeRepoKey(roots);
  const keys = [...new Set(roots.map(normalizeRepoKey))].sort();
  return keys.join('\0');
}

export function rootsDigest(roots: Roots): string {
  return createHash('sha256').update(setKey(roots)).digest('hex');
}
