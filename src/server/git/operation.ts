import { access } from 'node:fs/promises';
import { join } from 'node:path';
import type { BranchState } from '../shared/protocol.ts';

export type RepoOperation = NonNullable<BranchState['operation']>;

const PROBES: readonly { readonly path: string; readonly operation: RepoOperation }[] = [
  { path: 'rebase-merge', operation: 'rebase' },
  { path: 'rebase-apply/rebasing', operation: 'rebase' },
  { path: 'rebase-apply', operation: 'am' },
  { path: 'MERGE_HEAD', operation: 'merge' },
  { path: 'CHERRY_PICK_HEAD', operation: 'cherry-pick' },
  { path: 'REVERT_HEAD', operation: 'revert' },
  { path: 'BISECT_LOG', operation: 'bisect' },
];

function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

export async function readOperation(gitDir: string): Promise<RepoOperation | undefined> {
  const hits = await Promise.all(
    PROBES.map(async (probe) =>
      (await exists(join(gitDir, probe.path))) ? probe.operation : undefined,
    ),
  );
  return hits.find((operation) => operation !== undefined);
}
