import { useComputed } from '@preact/signals';
import { FileInput } from 'lucide-preact';
import { Fragment, type VNode } from 'preact';
import { useMemo } from 'preact/hooks';
import {
  type FileEntry,
  isAbsentFromWorktree,
  isConflicted,
  type StatusCode,
} from '../../server/shared/protocol';
import {
  buildChangeTree,
  type ChangeDirNode,
  type ChangeNode,
  type ChangeTreeScope,
  changeView,
  type HasPath,
  isChangeDirCollapsed,
  toggleChangeDir,
} from '../state/change-tree';
import { activeEditorPath, editorKey, pinEditor } from '../state/editors';
import {
  type ChangeGroup,
  type ChangeGroupId,
  groupFiles,
  openFile,
  selectFile,
} from '../state/store';
import { local } from '../state/workspaces';
import { IconButton } from './IconButton';
import {
  ChevronPlaceholder,
  CopyPathButton,
  ExpandChevron,
  indent,
  ROW_BASE,
  SELECTED,
  STATUS_WIDTH,
  TreeLevelList,
  TreeRow,
} from './tree-row';

const CODE_LABELS: Record<StatusCode, string> = {
  '.': 'Unmodified',
  M: 'Modified',
  T: 'Type changed',
  A: 'Added',
  D: 'Deleted',
  R: 'Renamed',
  C: 'Copied',
  U: 'Conflict',
  '?': 'Untracked',
};

const BADGE_LETTERS: Partial<Record<StatusCode, string>> = { U: '!', '?': 'U' };
const badgeLetter = (code: StatusCode) => BADGE_LETTERS[code] ?? code;

export function splitForDisplay(path: string): { dir: string; name: string } {
  path = local(path);
  const slash = path.lastIndexOf('/');
  return slash === -1
    ? { dir: '', name: path }
    : { dir: path.slice(0, slash), name: path.slice(slash + 1) };
}

export const CODE_COLORS: Record<StatusCode, string> = {
  '.': 'text-description-foreground',
  M: 'text-git-modified',
  T: 'text-git-modified',
  A: 'text-git-added',
  D: 'text-git-deleted',
  R: 'text-git-renamed',
  C: 'text-git-added',
  U: 'text-git-conflicting',
  '?': 'text-git-untracked',
};

export const STATUS_SLOT = `ml-auto ${STATUS_WIDTH} shrink-0 opacity-75`;
const LETTER_CLASS = `${STATUS_SLOT} text-center font-mono text-xs`;

export function StatusBadge({ code }: { code: StatusCode }) {
  return (
    <span title={CODE_LABELS[code]} class={`${LETTER_CLASS} ${CODE_COLORS[code]}`}>
      {badgeLetter(code)}
    </span>
  );
}

function ConflictBadge({ staged, unstaged }: Pick<FileEntry, 'staged' | 'unstaged'>) {
  return (
    <span
      title={`${CODE_LABELS.U} (${staged}${unstaged})`}
      class={`${LETTER_CLASS} ${CODE_COLORS.U}`}
    >
      {badgeLetter('U')}
    </span>
  );
}

const ROW_CLASS = `${ROW_BASE} items-baseline`;
const DIR_ROW_CLASS = `${ROW_BASE} items-center`;

