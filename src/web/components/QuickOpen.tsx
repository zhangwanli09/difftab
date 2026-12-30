import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { isAbsentFromWorktree } from '../../server/shared/protocol';
import {
  fileList,
  fileListError,
  loadFileList,
  matchFiles,
  missingLists,
  type PathMatch,
  quickOpenVisible,
} from '../state/quick-open';
import { SHORTCUTS } from '../state/shortcuts';
import { openFile } from '../state/store';
import { allFiles, local, workspaceName, workspaces } from '../state/workspaces';
import { splitForDisplay } from './ChangeList';
import { QuickPick, type RowProps } from './QuickPick';

function changedPaths(): PathMatch[] {
  const files = allFiles.value;
  return files
    .filter((file) => !isAbsentFromWorktree(file))
    .map((file) => ({ path: file.path, score: 0, positions: [] }));
}

export function QuickOpen({ anchor }: { anchor: RefObject<HTMLElement> }) {
  const returnFocus = useRef(document.activeElement as HTMLElement | null);

  useEffect(() => {
    void loadFileList();
  }, [workspaces.value]);

  const close = () => {
    quickOpenVisible.value = false;
    returnFocus.current?.focus?.();
  };

  return (
    <QuickPick<PathMatch, null>
      idPrefix="quick-open"
      label={SHORTCUTS.goToFile.label}
      inputLabel="Search files by name"
      placeholder="Search files by name"
      anchor={anchor}
      match={(query) => {
        if (query.trim() === '') return changedPaths();
        const paths = fileList.value;
        return paths === null ? [] : matchFiles(paths, query);
      }}
      keyOf={(match) => match.path}
      Row={PathRow}
      context={null}
      status={fileListError.value ?? (missingLists.value.length ? 'Incomplete file list' : null)}
      noMatch={(query) =>
        query.trim() === ''
          ? 'No changed files — type to search by name'
          : fileList.value === null
            ? 'Loading…'
            : 'No matching files'
      }
      onPick={(match) => openFile(match.path, { pinned: true })}
      onClose={close}
    />
  );
}

function PathRow({ item }: RowProps<PathMatch, null>) {
  const { dir, name } = splitForDisplay(item.path);
  const hit = new Set(item.positions);
  const nameStart = local(item.path).length - name.length;
  return (
    <div class="truncate" title={local(item.path)}>
      {emphasize(name, nameStart, hit)}
      {workspaceName(item.path) && (
        <span class="ml-2 text-xs text-description-foreground">{workspaceName(item.path)}</span>
      )}
      {dir && (
        <span class="ml-2 text-xs text-description-foreground">{emphasize(dir, 0, hit)}</span>
      )}
    </div>
  );
}

function emphasize(text: string, offset: number, hit: ReadonlySet<number>): ComponentChildren {
  if (hit.size === 0) return text;
  const parts: ComponentChildren[] = [];
  let run = '';
  let bold = false;
  const flush = () => {
    if (run === '') return;
    parts.push(bold ? <b class="font-semibold text-editor-foreground">{run}</b> : run);
    run = '';
  };
  for (let i = 0; i < text.length; i += 1) {
    const isHit = hit.has(offset + i);
    if (isHit !== bold) {
      flush();
      bold = isHit;
    }
    run += text[i];
  }
  flush();
  return parts;
}
