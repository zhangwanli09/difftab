import { signal } from '@preact/signals';
import { toggleIn } from './immutable';
import type { ChangeGroupId } from './store';
import { local } from './workspaces';

export type ChangeView = 'list' | 'tree';

export const changeView = signal<ChangeView>('list');

export function toggleChangeView(): void {
  changeView.value = changeView.value === 'list' ? 'tree' : 'list';
}

export const collapsedChangeDirs = signal<ReadonlySet<string>>(new Set());

export type ChangeTreeScope = ChangeGroupId | `commit:${string}`;

const collapseKey = (scope: ChangeTreeScope, path: string): string => `${scope}:${path}`;

export const isChangeDirCollapsed = (scope: ChangeTreeScope, path: string): boolean =>
  collapsedChangeDirs.value.has(collapseKey(scope, path));

export function toggleChangeDir(scope: ChangeTreeScope, path: string): void {
  collapsedChangeDirs.value = toggleIn(collapsedChangeDirs.value, collapseKey(scope, path));
}

export interface HasPath {
  path: string;
}

export interface ChangeDirNode<T extends HasPath> {
  kind: 'directory';
  name: string;
  path: string;
  children: readonly ChangeNode<T>[];
}

export interface ChangeFileNode<T extends HasPath> {
  kind: 'file';
  file: T;
}

export type ChangeNode<T extends HasPath> = ChangeDirNode<T> | ChangeFileNode<T>;

interface Building<T extends HasPath> {
  name: string;
  path: string;
  dirs: Map<string, Building<T>>;
  files: ChangeFileNode<T>[];
}

const building = <T extends HasPath>(name: string, path: string): Building<T> => ({
  name,
  path,
  dirs: new Map(),
  files: [],
});

function finish<T extends HasPath>({ dirs, files }: Building<T>): ChangeNode<T>[] {
  const nodes: ChangeNode<T>[] = [...dirs.values()].map((dir) =>
    compact({ kind: 'directory', name: dir.name, path: dir.path, children: finish(dir) }),
  );
  return nodes.concat(files);
}

function compact<T extends HasPath>(node: ChangeDirNode<T>): ChangeDirNode<T> {
  const only = node.children.length === 1 ? node.children[0] : undefined;
  if (only === undefined || only.kind !== 'directory') return node;
  return { ...only, name: `${node.name}/${only.name}` };
}

export function buildChangeTree<T extends HasPath>(files: readonly T[]): ChangeNode<T>[] {
  const root = building<T>('', '');
  for (const file of files) {
    const segments = file.path.split('/').slice(0, -1);
    let level = root;
    let path = '';
    for (const segment of segments) {
      path = path === '' ? segment : `${path}/${segment}`;
      let dir = level.dirs.get(segment);
      if (dir === undefined) {
        dir = building(local(segment), path);
        level.dirs.set(segment, dir);
      }
      level = dir;
    }
    level.files.push({ kind: 'file', file });
  }
  return finish(root);
}
