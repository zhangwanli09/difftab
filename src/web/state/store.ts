import { batch, computed, type Signal, signal } from '@preact/signals';
import {
  type CommitFileEntry,
  type CommitSummary,
  type DiffPayload,
  type FileEntry,
  type FilePayload,
  type FilePreview,
  hasStagedChange,
  hasUnstagedChange,
  type ImagePreview,
  isAbsentFromHead,
  isConflicted,
  isUntracked,
  type RepoState,
  type StatusCode,
  type WorkspaceList,
} from '../../server/shared/protocol';
import { type LineMark, marksOf } from '../diff/marks';
import { parsePatch } from '../diff/parse';
import {
  activeEditor,
  activeGroup,
  contextOf,
  type DiffContext,
  type Editor,
  type EditorGroup,
  type EditorKey,
  editorKey,
  findEditor,
  focusEditor,
  groups,
  isOpenAnywhere,
  isPatchEditor,
  keyOf,
  moveEditor,
  openChangesEditor,
  openCommitChangesEditor,
  openCommitEditor,
  openEditor,
  removeEditor,
  renameEditor,
  revealPending,
  type SplitSide,
  setEditorContext,
  setReveal,
  splitEditor,
  visibleEditors,
} from './editors';
import { ensureCommitDetail, ensureHistory } from './history';
import { DisconnectedError, getJson, latestWins, toMessage } from './http';
import { removeFrom, setIn } from './immutable';
import { refreshSearch } from './search';
import { historyCollapsed } from './sidebar';
import { readStorage, writeStorage } from './storage';
import { ancestorDirs, refreshTree } from './tree';
import {
  activeState,
  activeWorkspace,
  allFiles,
  local,
  owner,
  pathQuery,
  repoState,
  scoped,
  scopeFile,
  stateFor,
  states,
  updateWorkspace,
  workspaces,
  workspaceUrl,
} from './workspaces';

export { repoState };

export const loadError = signal<string | null>(null);

export interface RenameInfo {
  oldPath: string;
}

export type DiffRequestState =
  | { status: 'loading'; rename: RenameInfo | null; options: PatchRequest }
  | {
      status: 'ready';
      rename: RenameInfo | null;
      payload: DiffPayload;
      options: PatchRequest;
      pending?: PatchRequest;
    }
  | { status: 'error'; rename: RenameInfo | null; message: string };

export interface PatchRequest {
  ignoreWhitespace: boolean;
  fullContext: boolean;
}

export const PATCH_DEFAULTS: PatchRequest = { ignoreWhitespace: false, fullContext: false };

const samePatchRequest = (a: PatchRequest, b: PatchRequest) =>
  a.ignoreWhitespace === b.ignoreWhitespace && a.fullContext === b.fullContext;

function needsFetch(state: DiffRequestState | undefined, wanted: PatchRequest): boolean {
  const settledAs = inFlightRequest(state) ?? (state?.status === 'ready' ? state.options : null);
  return settledAs === null || !samePatchRequest(settledAs, wanted);
}

function inFlightRequest(state: DiffRequestState | undefined): PatchRequest | null {
  if (state?.status === 'loading') return state.options;
  return state?.status === 'ready' ? (state.pending ?? null) : null;
}

const IGNORE_WHITESPACE_KEY = 'difftab:ignore-whitespace';
export const ignoreWhitespace = signal(readStorage(IGNORE_WHITESPACE_KEY) === '1');

export const svgPreview = signal(true);

export const markdownPreview = signal(false);

const WORD_WRAP_KEY = 'difftab:word-wrap';
export const wordWrap = signal(readStorage(WORD_WRAP_KEY) === '1');

export interface PreviewAction {
  pressed: boolean;
  toggle: () => void;
}

interface PreviewState<T> extends PreviewAction {
  shown: T | undefined;
}

export type FilePreviewMode = { kind: 'svg'; image: FilePreview } | { kind: 'markdown' };

