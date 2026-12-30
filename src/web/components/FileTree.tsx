import { untracked, useComputed, useSignalEffect } from '@preact/signals';
import { useRef } from 'preact/hooks';
import type { TreeEntry } from '../../server/shared/protocol';
import { activeEditorPath, editorKey, pinEditor } from '../state/editors';
import { type ChangeCode, codeByPath, openFile } from '../state/store';
import { expandedDirs, ROOT, revealPath, toggleDir, treeCache, treeErrors } from '../state/tree';
import { local, scoped, unavailable, workspaces } from '../state/workspaces';
import { CODE_COLORS, STATUS_SLOT, StatusBadge } from './ChangeList';
import {
  ChevronPlaceholder,
  CopyPathButton,
  ExpandChevron,
  indent,
  PlaceholderRow,
  ROW_BASE,
  SELECTED,
  TreeLevelList,
  TreeRow,
} from './tree-row';
import { Unavailable } from './Unavailable';

function DirBadge({ code }: { code: ChangeCode }) {
  return (
    <span
      role="img"
      aria-label="Contains changes"
      title="Contains changes"
      class={`${STATUS_SLOT} flex items-center justify-center ${CODE_COLORS[code]}`}
    >
      <span class="size-1.5 rounded-full bg-current" />
    </span>
  );
}

const ROW_CLASS = `${ROW_BASE} items-center scroll-mt-1`;

function Row({ entry, depth }: { entry: TreeEntry; depth: number }) {
  const isDir = entry.kind === 'directory';
  const expanded = useComputed(() => expandedDirs.value.has(entry.path));

  const rowClass = useComputed(() => {
    const selected = !isDir && activeEditorPath.value === entry.path;
    const tone = selected
      ? SELECTED
      : entry.ignored
        ? 'text-description-foreground opacity-60'
        : '';
    return `${ROW_CLASS} ${tone}`;
  });

  const code = useComputed(() => codeByPath.value.get(entry.path) ?? null).value;
  const nameClass = code === null ? 'min-w-0 truncate' : `min-w-0 truncate ${CODE_COLORS[code]}`;

  const isExpanded = isDir && expanded.value;

  const button = useRef<HTMLButtonElement>(null);
  useSignalEffect(() => {
    if (activeEditorPath.value === entry.path) button.current?.scrollIntoView({ block: 'nearest' });
  });

  return (
    <TreeRow
      buttonRef={button}
      onClick={() => (isDir ? toggleDir(entry.path) : openFile(entry.path))}
      onDblClick={isDir ? undefined : () => pinEditor(editorKey('file', entry.path))}
      title={local(entry.path) || entry.name}
      aria-expanded={isDir ? isExpanded : undefined}
      class={rowClass}
      style={indent(depth)}
      badge={code !== null && (isDir ? <DirBadge code={code} /> : <StatusBadge code={code} />)}
      actions={local(entry.path) ? <CopyPathButton path={entry.path} /> : null}
      sublevel={isExpanded && <Level path={entry.path} depth={depth + 1} />}
    >
      {isDir ? <ExpandChevron expanded={isExpanded} /> : <ChevronPlaceholder />}
      <span class={nameClass}>{entry.name}</span>
    </TreeRow>
  );
}

function Level({ path, depth }: { path: string; depth: number }) {
  const entries = useComputed(() => treeCache.value.get(path)).value;
  const error = useComputed(() => treeErrors.value.get(path)).value;

  const placeholder =
    entries === undefined ? (error ?? 'Loading…') : entries.length === 0 ? 'Empty' : null;
  return (
    <TreeLevelList depth={depth}>
      {placeholder !== null ? (
        <PlaceholderRow text={placeholder} depth={depth} />
      ) : (
        entries?.map((entry) => <Row key={entry.path} entry={entry} depth={depth} />)
      )}
    </TreeLevelList>
  );
}

export function FileTree() {
  useSignalEffect(() => {
    const path = activeEditorPath.value;
    if (path !== null) untracked(() => revealPath(path));
  });
  return (
    <div class="pt-1">
      {workspaces.value.length ? (
        <TreeLevelList depth={0}>
          {workspaces.value.map(({ id, name }) =>
            unavailable.value.has(id) ? (
              <li key={id}>
                <Unavailable id={id} />
              </li>
            ) : (
              <Row
                key={id}
                entry={{ kind: 'directory', name, path: scoped(id, ''), ignored: false }}
                depth={0}
              />
            ),
          )}
        </TreeLevelList>
      ) : (
        <Level path={ROOT} depth={0} />
      )}
    </div>
  );
}
