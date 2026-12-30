import { batch, signal } from '@preact/signals';
import type { TreeEntry, TreePayload } from '../../server/shared/protocol';
import { getJson, latestWins, toMessage } from './http';
import { removeFrom, setIn } from './immutable';
import { owner, pathQuery, scoped, scopeFile } from './workspaces';

export const ROOT = '';

export function ancestorDirs(path: string): string[] {
  const dirs: string[] = [];
  for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
    dirs.push(path.slice(0, slash));
  }
  return dirs;
}

export const treeCache = signal<ReadonlyMap<string, TreeEntry[]>>(new Map());

export const expandedDirs = signal<ReadonlySet<string>>(new Set());

export const treeErrors = signal<ReadonlyMap<string, string>>(new Map());

const dirTickets = latestWins();

export async function loadDir(path: string, force = false): Promise<void> {
  if (!force && dirTickets.pending(path)) return;
  const ticket = dirTickets.claim(path);
  try {
    const query = pathQuery(path);
    const payload = await getJson<TreePayload>(`/api/tree?${query}`);
    if (!dirTickets.isCurrent(ticket, path)) return;
    treeCache.value = setIn(
      treeCache.value,
      path,
      owner(path) ? payload.entries.map((entry) => scopeFile(owner(path), entry)) : payload.entries,
    );
    treeErrors.value = removeFrom(treeErrors.value, path);
  } catch (cause) {
    if (!dirTickets.isCurrent(ticket, path)) return;
    treeErrors.value = setIn(treeErrors.value, path, toMessage(cause));
  } finally {
    dirTickets.release(ticket, path);
  }
}

export function toggleDir(path: string): void {
  const next = new Set(expandedDirs.value);
  if (next.has(path)) {
    next.delete(path);
  } else {
    next.add(path);
    void loadDir(path);
  }
  expandedDirs.value = next;
}

export function collapseAll(): void {
  expandedDirs.value = new Set();
}

export function revealPath(path: string): void {
  const dirs = ancestorDirs(path);
  if (owner(path)) dirs.unshift(scoped(owner(path), ''));
  const missing = dirs.filter((dir) => !expandedDirs.value.has(dir));
  if (missing.length === 0) return;
  for (const dir of missing) {
    void loadDir(dir).then(() => {
      if (treeErrors.value.has(dir)) backOut(dir);
    });
  }
  expandedDirs.value = new Set([...expandedDirs.value, ...missing]);
}

function backOut(dir: string): void {
  batch(() => {
    treeErrors.value = removeFrom(treeErrors.value, dir);
    const next = new Set(expandedDirs.value);
    next.delete(dir);
    expandedDirs.value = next;
  });
}

export function refreshTree(id?: string): void {
  for (const path of [ROOT, ...expandedDirs.value]) {
    if (id !== undefined && owner(path) !== id) continue;
    const cached = treeCache.value.has(path);
    if (cached || treeErrors.value.has(path)) void loadDir(path, cached);
  }
}
