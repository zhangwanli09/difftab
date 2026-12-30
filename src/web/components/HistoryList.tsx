import { useComputed } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import type { CommitFileEntry, CommitSummary } from '../../server/shared/protocol';
import { badgesBySha, type RefBadge } from '../state/badges';
import { buildChangeTree, changeView } from '../state/change-tree';
import { DISCONNECTED, disconnected } from '../state/connection';
import { activeEditorKey, editorKey, pinEditor } from '../state/editors';
import {
  commitDetails,
  commitFilesOf,
  expandedCommits,
  historyError,
  historyList,
  incomingError,
  incomingList,
  type LoadedHistory,
  loadingMore,
  loadMore,
  moreError,
  shortSha,
  toggleCommit,
} from '../state/history';
import type { BranchKind } from '../state/refs';
import { openCommitChanges, selectCommitFile } from '../state/store';
import { activeState, activeWorkspace, local, scoped } from '../state/workspaces';
import { ChangeTreeLevel, GROUP_HEADING, StatusBadge, splitForDisplay } from './ChangeList';
import { SidebarPlaceholder } from './EmptyState';
import { Icon, KIND_ICON, REF_ICON } from './Icon';
import { IconButton } from './IconButton';
import {
  ChevronPlaceholder,
  CopyButton,
  CopyPathButton,
  ExpandChevron,
  indent,
  PlaceholderRow,
  ROW_BASE,
  SELECTED,
  TreeLevelList,
  TreeRow,
} from './tree-row';

const COMMIT_ROW_CLASS = `${ROW_BASE} items-center`;
const FILE_ROW_CLASS = `${ROW_BASE} items-baseline`;

const RELATIVE = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const STEPS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

export function relativeTime(seconds: number, now = Date.now()): string {
  const delta = seconds - Math.floor(now / 1000);
  if (delta > 0) return 'now';
  for (const [unit, size] of STEPS) {
    if (-delta >= size) return RELATIVE.format(Math.trunc(delta / size), unit);
  }
  return 'now';
}

export function commitTooltip(commit: CommitSummary, now = Date.now()): string {
  const when = new Date(commit.time * 1000).toLocaleString();
  return [
    commit.subject,
    commit.body,
    `${shortSha(commit.sha)} · ${commit.author} · ${relativeTime(commit.time, now)} (${when})`,
  ]
    .filter((part) => part !== '')
    .join('\n\n');
}

const BADGE_COLOR: Record<BranchKind, { bg: string; icon: string }> = {
  local: { bg: 'bg-scm-graph-history-item-ref/20', icon: 'text-scm-graph-history-item-ref' },
  remote: {
    bg: 'bg-scm-graph-history-item-remote-ref/20',
    icon: 'text-scm-graph-history-item-remote-ref',
  },
};

const NEUTRAL_COLOR = { bg: 'bg-list-hover-background', icon: 'text-description-foreground' };

const colorOf = (badge: RefBadge) =>
  badge.role === 'group' ? NEUTRAL_COLOR : BADGE_COLOR[badge.kind];

const labelOf = (badge: RefBadge, separator: string) =>
  badge.role === 'group' ? badge.names.join(separator) : badge.name;

function RefBadgeLabel({ badge }: { badge: RefBadge }) {
  const color = colorOf(badge);
  return (
    <span
      class={`flex h-4 max-w-32 shrink-0 items-center gap-0.5 rounded-sm px-1 text-xs ${color.bg}`}
      title={labelOf(badge, '\n')}
      role="img"
      aria-label={labelOf(badge, ', ')}
    >
      {badge.role === 'group' && badge.names.length > 1 && <span>{badge.names.length}</span>}
      <Icon icon={REF_ICON[badge.kind]} size={12} class={`shrink-0 ${color.icon}`} />
      {badge.role === 'head' && <span class="truncate">{badge.name}</span>}
    </span>
  );
}

function CommitFileRow({
  sha,
  file,
  treeDepth,
}: {
  sha: string;
  file: CommitFileEntry;
  treeDepth?: number;
}) {
  const { dir, name } = splitForDisplay(file.path);
  const inTree = treeDepth !== undefined;
  const key = editorKey('commit', file.path, sha);
  const rowClass = useComputed(
    () => `${FILE_ROW_CLASS} ${activeEditorKey.value === key ? SELECTED : ''}`,
  );
  return (
    <TreeRow
      onClick={() => selectCommitFile(sha, file)}
      onDblClick={() => pinEditor(key)}
      title={local(file.path)}
      class={rowClass}
      style={indent(treeDepth ?? 1)}
      badge={<StatusBadge code={file.status} />}
      actions={<CopyPathButton path={file.path} />}
    >
      <ChevronPlaceholder />
      <span class="min-w-0 truncate">
        {name}
        {dir && !inTree && <span class="ml-2 text-xs text-description-foreground">{dir}</span>}
      </span>
      {file.oldPath && (
        <span class="min-w-0 truncate text-xs text-description-foreground">
          ← {local(file.oldPath)}
        </span>
      )}
    </TreeRow>
  );
}

