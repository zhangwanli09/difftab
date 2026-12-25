import { Check } from 'lucide-preact';
import type { RefObject } from 'preact';
import { useEffect } from 'preact/hooks';
import type { RefEntry } from '../../server/shared/protocol';
import { shortSha } from '../state/history';
import { filterRefs, loadRefs, refList, refsError } from '../state/refs';
import { relativeTime } from './HistoryList';
import { Icon, REF_ICON } from './Icon';
import { QuickPick, type RowProps } from './QuickPick';

const GROUP_LABEL: Record<RefEntry['kind'], string> = {
  local: 'branches',
  remote: 'remote branches',
  tag: 'tags',
};

export function BranchPicker({
  current,
  anchor,
  onPick,
  onClose,
}: {
  current: string | null;
  anchor: RefObject<HTMLElement>;
  onPick: (name: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    void loadRefs();
  }, []);

  const refs = refList.value;
  let status: string | null = null;
  if (refsError.value !== null) status = refsError.value;
  else if (refs === null) status = 'Loading…';
  else if (refs.length === 0) status = 'No branches or tags';

  return (
    <QuickPick<RefEntry, string | null>
      idPrefix="branch-picker"
      label="Branches and tags"
      inputLabel="Filter branches and tags"
      placeholder="Select a branch or tag to copy"
      anchor={anchor}
      match={(query) => (refList.value === null ? [] : filterRefs(refList.value, query))}
      keyOf={(ref) => `${ref.kind}:${ref.name}`}
      Row={RefRow}
      groupOf={(ref) => ref.kind}
      context={current}
      status={status}
      noMatch={() => 'No matching branches or tags'}
      onPick={(ref) => onPick(ref.name)}
      onClose={onClose}
    />
  );
}

function RefRow({ item: entry, first, context: currentBranch }: RowProps<RefEntry, string | null>) {
  const current = entry.kind === 'local' && entry.name === currentBranch;
  const hasCommit = entry.time > 0;
  const sha = shortSha(entry.sha);
  const byline = entry.author === '' ? sha : `${entry.author} • ${sha}`;
  const detail = !hasCommit
    ? undefined
    : entry.subject === ''
      ? byline
      : `${entry.subject}\n${byline}`;
  return (
    <div
      class="flex items-center gap-1.5"
      title={detail === undefined ? entry.name : `${entry.name}\n${detail}`}
    >
      <Icon icon={REF_ICON[entry.kind]} size={14} class="shrink-0" />
      <span class="truncate">{entry.name}</span>
      {hasCommit && (
        <span class="shrink-0 text-xs text-description-foreground">{relativeTime(entry.time)}</span>
      )}
      {detail !== undefined && <span class="sr-only">{detail}</span>}
      <span class="flex-1" />
      {current && <Icon icon={Check} size={14} class="shrink-0" />}
      {first && (
        <span class="shrink-0 text-xs text-description-foreground">{GROUP_LABEL[entry.kind]}</span>
      )}
    </div>
  );
}
