import { useSignal } from '@preact/signals';
import { Check, GitBranch } from 'lucide-preact';
import { useRef } from 'preact/hooks';
import type { BranchState } from '../../server/shared/protocol';
import { Badge } from './Badge';
import { BranchPicker } from './BranchPicker';
import { Icon } from './Icon';
import { useCopied } from './tree-row';

const dim = (n: number) => (n === 0 ? 'text-description-foreground' : '');

const commits = (n: number) => `${n} commit${n === 1 ? '' : 's'}`;

function Upstream({ upstream }: { upstream: BranchState['upstream'] }) {
  if (upstream === null) {
    return (
      <span class="text-description-foreground" title="The current branch has no upstream">
        no upstream
      </span>
    );
  }
  return (
    <>
      <span
        class={`font-mono ${dim(upstream.behind)}`}
        title={`${commits(upstream.behind)} behind upstream`}
      >
        {upstream.behind}↓
      </span>
      <span
        class={`font-mono ${dim(upstream.ahead)}`}
        title={`${commits(upstream.ahead)} ahead of upstream`}
      >
        {upstream.ahead}↑
      </span>
    </>
  );
}

const OPERATION_LABELS: Record<NonNullable<BranchState['operation']>, string> = {
  rebase: 'Rebasing',
  am: 'Applying patches',
  merge: 'Merging',
  'cherry-pick': 'Cherry-picking',
  revert: 'Reverting',
  bisect: 'Bisecting',
};

function Operation({ operation }: { operation: BranchState['operation'] }) {
  if (operation === undefined) return null;
  return (
    <Badge
      tone="text-git-conflicting"
      title="This repository is in the middle of an unfinished multi-step git operation. difftab is read-only and will neither continue nor abort it."
    >
      {OPERATION_LABELS[operation]}
    </Badge>
  );
}

export function BranchStatus({ branch }: { branch: BranchState }) {
  const label = branch.detached ? 'Detached HEAD' : branch.head || 'Unknown branch';
  const title = branch.detached ? 'Not on any branch (detached HEAD)' : label;
  const showsUpstream = branch.upstream !== null || !branch.detached;
  const picking = useSignal(false);
  const { copied, copy } = useCopied();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <span class="flex min-w-0 items-baseline gap-2 text-xs">
      <button
        ref={trigger}
        type="button"
        class="flex min-w-0 items-baseline gap-2 rounded-sm hover:bg-toolbar-hover-background focus-visible:outline-2 focus-visible:outline-focus-border"
        title={copied.value === null ? title : `Copied ${copied.value}`}
        aria-haspopup="dialog"
        onClick={() => {
          picking.value = !picking.value;
        }}
      >
        <Icon
          icon={copied.value === null ? GitBranch : Check}
          size={14}
          class="shrink-0 self-center"
        />
        <span class="max-w-60 truncate">{label}</span>
      </button>
      {picking.value && (
        <BranchPicker
          current={branch.detached || branch.head === '' ? null : branch.head}
          anchor={trigger}
          onPick={(name) => void copy(name)}
          onClose={() => {
            picking.value = false;
            trigger.current?.focus();
          }}
        />
      )}
      {showsUpstream && <Upstream upstream={branch.upstream} />}
      <Operation operation={branch.operation} />
    </span>
  );
}