function previewState<T>(content: T, preference: Signal<boolean>, path?: string): PreviewState<T> {
  const pressed = preference.value && (path === undefined || !revealPending(path));
  return {
    pressed,
    shown: pressed ? content : undefined,
    toggle: () =>
      batch(() => {
        if (!pressed && path !== undefined) setReveal(path);
        preference.value = !pressed;
      }),
  };
}

export function filePreviewOf(
  payload: FilePayload,
  path: string,
): PreviewState<FilePreviewMode> | null {
  if (payload.kind !== 'text') return null;
  if (payload.markdown) return previewState({ kind: 'markdown' }, markdownPreview, path);
  if (!payload.preview) return null;
  return previewState({ kind: 'svg', image: payload.preview }, svgPreview, path);
}

export function diffPreviewOf(payload: DiffPayload): PreviewState<ImagePreview> | null {
  if (!('preview' in payload) || !payload.preview) return null;
  return previewState(payload.preview, svgPreview);
}

const patchRequestOf = (editor: Editor | undefined): PatchRequest => ({
  ignoreWhitespace: ignoreWhitespace.value,
  fullContext: contextOf(editor) === 'full',
});

function setPatchQuery(query: URLSearchParams, options: PatchRequest): void {
  if (options.ignoreWhitespace) query.set('ignoreWhitespace', '1');
  if (options.fullContext) query.set('fullContext', '1');
}

const fetchedAs = (request: PatchRequest, payload: DiffPayload): PatchRequest => ({
  ignoreWhitespace: request.ignoreWhitespace,
  fullContext: payload.kind === 'text' && payload.full,
});

const unavailableAfter = (request: PatchRequest, payload: DiffPayload): boolean =>
  request.fullContext &&
  ((payload.kind === 'text' && !payload.full) || payload.kind === 'too-large');

interface PatchTarget {
  path: string;
  oldPath?: string | undefined;
  sha?: string | undefined;
}

function renameOf(target: PatchTarget): RenameInfo | null {
  return target.oldPath === undefined ? null : { oldPath: local(target.oldPath) };
}

function patchQueryOf({ path, oldPath, sha }: PatchTarget): URLSearchParams {
  const query = pathQuery(path);
  if (oldPath) query.set('oldPath', local(oldPath));
  if (sha !== undefined) query.set('sha', local(sha));
  return query;
}

interface PathCache<T> {
  readonly states: Signal<ReadonlyMap<string, T>>;
  request<R>(
    key: string,
    load: () => Promise<R>,
    ready: (payload: R) => void,
    failed: (cause: unknown) => void,
  ): Promise<void>;
  set(path: string, state: T): void;
  forget(path: string): void;
  forgetWhere(owned: (path: string) => boolean): void;
}

function pathCache<T>(): PathCache<T> {
  const states = signal<ReadonlyMap<string, T>>(new Map());
  const tickets = latestWins();
  return {
    states,
    async request(key, load, ready, failed) {
      const ticket = tickets.claim(key);
      try {
        const payload = await load();
        if (tickets.isCurrent(ticket, key)) ready(payload);
      } catch (cause) {
        if (tickets.isCurrent(ticket, key)) failed(cause);
      } finally {
        tickets.release(ticket, key);
      }
    },
    set(path, state) {
      states.value = setIn(states.value, path, state);
    },
    forget(path) {
      tickets.invalidate(path);
      states.value = removeFrom(states.value, path);
    },
    forgetWhere(owned) {
      if (!someKey(states.value, owned)) return;
      const kept = [...states.value].filter(([path]) => !owned(path));
      for (const path of states.value.keys()) if (owned(path)) tickets.invalidate(path);
      states.value = new Map(kept);
    },
  };
}

function someKey(map: ReadonlyMap<string, unknown>, owned: (key: string) => boolean): boolean {
  for (const key of map.keys()) if (owned(key)) return true;
  return false;
}