function CommitFileTree({ sha, files }: { sha: string; files: readonly CommitFileEntry[] }) {
  const nodes = useMemo(() => buildChangeTree(files), [files]);
  return (
    <ChangeTreeLevel
      nodes={nodes}
      scope={`commit:${sha}`}
      depth={1}
      renderFile={(file, depth) => <CommitFileRow sha={sha} file={file} treeDepth={depth} />}
    />
  );
}

function CommitFiles({ sha }: { sha: string }) {
  const view = commitFilesOf(useComputed(() => commitDetails.value.get(sha)).value);
  const tree = changeView.value === 'tree';
  if (view.kind !== 'files') {
    const placeholder = (
      <PlaceholderRow text={view.kind === 'error' ? view.message : view.text} depth={1} />
    );
    return tree ? <TreeLevelList depth={1}>{placeholder}</TreeLevelList> : <ul>{placeholder}</ul>;
  }
  if (tree) return <CommitFileTree sha={sha} files={view.files} />;
  return (
    <ul>
      {view.files.map((file) => (
        <CommitFileRow key={file.path} sha={sha} file={file} />
      ))}
    </ul>
  );
}

function CommitRow({ commit }: { commit: CommitSummary }) {
  const sha = scoped(activeWorkspace.value, commit.sha);
  const expanded = useComputed(() => expandedCommits.value.has(sha)).value;
  const badges = useComputed(() => badgesBySha.value.get(commit.sha)).value;
  return (
    <TreeRow
      onClick={() => toggleCommit(sha)}
      title={commitTooltip(commit)}
      aria-expanded={expanded}
      class={COMMIT_ROW_CLASS}
      style={indent(0)}
      actions={[
        <IconButton
          key="open"
          icon={KIND_ICON['commit-changes']}
          label="Open Changes"
          onClick={() => openCommitChanges({ ...commit, sha })}
        />,
        <CopyButton key="copy" text={commit.sha} label="Copy commit hash" />,
      ]}
      sublevel={expanded && <CommitFiles sha={sha} />}
    >
      <ExpandChevron expanded={expanded} />
      <span class="min-w-0 grow truncate">
        {commit.subject}
        <span class="ml-2 text-xs text-description-foreground">{commit.author}</span>
      </span>
      {badges?.map((badge) => (
        <RefBadgeLabel key={`${badge.role}:${badge.kind}`} badge={badge} />
      ))}
    </TreeRow>
  );
}

function loadMoreLabel(busy: boolean, error: string | null): string {
  if (busy) return 'Loading…';
  if (error === null) return 'Load more';
  if (disconnected.value) return DISCONNECTED;
  return `${error} — click to retry`;
}

function LoadMore({ list }: { list: LoadedHistory }) {
  const sentinel = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (el === null) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && moreError.value === null) {
        void loadMore();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [list]);
  const busy = loadingMore.value;
  return (
    <li ref={sentinel}>
      <button
        type="button"
        disabled={busy}
        onClick={() => void loadMore()}
        class={`${ROW_BASE} text-description-foreground hover:bg-list-hover-background hover:text-editor-foreground disabled:cursor-default`}
        style={indent(0)}
      >
        <span class="min-w-0 truncate">{loadMoreLabel(busy, moreError.value)}</span>
      </button>
    </li>
  );
}

function Incoming() {
  const behind = useComputed(() => activeState.value?.branch.upstream?.behind ?? 0).value;
  const list = incomingList.value;
  const error = incomingError.value;
  if (list === null && error === null) return null;
  const more = list?.hasMore ? behind - list.commits.length : 0;
  return (
    <section class="border-b border-panel-border">
      <h3 class={GROUP_HEADING} title="As of the last fetch">
        Incoming · <span class="font-mono">{behind}↓</span>
      </h3>
      <ul>
        {error !== null && <PlaceholderRow text={error} depth={0} />}
        {list?.commits.map((commit) => (
          <CommitRow key={commit.sha} commit={commit} />
        ))}
        {more > 0 && <PlaceholderRow text={`+${more} more`} depth={0} />}
      </ul>
    </section>
  );
}

export function HistoryList() {
  const list = historyList.value;
  const error = historyError.value;
  if (list === null) {
    return (
      <SidebarPlaceholder>
        {error === null ? 'Loading…' : `Could not load the history. ${error}`}
      </SidebarPlaceholder>
    );
  }
  if (list.commits.length === 0) return <SidebarPlaceholder>No commits yet</SidebarPlaceholder>;
  return (
    <>
      <Incoming />
      <ul>
        {list.commits.map((commit) => (
          <CommitRow key={commit.sha} commit={commit} />
        ))}
        {list.hasMore && <LoadMore list={list} />}
      </ul>
    </>
  );
}
