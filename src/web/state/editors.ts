import { batch, computed, type ReadonlySignal, type Signal, signal } from '@preact/signals';
import { type DiffOutputFormat, outputFormatOf, SIDE_BY_SIDE_MIN_WIDTH } from './layout';
import { activeWorkspace, owner } from './workspaces';

interface EditorBase {
  readonly path: string;
  readonly pinned: boolean;
}

export type DiffContext = 'hunks' | 'full' | 'unavailable';

interface PatchEditor {
  readonly context?: DiffContext;
}

export type Editor =
  | (EditorBase & { readonly kind: 'file' })
  | (EditorBase & PatchEditor & { readonly kind: 'diff' })
  | (EditorBase &
      PatchEditor & {
        readonly kind: 'commit';
        readonly sha: string;
        readonly oldPath?: string | undefined;
      })
  | (EditorBase & {
      readonly kind: 'commit-changes';
      readonly sha: string;
      readonly subject: string;
    })
  | (EditorBase & {
      readonly kind: 'changes';
    });

export type EditorKind = Editor['kind'];

export type EditorKey = `${EditorKind}:${string}`;

export function editorKey(kind: 'diff' | 'file', path: string): EditorKey;
export function editorKey(kind: 'commit', path: string, sha: string): EditorKey;
export function editorKey(kind: 'commit-changes', sha: string): EditorKey;
export function editorKey(kind: 'changes', path?: string): EditorKey;
export function editorKey(kind: EditorKind, path = '', sha?: string): EditorKey {
  return sha === undefined ? `${kind}:${path}` : `${kind}:${sha}:${path}`;
}
export function keyOf(editor: Editor): EditorKey {
  switch (editor.kind) {
    case 'commit':
      return editorKey(editor.kind, editor.path, editor.sha);
    case 'commit-changes':
      return editorKey(editor.kind, editor.sha);
    case 'changes':
      return editorKey(editor.kind, editor.path);
    default:
      return editorKey(editor.kind, editor.path);
  }
}

export const worktreePathOf = (editor: Editor): string | null =>
  editor.kind === 'diff' || editor.kind === 'file' ? editor.path : null;

export function filePathOf(editor: Editor): string | null {
  switch (editor.kind) {
    case 'diff':
    case 'file':
    case 'commit':
      return editor.path;
    case 'commit-changes':
    case 'changes':
      return null;
  }
}

const replaceAt = (list: readonly Editor[], index: number, editor: Editor): Editor[] =>
  list.map((item, i) => (i === index ? editor : item));

const indexOfKey = (list: readonly Editor[], key: EditorKey): number =>
  list.findIndex((editor) => keyOf(editor) === key);

export interface EditorGroup {
  readonly id: number;
  readonly editors: Signal<readonly Editor[]>;
  readonly activeKey: Signal<EditorKey | null>;
  readonly active: ReadonlySignal<Editor | null>;
  readonly width: Signal<number>;
  readonly format: ReadonlySignal<DiffOutputFormat>;
}

let nextGroupId = 0;

function createGroup(): EditorGroup {
  const editors = signal<readonly Editor[]>([]);
  const activeKey = signal<EditorKey | null>(null);
  const width = signal(SIDE_BY_SIDE_MIN_WIDTH);
  return {
    id: nextGroupId++,
    editors,
    activeKey,
    active: computed(() => {
      const key = activeKey.value;
      return key === null ? null : (editors.value[indexOfKey(editors.value, key)] ?? null);
    }),
    width,
    format: outputFormatOf(width),
  };
}

const firstGroup = createGroup();

export const groups = signal<readonly EditorGroup[]>([firstGroup]);

export const activeGroup = signal<EditorGroup>(firstGroup);

const MAX_GROUPS = 2;

export const canSplit = (group: EditorGroup): boolean =>
  groups.value.length < MAX_GROUPS && group.editors.value.length > 1;

export const editors = computed<readonly Editor[]>(() => activeGroup.value.editors.value);
export const activeEditorKey = computed<EditorKey | null>(() => activeGroup.value.activeKey.value);
export const activeEditor = computed<Editor | null>(() => activeGroup.value.active.value);

export const visibleEditors = computed<readonly Editor[]>(() => {
  const seen = new Map<EditorKey, Editor>();
  for (const group of groups.value) {
    const editor = group.active.value;
    if (editor !== null && !seen.has(keyOf(editor))) seen.set(keyOf(editor), editor);
  }
  return [...seen.values()];
});