const diffCache = pathCache<DiffRequestState>();

export const diffStates = diffCache.states;

export type ChangeCode = Exclude<StatusCode, '.'>;

export function codeOf(entry: FileEntry): ChangeCode | null {
  if (isConflicted(entry)) return 'U';
  if (entry.unstaged !== '.') return entry.unstaged;
  if (entry.staged !== '.') return entry.staged;
  return null;
}

const CODE_RANK: Record<ChangeCode, number> = { U: 0, M: 1, T: 2, R: 3, C: 4, D: 5, A: 6, '?': 7 };

export const codeByPath = computed(() => {
  const codes = new Map<string, ChangeCode>();
  const claim = (path: string, code: ChangeCode) => {
    const current = codes.get(path);
    if (current === undefined || CODE_RANK[code] < CODE_RANK[current]) codes.set(path, code);
  };
  for (const file of allFiles.value) {
    const code = codeOf(file);
    if (code === null) continue;
    claim(file.path, code);
    for (const dir of ancestorDirs(file.path)) claim(dir, code);
  }
  return codes;
});

export type ChangeGroupId = 'conflicted' | 'staged' | 'unstaged';

export interface ChangeGroup {
  id: ChangeGroupId;
  title: string;
  files: FileEntry[];
}

const segmentCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function comparePaths(a: string, b: string): number {
  const left = a.split('/');
  const right = b.split('/');
  const lastLeft = left.length - 1;
  const lastRight = right.length - 1;
  for (let k = 0; ; k++) {
    const endLeft = k === lastLeft;
    const endRight = k === lastRight;
    if (endLeft !== endRight) return endLeft ? -1 : 1;
    const l = left[k] ?? '';
    const r = right[k] ?? '';
    const order = segmentCollator.compare(l, r) || (l < r ? -1 : l > r ? 1 : 0);
    if (order !== 0) return order;
    if (endLeft) return 0;
  }
}

const sortedByPath = (files: readonly FileEntry[]): FileEntry[] =>
  [...files].sort((a, b) => comparePaths(a.path, b.path));

export function groupFiles(files: readonly FileEntry[]): ChangeGroup[] {
  return [
    { id: 'conflicted', title: 'Merge Changes', files: sortedByPath(files.filter(isConflicted)) },
    { id: 'staged', title: 'Staged Changes', files: sortedByPath(files.filter(hasStagedChange)) },
    {
      id: 'unstaged',
      title: 'Changes',
      files: sortedByPath(files.filter((f) => hasUnstagedChange(f) || isUntracked(f))),
    },
  ];
}

export function changesFilesOf(files: readonly FileEntry[]): FileEntry[] {
  const seen = new Set<string>();
  const ordered: FileEntry[] = [];
  for (const group of groupFiles(files)) {
    for (const file of group.files) {
      if (seen.has(file.path)) continue;
      seen.add(file.path);
      ordered.push(file);
    }
  }
  return ordered;
}

const stateTickets = latestWins();

export async function loadState(id = ''): Promise<boolean> {
  if (!id && workspaces.value.length) {
    const results = await Promise.all(workspaces.value.map((w) => loadState(w.id)));
    return results.some(Boolean);
  }
  const ticket = stateTickets.claim(id);
  try {
    const state = await getJson<RepoState | WorkspaceList>(workspaceUrl('/api/state', id));
    if (!stateTickets.isCurrent(ticket, id)) return false;
    if ('workspaces' in state) {
      batch(() => {
        workspaces.value = state.workspaces;
        activeWorkspace.value = state.workspaces[0]?.id ?? '';
        loadError.value = null;
      });
      await Promise.all(state.workspaces.map((w) => loadState(w.id)));
      return true;
    }
    if (id) {
      updateWorkspace(id, { ...state, files: state.files.map((file) => scopeFile(id, file)) });
      return true;
    }
    repoState.value = state;
    loadError.value = null;
    return true;
  } catch (cause) {
    if (!stateTickets.isCurrent(ticket, id)) return false;
    if (!id) loadError.value = toMessage(cause);
    else if (!(cause instanceof DisconnectedError)) updateWorkspace(id, null);
    return false;
  }
}

