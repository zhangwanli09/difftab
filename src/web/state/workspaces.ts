import { batch, computed, signal } from '@preact/signals';
import type { RepoState, Workspace } from '../../server/shared/protocol';
import { setIn } from './immutable';

export const workspaces = signal<readonly Workspace[]>([]);
export const activeWorkspace = signal('');
export const repoState = signal<RepoState | null>(null);
export const states = signal<ReadonlyMap<string, RepoState>>(new Map());
export const unavailable = signal<ReadonlySet<string>>(new Set());
export const activeState = computed(() => stateFor(activeWorkspace.value));
export const allFiles = computed(() =>
  workspaces.value.length
    ? workspaces.value.flatMap(({ id }) => stateFor(id)?.files ?? [])
    : (repoState.value?.files ?? []),
);

export function stateFor(id: string) {
  if (!id) return repoState.value;
  return unavailable.value.has(id) ? null : (states.value.get(id) ?? null);
}

export function updateWorkspace(id: string, state: RepoState | null) {
  batch(() => {
    const failed = new Set(unavailable.value);
    if (state) {
      failed.delete(id);
      states.value = setIn(states.value, id, state);
    } else failed.add(id);
    if (unavailable.value.size !== failed.size) unavailable.value = failed;
  });
}

// Git 路径与对象名都不含 NUL，单工作区沿用原键。
export const scoped = (id: string, value: string) => (id ? `${id}\0${value}` : value);
export const local = (key: string) => key.slice(key.indexOf('\0') + 1);
export const owner = (key: string) => key.substring(0, key.indexOf('\0'));
export const workspaceName = (key: string) =>
  workspaces.value.find((w) => w.id === owner(key))?.name;
export function scopeFile<T extends { path: string; oldPath?: string }>(id: string, file: T): T {
  return {
    ...file,
    path: scoped(id, file.path),
    ...(file.oldPath ? { oldPath: scoped(id, file.oldPath) } : {}),
  };
}
export function workspaceUrl(url: string, id: string) {
  return id ? `${url + (url.includes('?') ? '&' : '?')}workspace=${encodeURIComponent(id)}` : url;
}
export function pathQuery(path: string) {
  const query = new URLSearchParams({ path: local(path) });
  const id = owner(path);
  if (id) query.set('workspace', id);
  return query;
}
