import { signal } from '@preact/signals';
import type {
  CommitDetail,
  CommitFileEntry,
  CommitPage,
  CommitSummary,
  IncomingPage,
  RefEntry,
  RepoState,
} from '../../server/shared/protocol';
import { getJson, singleFlight, toMessage } from './http';
import { setIn } from './immutable';
import { ensureGraphRefs, findUpstream, graphRefsFor } from './refs';

export interface LoadedHistory {
  head: string | null;
  commits: readonly CommitSummary[];
  hasMore: boolean;
  anchor: string | null;
  offset: number;
}

export const historyList = signal<LoadedHistory | null>(null);

export const historyError = signal<string | null>(null);

export const loadingMore = signal(false);
export const moreError = signal<string | null>(null);

const fresh = (page: CommitPage): LoadedHistory => ({ ...page, anchor: page.head, offset: 0 });

export function mergeFirstPage(list: LoadedHistory | null, page: CommitPage): LoadedHistory {
  if (list === null || list.head === null || page.head === null) return fresh(page);
  if (list.head === page.head) return list;
  const at = page.commits.findIndex((commit) => commit.sha === list.head);
  if (at <= 0) return fresh(page);
  const overlap = page.commits.slice(at);
  if (overlap.some((commit, i) => list.commits[i]?.sha !== commit.sha)) return fresh(page);
  return {
    ...list,
    head: page.head,
    commits: [...page.commits.slice(0, at), ...list.commits],
    offset: list.offset + at,
  };
}

export const refreshHistory = singleFlight(fetchFirstPage);

async function fetchFirstPage(): Promise<void> {
  try {
    const page = await getJson<CommitPage>('/api/commits');
    historyError.value = null;
    const merged = mergeFirstPage(historyList.value, page);
    if (merged === historyList.value) return;
    if (merged.anchor !== historyList.value?.anchor) moreError.value = null;
    historyList.value = merged;
  } catch (cause) {
    historyError.value = toMessage(cause);
  }
}

function historyIsCurrent(state: RepoState): boolean {
  const list = historyList.value;
  if (list === null || historyError.value !== null) return false;
  return list.head === (state.branch.oid ?? null);
}

export async function ensureHistory(state: RepoState | null): Promise<void> {
  if (state === null) return;
  latestState = state;
  if (incomingRange(state, null) === null) clearIncoming();
  await Promise.all([
    historyIsCurrent(state) ? undefined : refreshHistory(),
    ensureGraphRefs(state).then(() => ensureIncoming(latestState ?? state)),
  ]);
}

let latestState: RepoState | null = null;

export interface IncomingRange {
  head: string;
  upstream: string;
}

export const incomingList = signal<IncomingPage | null>(null);

export const incomingError = signal<string | null>(null);

let wanted: IncomingRange | null = null;

export function incomingRange(
  state: RepoState,
  refs: readonly RefEntry[] | null,
): IncomingRange | null | undefined {
  const { oid, upstream } = state.branch;
  if (upstream === null || upstream.behind === 0 || oid === undefined) return null;
  if (refs === null) return undefined;
  const target = findUpstream(refs, upstream.name);
  return target === null ? null : { head: oid, upstream: target.sha };
}

export async function ensureIncoming(state: RepoState): Promise<void> {
  const range = incomingRange(state, graphRefsFor(state));
  if (range === undefined) return;
  if (range === null) {
    clearIncoming();
    return;
  }
  if (
    wanted?.head === range.head &&
    wanted.upstream === range.upstream &&
    incomingError.value === null
  )
    return;
  wanted = range;
  await refreshIncoming();
}

const refreshIncoming = singleFlight(fetchIncoming);

async function fetchIncoming(): Promise<void> {
  const range = wanted;
  if (range === null) return;
  try {
    const page = await getJson<IncomingPage>(
      `/api/commits/incoming?${new URLSearchParams({ ...range })}`,
    );
    if (wanted !== range) return;
    incomingError.value = null;
    incomingList.value = page;
  } catch (cause) {
    if (wanted !== range) return;
    incomingList.value = null;
    incomingError.value = toMessage(cause);
  }
}

function clearIncoming(): void {
  wanted = null;
  incomingList.value = null;
  incomingError.value = null;
}

export function resetIncoming(): void {
  latestState = null;
  clearIncoming();
}

export async function loadMore(): Promise<void> {
  const current = historyList.value;
  if (current === null || current.anchor === null || !current.hasMore || loadingMore.value) return;
  loadingMore.value = true;
  moreError.value = null;
  const { anchor } = current;
  const skip = current.commits.length - current.offset;
  try {
    const query = new URLSearchParams({ head: anchor, skip: String(skip) });
    const page = await getJson<CommitPage>(`/api/commits?${query}`);
    const latest = historyList.value;
    if (
      latest === null ||
      latest.anchor !== anchor ||
      latest.commits.length - latest.offset !== skip
    )
      return;
    historyList.value = {
      ...latest,
      commits: [...latest.commits, ...page.commits],
      hasMore: page.hasMore,
    };
  } catch (cause) {
    if (historyList.value?.anchor === anchor) moreError.value = toMessage(cause);
  } finally {
    loadingMore.value = false;
  }
}

export type CommitDetailState =
  | { status: 'loading' }
  | { status: 'ready'; detail: CommitDetail }
  | { status: 'error'; message: string };

export const commitDetails = signal<ReadonlyMap<string, CommitDetailState>>(new Map());

export type CommitFilesView =
  | { kind: 'files'; files: readonly CommitFileEntry[] }
  | { kind: 'notice'; text: string }
  | { kind: 'error'; message: string };

export function commitFilesOf(state: CommitDetailState | undefined): CommitFilesView {
  if (state === undefined || state.status === 'loading')
    return { kind: 'notice', text: 'Loading…' };
  if (state.status === 'error') return { kind: 'error', message: state.message };
  if (state.detail.shallow) return { kind: 'notice', text: 'Shallow clone — parent not available' };
  if (state.detail.files.length === 0) return { kind: 'notice', text: 'No file changes' };
  return { kind: 'files', files: state.detail.files };
}

export const expandedCommits = signal<ReadonlySet<string>>(new Set());

async function loadCommit(sha: string): Promise<void> {
  commitDetails.value = setIn(commitDetails.value, sha, { status: 'loading' });
  try {
    const detail = await getJson<CommitDetail>(`/api/commit?${new URLSearchParams({ sha })}`);
    commitDetails.value = setIn(commitDetails.value, sha, { status: 'ready', detail });
  } catch (cause) {
    commitDetails.value = setIn(commitDetails.value, sha, {
      status: 'error',
      message: toMessage(cause),
    });
  }
}

export function toggleCommit(sha: string): void {
  const next = new Set(expandedCommits.value);
  if (next.delete(sha)) {
    expandedCommits.value = next;
    return;
  }
  next.add(sha);
  expandedCommits.value = next;
  ensureCommitDetail(sha);
}

export function ensureCommitDetail(sha: string): void {
  const state = commitDetails.value.get(sha);
  if (state === undefined || state.status === 'error') void loadCommit(sha);
}

export const shortSha = (sha: string): string => sha.slice(0, 7);