export const activeEditorPath = computed<string | null>(() => {
  const editor = activeEditor.value;
  return editor === null ? null : worktreePathOf(editor);
});

export const draggingEditor = signal<{
  readonly group: EditorGroup;
  readonly key: EditorKey;
} | null>(null);

export const groupFocusRequest = signal<{ readonly group: EditorGroup } | null>(null);

export function resetGroups(): void {
  const group = createGroup();
  batch(() => {
    groups.value = [group];
    activeGroup.value = group;
    draggingEditor.value = null;
    groupFocusRequest.value = null;
  });
}

export const revealRequest = signal<{ readonly path: string; readonly line: number } | null>(null);

export function setReveal(path: string, line?: number): void {
  if (line !== undefined) revealRequest.value = { path, line };
  else if (revealPending(path)) revealRequest.value = null;
}

export const revealPending = (path: string): boolean => revealRequest.value?.path === path;

export function openEditor(kind: 'diff' | 'file', path: string, pinned = false): Editor | null {
  return open({ kind, path, pinned }, activeGroup.value);
}

export function openCommitEditor(
  sha: string,
  path: string,
  oldPath?: string,
  pinned = false,
): Editor | null {
  return open({ kind: 'commit', path, pinned, sha, oldPath }, activeGroup.value);
}

export function openCommitChangesEditor(
  sha: string,
  subject: string,
  pinned = false,
): Editor | null {
  return open({ kind: 'commit-changes', path: sha, pinned, sha, subject }, activeGroup.value);
}

export function openChangesEditor(pinned = false, path = ''): Editor | null {
  return open({ kind: 'changes', path, pinned }, activeGroup.value);
}

export function follow(editor: Editor | null) {
  const id = editor && owner(editor.path);
  if (id) activeWorkspace.value = id;
}

function open(next: Editor, group: EditorGroup): Editor | null {
  const key = keyOf(next);
  const { pinned } = next;
  const list = group.editors.value;
  let replaced: Editor | null = null;
  batch(() => {
    if (indexOfKey(list, key) === -1) {
      const previewIndex = pinned ? -1 : list.findIndex((editor) => !editor.pinned);
      const preview = list[previewIndex];
      if (preview === undefined) {
        group.editors.value = [...list, next];
      } else {
        replaced = preview;
        group.editors.value = replaceAt(list, previewIndex, next);
      }
      syncContext(key);
    } else if (pinned) {
      pinEditor(key, group);
    }
    follow(next);
    group.activeKey.value = key;
    activeGroup.value = group;
  });
  return replaced;
}

export function pinEditor(key: EditorKey, group = activeGroup.value): void {
  const list = group.editors.value;
  const index = indexOfKey(list, key);
  const existing = list[index];
  if (existing === undefined || existing.pinned) return;
  group.editors.value = replaceAt(list, index, { ...existing, pinned: true });
}

export function focusEditor(key: EditorKey, group = activeGroup.value): Editor | null {
  const editor = group.editors.value[indexOfKey(group.editors.value, key)];
  if (editor !== undefined) {
    batch(() => {
      follow(editor);
      group.activeKey.value = key;
      activeGroup.value = group;
    });
  }
  return editor ?? null;
}

export function removeEditor(key: EditorKey, group = activeGroup.value): Editor | null {
  const list = group.editors.value;
  const index = indexOfKey(list, key);
  const wasActive = activeGroup.value === group && group.activeKey.value === key;
  const removed = list[index];
  if (removed === undefined) return null;
  const next = list.filter((_, i) => i !== index);
  batch(() => {
    group.editors.value = next;
    if (group.activeKey.value === key) {
      const neighbour = next[index] ?? next[index - 1] ?? null;
      group.activeKey.value = neighbour === null ? null : keyOf(neighbour);
    }
    if (next.length === 0) closeGroup(group);
    if (wasActive) follow(activeEditor.value);
  });
  return removed;
}

function closeGroup(group: EditorGroup): void {
  const rest = groups.value.filter((g) => g !== group);
  const survivor = rest[0];
  if (survivor === undefined || rest.length === groups.value.length) return;
  batch(() => {
    groups.value = rest;
    if (activeGroup.value === group) activeGroup.value = survivor;
  });
}

export function moveEditor(
  from: EditorGroup,
  key: EditorKey,
  to: EditorGroup,
  index?: number,
): Editor | null {
  if (from === to) return null;
  const moved = from.editors.value[indexOfKey(from.editors.value, key)];
  if (moved === undefined) return null;
  return batch(() => {
    const landed = land(moved, to, index);
    removeEditor(key, from);
    return landed;
  });
}