function forget(editor: Editor | null): void {
  if (editor === null || isOpenAnywhere(keyOf(editor))) return;
  switch (editor.kind) {
    case 'diff':
      diffCache.forget(editor.path);
      return;
    case 'file':
      fileCache.forget(editor.path);
      fileMarksCache.forget(editor.path);
      return;
    case 'commit':
      commitDiffCache.forget(keyOf(editor));
      return;
    case 'commit-changes':
      forgetCommitChanges(editor.sha);
      return;
    case 'changes':
      changeSegments.forgetWhere(
        (path) =>
          (!editor.path || owner(path) === owner(editor.path)) &&
          !isOpenAnywhere(editorKey('changes')) &&
          !isOpenAnywhere(editorKey('changes', scoped(owner(path), ''))),
      );
      return;
  }
}

export function loadDiff(entry: FileEntry): Promise<void> {
  const { path } = entry;
  const rename = renameOf(entry);
  const key = editorKey('diff', path);
  const options = patchRequestOf(findEditor(key));
  return diffCache.request(
    path,
    () => {
      if (diffStates.value.get(path)?.status !== 'ready')
        diffCache.set(path, { status: 'loading', rename, options });
      const query = patchQueryOf(entry);
      setPatchQuery(query, options);
      return getJson<DiffPayload>(`/api/diff?${query}`);
    },
    (payload) =>
      batch(() => {
        diffCache.set(path, {
          status: 'ready',
          rename,
          payload,
          options: fetchedAs(options, payload),
        });
        if (unavailableAfter(options, payload)) setEditorContext(key, 'unavailable');
      }),
    (cause) => diffCache.set(path, { status: 'error', rename, message: toMessage(cause) }),
  );
}

export function selectFile(entry: FileEntry): void {
  forget(openEditor('diff', entry.path));
  void loadDiff(entry);
}

export async function refresh(id = ''): Promise<void> {
  if (!id && workspaces.value.length) {
    await Promise.all(workspaces.value.map((w) => refresh(w.id)));
    return;
  }
  if (id && !workspaces.value.some((w) => w.id === id)) return;

  if (activeTab.value === 'files') refreshTree(id);
  const search = refreshSearch(activeTab.value === 'search', id);
  const fetchedFiles = new Set<string>();
  for (const editor of visibleEditors.value) {
    if (editor.kind !== 'file' || owner(editor.path) !== id) continue;
    fetchedFiles.add(editor.path);
    void loadFile(editor.path);
  }

  if (!(await loadState(id))) return;
  const before = id ? new Set(visibleEditors.value.map(keyOf)) : null;
  const history =
    activeWorkspace.value === id && historyVisible.value ? ensureHistory(activeState.value) : null;
  const files = stateFor(id)?.files ?? [];
  const byPath = new Map(files.map((file) => [file.path, file]));
  const byOldPath = new Map(
    files.flatMap((file) => (file.oldPath === undefined ? [] : [[file.oldPath, file] as const])),
  );
  batch(() => {
    const dropped: Editor[] = [];
    for (const group of groups.value) {
      for (const editor of group.editors.value) {
        if (editor.kind !== 'diff' || owner(editor.path) !== id) continue;
        const entry = byPath.get(editor.path) ?? byOldPath.get(editor.path);
        if (entry === undefined) {
          removeEditor(keyOf(editor), group);
          dropped.push(editor);
        } else if (entry.path !== editor.path) {
          renameEditor('diff', editor.path, entry.path, group);
          dropped.push(editor);
        }
      }
    }
    for (const editor of dropped) forget(editor);
    changeSegments.forgetWhere((path) => owner(path) === id && !byPath.has(path));
  });

  const fetches = visibleEditors.value
    .filter((editor) => owner(editor.path) === id || (before && !before.has(keyOf(editor))))
    .map((editor) =>
      editor.kind === 'file' && fetchedFiles.has(editor.path)
        ? loadFileMarks(editor.path)
        : refetch(editor),
    );
  await Promise.all([history, ...fetches, search]);
}

