import { signal } from '@preact/signals';
import type { RefEntry, RefList, RepoState } from '../../server/shared/protocol';
import { getJson, latestWins, toMessage } from './http';
import { activeWorkspace, workspaceUrl } from './workspaces';

export const refList = signal<RefEntry[] | null>(null);
export const refsError = signal<string | null>(null);

const tickets = latestWins();

export async function loadRefs(): Promise<void> {
  const ticket = tickets.claim();
  refsError.value = null;
  try {
    const { refs } = await getJson<RefList>(workspaceUrl('/api/refs', activeWorkspace.value));
    if (!tickets.isCurrent(ticket)) return;
    refList.value = refs;
  } catch (cause) {
    if (!tickets.isCurrent(ticket)) return;
    refList.value = null;
    refsError.value = toMessage(cause);
  } finally {
    tickets.release(ticket);
  }
}

export function filterRefs(refs: readonly RefEntry[], query: string): readonly RefEntry[] {
  const needle = query.trim().toLowerCase();
  return needle === '' ? refs : refs.filter((ref) => ref.name.toLowerCase().includes(needle));
}

export type BranchKind = Exclude<RefEntry['kind'], 'tag'>;

const REF_PREFIX: Record<BranchKind, string> = {
  local: 'refs/heads/',
  remote: 'refs/remotes/',
};

const PARSE_RULES = ['', 'refs/', 'refs/heads/', 'refs/remotes/'];

export function findUpstream(refs: readonly RefEntry[], upstream: string): RefEntry | null {
  for (const rule of PARSE_RULES) {
    const full = rule + upstream;
    const ref = refs.find((r) => r.kind !== 'tag' && REF_PREFIX[r.kind] + r.name === full);
    if (ref !== undefined) return ref;
  }
  return null;
}

export const graphRefs = signal<readonly RefEntry[] | null>(null);

const graphTickets = latestWins();

let fetchedFor: string | null = null;

let arrivedFor: string | null = null;

function branchKey(state: RepoState): string {
  const { oid, upstream } = state.branch;
  return [oid ?? '', upstream?.name ?? '', upstream?.ahead ?? 0, upstream?.behind ?? 0].join('\0');
}

export function graphRefsFor(state: RepoState): readonly RefEntry[] | null {
  return arrivedFor === branchKey(state) ? graphRefs.value : null;
}

export async function ensureGraphRefs(state: RepoState | null): Promise<void> {
  if (state === null) return;
  const key = branchKey(state);
  if (key === fetchedFor) return;
  fetchedFor = key;
  const ticket = graphTickets.claim();
  try {
    const { refs } = await getJson<RefList>(workspaceUrl('/api/refs', activeWorkspace.value));
    if (!graphTickets.isCurrent(ticket)) return;
    graphRefs.value = refs;
    arrivedFor = key;
  } catch {
    if (!graphTickets.isCurrent(ticket)) return;
    graphRefs.value = null;
    invalidateGraphRefs();
  } finally {
    graphTickets.release(ticket);
  }
}

export function invalidateGraphRefs(): void {
  fetchedFor = null;
  arrivedFor = null;
}

export function resetGraphRefs(): void {
  tickets.invalidate('');
  graphTickets.invalidate('');
  refList.value = null;
  refsError.value = null;
  invalidateGraphRefs();
  graphRefs.value = null;
}