function land(editor: Editor, to: EditorGroup, index?: number): Editor {
  const key = keyOf(editor);
  const list = to.editors.value;
  const existingIndex = indexOfKey(list, key);
  const existing = list[existingIndex];
  const landed: Editor = { ...(existing ?? editor), pinned: true };
  const at = index === undefined ? list.length : Math.max(0, Math.min(index, list.length));
  to.editors.value =
    existing === undefined
      ? [...list.slice(0, at), landed, ...list.slice(at)]
      : replaceAt(list, existingIndex, landed);
  to.activeKey.value = key;
  activeGroup.value = to;
  follow(landed);
  return landed;
}

export type SplitSide = 'left' | 'right';

export function splitEditor(from: EditorGroup, key: EditorKey, side: SplitSide): Editor | null {
  if (!canSplit(from) || indexOfKey(from.editors.value, key) === -1) return null;
  return batch(() => moveEditor(from, key, addGroup(side)));
}

function addGroup(side: SplitSide): EditorGroup {
  const group = createGroup();
  groups.value = side === 'left' ? [group, ...groups.value] : [...groups.value, group];
  return group;
}

export function splitActiveEditor(): Editor | null {
  const from = activeGroup.value;
  const editor = from.active.value;
  if (editor === null) return null;
  return batch(() => {
    const to = groups.value.find((group) => group !== from) ?? addGroup('right');
    groupFocusRequest.value = { group: to };
    return land(editor, to);
  });
}

export function renameEditor(
  kind: 'diff' | 'file',
  from: string,
  to: string,
  group = activeGroup.value,
): void {
  const fromKey = editorKey(kind, from);
  const toKey = editorKey(kind, to);
  const list = group.editors.value;
  const index = indexOfKey(list, fromKey);
  const renamed = list[index];
  if (renamed === undefined) return;
  const survivorIndex = indexOfKey(list, toKey);
  const survivor = list[survivorIndex];
  batch(() => {
    if (survivor === undefined) {
      group.editors.value = replaceAt(list, index, { ...renamed, path: to });
    } else {
      const pinned = survivor.pinned || renamed.pinned;
      const merged: Editor =
        survivor.kind === 'diff'
          ? { ...survivor, pinned, context: laterContext(survivor, renamed) }
          : { ...survivor, pinned };
      group.editors.value = replaceAt(list, survivorIndex, merged).filter((_, i) => i !== index);
    }
    if (group.activeKey.value === fromKey) group.activeKey.value = toKey;
    syncContext(toKey);
  });
}

const CONTEXT_RANK: Record<DiffContext, number> = { hunks: 0, full: 1, unavailable: 2 };

export function findEditor(key: EditorKey): Editor | undefined {
  const preferred = activeGroup.value;
  for (const group of [preferred, ...groups.value.filter((g) => g !== preferred)]) {
    const editor = group.editors.value[indexOfKey(group.editors.value, key)];
    if (editor !== undefined) return editor;
  }
  return undefined;
}

export const isOpenAnywhere = (key: EditorKey): boolean =>
  groups.value.some((group) => indexOfKey(group.editors.value, key) !== -1);

export const isPatchEditor = (
  editor: Editor | null | undefined,
): editor is Extract<Editor, { kind: 'diff' | 'commit' }> =>
  editor?.kind === 'diff' || editor?.kind === 'commit';

export const contextOf = (editor: Editor | undefined): DiffContext =>
  isPatchEditor(editor) ? (editor.context ?? 'hunks') : 'hunks';

function laterContext(a: Editor, b: Editor): DiffContext {
  const [x, y] = [contextOf(a), contextOf(b)];
  return CONTEXT_RANK[y] > CONTEXT_RANK[x] ? y : x;
}

export function setEditorContext(key: EditorKey, context: DiffContext): void {
  batch(() => {
    for (const group of groups.value) {
      const list = group.editors.value;
      const index = indexOfKey(list, key);
      const editor = list[index];
      if (!isPatchEditor(editor) || contextOf(editor) === context) continue;
      group.editors.value = replaceAt(list, index, { ...editor, context });
    }
  });
}

function syncContext(key: EditorKey): void {
  let context: DiffContext | null = null;
  for (const group of groups.value) {
    const editor = group.editors.value[indexOfKey(group.editors.value, key)];
    if (!isPatchEditor(editor)) continue;
    const own = contextOf(editor);
    if (context === null || CONTEXT_RANK[own] > CONTEXT_RANK[context]) context = own;
  }
  if (context !== null) setEditorContext(key, context);
}