export function activateEditor(key: EditorKey, group = activeGroup.value): void {
  const editor = focusEditor(key, group);
  if (editor !== null) void refetch(editor);
}

function refetch(editor: Editor): Promise<void> {
  if (editor.kind === 'changes') return Promise.resolve();
  if (editor.kind === 'commit-changes') {
    ensureCommitDetail(editor.sha);
    return Promise.resolve();
  }
  if (editor.kind === 'commit') {
    return needsFetch(commitDiffStates.value.get(keyOf(editor)), patchRequestOf(editor))
      ? loadCommitDiff(editor)
      : Promise.resolve();
  }
  if (editor.kind === 'file') return loadFileTab(editor.path);
  const entry = entryOf(editor);
  return entry === undefined ? Promise.resolve() : loadDiff(entry);
}

const entryOf = (editor: Editor): FileEntry | undefined => entryByPath.value.get(editor.path);

export function closeEditor(key: EditorKey, group = activeGroup.value): void {
  const before = group.active.value;
  const removed = removeEditor(key, group);
  if (removed === null) return;
  forget(removed);
  const after = group.active.value;
  if (after !== null && after !== before) void refetch(after);
}

export function moveEditorTo(
  from: EditorGroup,
  key: EditorKey,
  to: EditorGroup,
  index?: number,
): void {
  refetchAfterMove(from, () => moveEditor(from, key, to, index));
}

export function splitEditorTo(from: EditorGroup, key: EditorKey, side: SplitSide): void {
  refetchAfterMove(from, () => splitEditor(from, key, side));
}

function refetchAfterMove(from: EditorGroup, move: () => Editor | null): void {
  const before = from.active.value;
  const landed = move();
  if (landed === null) return;
  if (before === null || keyOf(before) !== keyOf(landed)) void refetch(landed);
  const after = from.active.value;
  if (after !== null && after !== before) void refetch(after);
}

export const activeTab = signal<'changes' | 'files' | 'search'>('changes');

export const historyVisible = computed(
  () => activeTab.value === 'changes' && !historyCollapsed.value && activeState.value !== null,
);

export type FileRequestState =
  | { status: 'loading' }
  | { status: 'ready'; payload: FilePayload }
  | { status: 'error'; message: string };

const fileCache = pathCache<FileRequestState>();

export const fileStates = fileCache.states;

export function loadFile(path: string): Promise<void> {
  return fileCache.request(
    path,
    () => {
      if (fileStates.value.get(path)?.status !== 'ready')
        fileCache.set(path, { status: 'loading' });
      const query = pathQuery(path);
      return getJson<FilePayload>(`/api/file?${query}`);
    },
    (payload) => fileCache.set(path, { status: 'ready', payload }),
    (cause) => {
      if (cause instanceof DisconnectedError && fileStates.value.get(path)?.status === 'ready')
        return;
      fileCache.set(path, { status: 'error', message: toMessage(cause) });
    },
  );
}

export function openFile(
  path: string,
  { pinned = false, line }: { pinned?: boolean; line?: number } = {},
): void {
  forget(openEditor('file', path, pinned));
  setReveal(path, line);
  void loadFileTab(path);
}

const fileMarksCache = pathCache<readonly LineMark[]>();

export const fileMarkStates = fileMarksCache.states;

