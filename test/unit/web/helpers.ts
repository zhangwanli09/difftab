import { expect, onTestFinished, vi } from 'vitest';
import type {
  BranchState,
  FileEntry,
  RefEntry,
  RepoState,
} from '../../../src/server/shared/protocol';
import {
  ACTION_SHELL,
  CHEVRON_PX,
  INDENT_GUIDE,
  SHELL_AT_EDGE,
} from '../../../src/web/components/tree-row';
import { changeView, collapsedChangeDirs } from '../../../src/web/state/change-tree';
import { disconnected } from '../../../src/web/state/connection';
import {
  type EditorKind,
  editorKey,
  openEditor,
  pinEditor,
  resetGroups,
  revealRequest,
} from '../../../src/web/state/editors';
import {
  commitDetails,
  expandedCommits,
  historyError,
  historyList,
  loadingMore,
  moreError,
  resetIncoming,
} from '../../../src/web/state/history';
import { resetGraphRefs } from '../../../src/web/state/refs';
import { handleGlobalKey } from '../../../src/web/state/shortcuts';
import {
  changesCollapsed,
  historyCollapsed,
  PANE_DEFAULT_PERCENT,
  panePercent,
} from '../../../src/web/state/sidebar';
import {
  changesContexts,
  changesStates,
  commitChangesStates,
  commitDiffStates,
  type DiffRequestState,
  diffStates,
  type FileRequestState,
  fileMarkStates,
  fileStates,
  ignoreWhitespace,
  markdownPreview,
  segmentContexts,
  svgPreview,
  wordWrap,
} from '../../../src/web/state/store';

export function resetEditors(): void {
  ignoreWhitespace.value = false;
  svgPreview.value = true;
  markdownPreview.value = false;
  wordWrap.value = false;
  resetGroups();
  revealRequest.value = null;
  diffStates.value = new Map();
  fileStates.value = new Map();
  fileMarkStates.value = new Map();
  commitDiffStates.value = new Map();
  commitChangesStates.value = new Map();
  segmentContexts.value = new Map();
  changesStates.value = new Map();
  changesContexts.value = new Map();
}

export function resetHistory(): void {
  historyList.value = null;
  historyError.value = null;
  loadingMore.value = false;
  moreError.value = null;
  commitDetails.value = new Map();
  expandedCommits.value = new Set();
  resetGraphRefs();
  resetIncoming();
}

export function resetChangeTree(): void {
  changeView.value = 'list';
  collapsedChangeDirs.value = new Set();
}

export function resetPanes(): void {
  changesCollapsed.value = false;
  historyCollapsed.value = false;
  panePercent.value = PANE_DEFAULT_PERCENT;
}

export function hideHistory(): void {
  historyCollapsed.value = true;
  onTestFinished(resetPanes);
}

export function setFileState(path: string, state: FileRequestState): void {
  fileStates.value = new Map(fileStates.value).set(path, state);
}

export function setDiffState(path: string, state: DiffRequestState): void {
  diffStates.value = new Map(diffStates.value).set(path, state);
}

export function setCommitDiffState(sha: string, path: string, state: DiffRequestState): void {
  commitDiffStates.value = new Map(commitDiffStates.value).set(
    editorKey('commit', path, sha),
    state,
  );
}

export function openPinned(
  kind: Exclude<EditorKind, 'commit' | 'commit-changes' | 'changes'>,
  path: string,
): void {
  openEditor(kind, path);
  pinEditor(editorKey(kind, path));
}

export function press(init: KeyboardEventInit, mac: boolean): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { cancelable: true, ...init });
  handleGlobalKey(event, mac);
  return event;
}

export const waitFor = (assert: () => void) => vi.waitFor(assert, { interval: 5 });

export function restoreRealTimers(): void {
  if (vi.isFakeTimers()) vi.runOnlyPendingTimers();
  vi.useRealTimers();
}

export const file = (partial: Partial<FileEntry> & { path: string }): FileEntry => ({
  kind: 'tracked',
  staged: '.',
  unstaged: '.',
  ...partial,
});

export const branch = (partial: Partial<BranchState> = {}): BranchState => ({
  head: 'main',
  detached: false,
  upstream: null,
  ...partial,
});

export const repo = (partial: Partial<RepoState> = {}): RepoState => ({
  repoName: 'demo',
  branch: branch(),
  files: [],
  watch: { mode: 'native', tier: 'A' },
  ...partial,
});

export const ref = (
  kind: RefEntry['kind'],
  name: string,
  partial: Partial<RefEntry> = {},
): RefEntry => ({
  kind,
  name,
  sha: 'a'.repeat(40),
  author: 'Ada',
  time: 1_700_000_000,
  subject: `tip of ${name}`,
  ...partial,
});

export function stubJson(payload: unknown, status = 200): string[] {
  return stubJsonBy(() => ({ payload, status }));
}

export function stubJsonBy(respond: (url: URL) => { payload: unknown; status?: number }): string[] {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      const { payload, status = 200 } = respond(new URL(url, 'http://localhost'));
      return new Response(JSON.stringify(payload), { status });
    }),
  );
  return calls;
}

export function stubFetchFailure(message = 'Failed to fetch'): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError(message);
    }),
  );
}

export function disconnect(): void {
  disconnected.value = true;
  onTestFinished(() => {
    disconnected.value = false;
  });
}

export function stubClipboard(error?: Error) {
  return vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockImplementation(() => (error ? Promise.reject(error) : Promise.resolve()));
}

export const groupOf = (node: Element | null | undefined) => node?.closest('.group') ?? null;

export const actionOf = (row: Element | null | undefined, label: string) =>
  groupOf(row)?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? null;

export const shellOf = (row: Element | null | undefined) =>
  groupOf(row)?.querySelector(':scope > span') ?? null;

export const revealSlotsIn = (row: Element | null | undefined) =>
  [...(row?.querySelectorAll('span') ?? [])].filter(
    (node) => node.classList.contains('hidden') && node.textContent === '',
  );

export const childLevelOf = (row: Element | null | undefined) =>
  row?.closest('li')?.querySelector('ul') ?? null;

export function expectGuideUnder(row: HTMLElement | null | undefined) {
  const level = childLevelOf(row);
  expect(level?.className).toBe(INDENT_GUIDE);
  const parentPad = Number.parseInt(row?.style.paddingLeft ?? '', 10);
  expect(level?.style.getPropertyValue('--guide-x')).toBe(`${parentPad + CHEVRON_PX / 2}px`);
}

export const spacerIn = (row: Element | null | undefined) => revealSlotsIn(row)[0];

export function expectEdgeAnchored(row: Element | null | undefined) {
  expect(revealSlotsIn(row)).toHaveLength(1);
  expect(shellOf(row)?.className).toBe(`${ACTION_SHELL} ${SHELL_AT_EDGE}`);
}

export function expectPlaceholderRow(container: Element, text: string) {
  const row = container.querySelector<HTMLLIElement>(`li[title="${text}"]`);
  if (!row) throw new Error(`没有画出占位那一行：${text}`);
  for (const cls of ['flex', 'gap-1.5', 'pr-3']) expect(row.classList.contains(cls)).toBe(true);
  expect(row.firstElementChild?.classList.contains('w-3')).toBe(true);
  expect(row.querySelector('.truncate')?.textContent).toBe(text);
}