function FileRow({
  file,
  group,
  treeDepth,
}: {
  file: FileEntry;
  group: ChangeGroupId;
  treeDepth?: number;
}) {
  const { dir, name } = splitForDisplay(file.path);
  const inTree = treeDepth !== undefined;
  const canOpen = !isAbsentFromWorktree(file);
  const code: StatusCode = isConflicted(file)
    ? 'U'
    : group === 'staged'
      ? file.staged
      : file.unstaged;
  const rowClass = useComputed(
    () => `${ROW_CLASS} ${activeEditorPath.value === file.path ? SELECTED : ''}`,
  );
  return (
    <TreeRow
      onClick={() => selectFile(file)}
      onDblClick={() => pinEditor(editorKey('diff', file.path))}
      title={local(file.path)}
      class={rowClass}
      style={indent(treeDepth ?? 0)}
      badge={
        isConflicted(file) ? (
          <ConflictBadge staged={file.staged} unstaged={file.unstaged} />
        ) : (
          <StatusBadge code={code} />
        )
      }
      actions={[
        <CopyPathButton key="copy" path={file.path} />,
        canOpen && (
          <IconButton
            key="open"
            icon={FileInput}
            label="Open file"
            onClick={() => openFile(file.path, { pinned: true })}
          />
        ),
      ]}
    >
      {inTree && <ChevronPlaceholder />}
      <span class="min-w-0 truncate">
        <span class={code === 'D' ? 'line-through' : undefined}>{name}</span>
        {dir && !inTree && <span class="ml-2 text-xs text-description-foreground">{dir}</span>}
      </span>
    </TreeRow>
  );
}

interface TreeProps<T extends HasPath> {
  scope: ChangeTreeScope;
  depth: number;
  renderFile: (file: T, depth: number) => VNode;
}

function DirRow<T extends HasPath>({
  node,
  scope,
  depth,
  renderFile,
}: TreeProps<T> & { node: ChangeDirNode<T> }) {
  const expanded = useComputed(() => !isChangeDirCollapsed(scope, node.path)).value;
  return (
    <TreeRow
      onClick={() => toggleChangeDir(scope, node.path)}
      title={local(node.path)}
      aria-expanded={expanded}
      class={DIR_ROW_CLASS}
      style={indent(depth)}
      actions={<CopyPathButton path={node.path} />}
      sublevel={
        expanded && (
          <ChangeTreeLevel
            nodes={node.children}
            scope={scope}
            depth={depth + 1}
            renderFile={renderFile}
          />
        )
      }
    >
      <ExpandChevron expanded={expanded} />
      <span class="min-w-0 truncate">{node.name}</span>
    </TreeRow>
  );
}

export function ChangeTreeLevel<T extends HasPath>({
  nodes,
  scope,
  depth,
  renderFile,
}: TreeProps<T> & { nodes: readonly ChangeNode<T>[] }) {
  return (
    <TreeLevelList depth={depth}>
      {nodes.map((node) =>
        node.kind === 'directory' ? (
          <DirRow key={node.path} node={node} scope={scope} depth={depth} renderFile={renderFile} />
        ) : (
          <Fragment key={node.file.path}>{renderFile(node.file, depth)}</Fragment>
        ),
      )}
    </TreeLevelList>
  );
}

function GroupTree({ group }: { group: ChangeGroup }) {
  const nodes = useMemo(() => buildChangeTree(group.files), [group.files]);
  return (
    <ChangeTreeLevel
      nodes={nodes}
      scope={group.id}
      depth={0}
      renderFile={(file, depth) => <FileRow file={file} group={group.id} treeDepth={depth} />}
    />
  );
}

export const GROUP_HEADING = 'px-3 text-xs/6 font-medium text-description-foreground';

function Group({ group }: { group: ChangeGroup }) {
  if (group.files.length === 0) return null;
  return (
    <section>
      <h2 class={`sticky top-0 z-10 bg-side-bar-section-header-background ${GROUP_HEADING}`}>
        {group.title}
        <span class="ml-1">{group.files.length}</span>
      </h2>
      {changeView.value === 'tree' ? (
        <GroupTree group={group} />
      ) : (
        <ul>
          {group.files.map((file) => (
            <FileRow key={file.path} file={file} group={group.id} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function ChangeList({ files }: { files: readonly FileEntry[] }) {
  const groups = useMemo(() => groupFiles(files), [files]);
  return (
    <div>
      {groups.map((group) => (
        <Group key={group.id} group={group} />
      ))}
    </div>
  );
}