async function loadFileMarks(path: string): Promise<void> {
  const entry = entryByPath.value.get(path);
  if (entry === undefined || isAbsentFromHead(entry)) return fileMarksCache.forget(path);
  return fileMarksCache.request(
    path,
    () => getJson<DiffPayload>(`/api/diff?${patchQueryOf(entry)}`),
    (payload) => {
      if (payload.kind !== 'text') return fileMarksCache.forget(path);
      const marks = marksOf(parsePatch(payload.patch));
      if (!sameMarks(fileMarkStates.value.get(path), marks)) fileMarksCache.set(path, marks);
    },
    () => fileMarksCache.forget(path),
  );
}

const sameMarks = (a: readonly LineMark[] | undefined, b: readonly LineMark[]): boolean =>
  a?.length === b.length &&
  a.every((m, i) => m.kind === b[i]?.kind && m.line === b[i]?.line && m.count === b[i]?.count);

function loadFileTab(path: string): Promise<void> {
  return Promise.all([loadFile(path), loadFileMarks(path)]).then(() => {});
}

const commitDiffCache = pathCache<DiffRequestState>();

export const commitDiffStates = commitDiffCache.states;

function loadPatch(
  cache: PathCache<DiffRequestState>,
  key: string,
  target: PatchTarget,
  options: PatchRequest,
  markUnavailable: () => void,
): Promise<void> {
  const rename = renameOf(target);
  return cache.request(
    key,
    () => {
      const current = cache.states.value.get(key);
      cache.set(
        key,
        current?.status === 'ready'
          ? { ...current, pending: options }
          : { status: 'loading', rename, options },
      );
      const query = patchQueryOf(target);
      setPatchQuery(query, options);
      const endpoint = target.sha === undefined ? '/api/diff' : '/api/commit-diff';
      return getJson<DiffPayload>(`${endpoint}?${query}`);
    },
    (payload) =>
      batch(() => {
        cache.set(key, { status: 'ready', rename, payload, options: fetchedAs(options, payload) });
        if (unavailableAfter(options, payload)) markUnavailable();
      }),
    (cause) => cache.set(key, { status: 'error', rename, message: toMessage(cause) }),
  );
}

function loadCommitDiff(editor: Extract<Editor, { kind: 'commit' }>): Promise<void> {
  const key = keyOf(editor);
  return loadPatch(commitDiffCache, key, editor, patchRequestOf(editor), () =>
    setEditorContext(key, 'unavailable'),
  );
}

export function selectCommitFile(sha: string, entry: CommitFileEntry): void {
  forget(openCommitEditor(sha, entry.path, entry.oldPath));
  const opened = activeEditor.value;
  if (opened !== null) void refetch(opened);
}

interface SegmentStore {
  readonly states: Signal<ReadonlyMap<string, DiffRequestState>>;
  readonly contexts: Signal<ReadonlyMap<string, DiffContext>>;
  contextOf(key: string): DiffContext;
  outdated(key: string): boolean;
  ensure(key: string, target: PatchTarget): void;
  expand(key: string, target: PatchTarget): void;
  forgetWhere(owned: (key: string) => boolean): void;
}

function segmentStore(generation?: (key: string) => number): SegmentStore {
  const cache = pathCache<DiffRequestState>();
  const contexts = signal<ReadonlyMap<string, DiffContext>>(new Map());
  const requestedAt = new Map<string, number>();
  const contextOf = (key: string): DiffContext => contexts.value.get(key) ?? 'hunks';
  const setContext = (key: string, context: DiffContext) => {
    contexts.value = setIn(contexts.value, key, context);
  };
  const outdated = (key: string): boolean =>
    generation !== undefined &&
    inFlightRequest(cache.states.value.get(key)) === null &&
    requestedAt.get(key) !== generation(key);
  function ensure(key: string, target: PatchTarget): void {
    const wanted: PatchRequest = {
      ignoreWhitespace: ignoreWhitespace.value,
      fullContext: contextOf(key) === 'full',
    };
    if (!needsFetch(cache.states.value.get(key), wanted) && !outdated(key)) return;
    if (generation !== undefined) requestedAt.set(key, generation(key));
    void loadPatch(cache, key, target, wanted, () => setContext(key, 'unavailable'));
  }
  return {
    states: cache.states,
    contexts,
    contextOf,
    outdated,
    ensure,
    expand(key, target) {
      if (contextOf(key) !== 'hunks') return;
      setContext(key, 'full');
      ensure(key, target);
    },
    forgetWhere(owned) {
      batch(() => {
        cache.forgetWhere(owned);
        if (someKey(contexts.value, owned))
          contexts.value = new Map([...contexts.value].filter(([key]) => !owned(key)));
      });
      for (const key of [...requestedAt.keys()]) if (owned(key)) requestedAt.delete(key);
    },
  };
}

