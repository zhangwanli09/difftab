import { computed } from '@preact/signals';
import type { RefEntry } from '../../server/shared/protocol';
import { type BranchKind, findUpstream, graphRefs } from './refs';
import { activeState } from './workspaces';

export type RefBadge =
  | { role: 'head'; kind: 'local'; name: string }
  | { role: 'upstream'; kind: BranchKind; name: string }
  | { role: 'group'; kind: RefEntry['kind']; names: string[] };

export function refBadges(
  branch: string,
  oid: string,
  upstream: RefEntry | null,
  refs: readonly RefEntry[],
): ReadonlyMap<string, readonly RefBadge[]> {
  const badges = new Map<string, RefBadge[]>();
  const push = (sha: string, badge: RefBadge) => {
    const list = badges.get(sha);
    if (list === undefined) badges.set(sha, [badge]);
    else list.push(badge);
  };
  if (branch !== '' && oid !== '') push(oid, { role: 'head', kind: 'local', name: branch });
  if (upstream !== null && upstream.kind !== 'tag')
    push(upstream.sha, { role: 'upstream', kind: upstream.kind, name: upstream.name });
  for (const ref of refs) {
    if (ref.kind === 'local' && ref.name === branch) continue;
    if (upstream !== null && ref.kind === upstream.kind && ref.name === upstream.name) continue;
    const last = badges.get(ref.sha)?.at(-1);
    if (last?.role === 'group' && last.kind === ref.kind) last.names.push(ref.name);
    else push(ref.sha, { role: 'group', kind: ref.kind, names: [ref.name] });
  }
  return badges;
}

const headBranch = computed(() => {
  const branch = activeState.value?.branch;
  return branch === undefined || branch.detached ? '' : branch.head;
});
const headOid = computed(() => activeState.value?.branch.oid ?? '');
const upstreamName = computed(() => activeState.value?.branch.upstream?.name ?? '');

const upstreamTarget = computed(() => {
  const refs = graphRefs.value;
  const name = upstreamName.value;
  return refs === null || name === '' ? null : findUpstream(refs, name);
});

export function reuseUnchanged(
  previous: ReadonlyMap<string, readonly RefBadge[]>,
  next: ReadonlyMap<string, readonly RefBadge[]>,
): ReadonlyMap<string, readonly RefBadge[]> {
  let changed = previous.size !== next.size;
  const merged = new Map<string, readonly RefBadge[]>();
  for (const [sha, badges] of next) {
    const old = previous.get(sha);
    const same = old !== undefined && JSON.stringify(old) === JSON.stringify(badges);
    merged.set(sha, same ? old : badges);
    if (!same) changed = true;
  }
  return changed ? merged : previous;
}

let lastBadges: ReadonlyMap<string, readonly RefBadge[]> = new Map();

export const badgesBySha = computed(() => {
  lastBadges = reuseUnchanged(
    lastBadges,
    refBadges(headBranch.value, headOid.value, upstreamTarget.value, graphRefs.value ?? []),
  );
  return lastBadges;
});