const commitSegments = segmentStore();

export const commitChangesStates = commitSegments.states;
export const segmentContexts = commitSegments.contexts;
export const segmentContextOf = commitSegments.contextOf;

export const segmentKey = (sha: string, path: string): string => `${sha}:${path}`;

export const isSegmentOf = (sha: string, key: string): boolean =>
  key.startsWith(segmentKey(sha, ''));

export const ensureSegment = (sha: string, file: CommitFileEntry): void =>
  commitSegments.ensure(segmentKey(sha, file.path), { ...file, sha });

export const expandSegmentContext = (sha: string, file: CommitFileEntry): void =>
  commitSegments.expand(segmentKey(sha, file.path), { ...file, sha });

function forgetCommitChanges(sha: string): void {
  commitSegments.forgetWhere((key) => isSegmentOf(sha, key));
}

export function openCommitChanges(commit: CommitSummary): void {
  forget(openCommitChangesEditor(commit.sha, commit.subject));
  ensureCommitDetail(commit.sha);
}

let stateSeq = 0;

const stateGeneration = computed(() => {
  void repoState.value;
  return ++stateSeq;
});

const versions = new WeakMap<RepoState, number>();
const changeSegments = segmentStore((key) => {
  const id = owner(key);
  if (!id) return stateGeneration.value;
  const state = states.value.get(id);
  if (!state) return 0;
  if (!versions.has(state)) versions.set(state, ++stateSeq);
  return versions.get(state) ?? 0;
});

export const changesStates = changeSegments.states;
export const changesContexts = changeSegments.contexts;
export const changesContextOf = changeSegments.contextOf;
export const changesOutdated = changeSegments.outdated;

const entryByPath = computed(() => new Map(allFiles.value.map((file) => [file.path, file])));

export const changesEntryOf = (path: string): FileEntry | undefined => entryByPath.value.get(path);

export function ensureChangesSegment(path: string): void {
  const entry = changesEntryOf(path);
  if (entry !== undefined) changeSegments.ensure(path, entry);
}

export function expandChangesContext(path: string): void {
  const entry = changesEntryOf(path);
  if (entry !== undefined) changeSegments.expand(path, entry);
}

export function openChanges(id = ''): void {
  forget(openChangesEditor(false, scoped(id, '')));
}

export function toggleIgnoreWhitespace(): void {
  ignoreWhitespace.value = !ignoreWhitespace.value;
  writeStorage(IGNORE_WHITESPACE_KEY, ignoreWhitespace.value ? '1' : null);
  for (const editor of visibleEditors.value) if (isPatchEditor(editor)) void refetch(editor);
}

export function toggleWordWrap(): void {
  wordWrap.value = !wordWrap.value;
  writeStorage(WORD_WRAP_KEY, wordWrap.value ? '1' : null);
}

export function expandContext(key: EditorKey): void {
  const editor = findEditor(key);
  if (!isPatchEditor(editor) || contextOf(editor) !== 'hunks') return;
  if (editor.kind === 'diff' && entryOf(editor) === undefined) return;
  setEditorContext(key, 'full');
  const updated = findEditor(key);
  if (updated !== undefined) void refetch(updated);
}
