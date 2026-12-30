import type { ReadonlySignal, Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { DISCONNECTED, disconnected } from '../state/connection';
import { ensureHistory } from '../state/history';
import { invalidateGraphRefs } from '../state/refs';
import {
  changesCollapsed,
  historyCollapsed,
  PANE_DEFAULT_PERCENT,
  PANE_MAX_PERCENT,
  PANE_MIN_PERCENT,
  panePercent,
  paneStyle,
  setPanePercent,
} from '../state/sidebar';
import { historyVisible, loadError, openChanges, repoState } from '../state/store';
import {
  activeState,
  activeWorkspace,
  allFiles,
  stateFor,
  unavailable,
  workspaces,
} from '../state/workspaces';
import { ChangeList } from './ChangeList';
import { SidebarPlaceholder } from './EmptyState';
import { HistoryList } from './HistoryList';
import { KIND_ICON } from './Icon';
import { IconButton } from './IconButton';
import { percentOfGrandparent, Sash } from './Sash';
import { ExpandChevron } from './tree-row';
import { Unavailable } from './Unavailable';

const KEY_STEP = 5;

function Pane({
  title,
  collapsed,
  style,
  actions,
  children,
}: {
  title: string;
  collapsed: Signal<boolean>;
  style?: ReadonlySignal<string> | undefined;
  actions?: ComponentChildren;
  children: ComponentChildren;
}) {
  const open = !collapsed.value;
  return (
    <div class={`flex min-h-0 flex-col ${open ? 'flex-1' : 'shrink-0'}`} style={style}>
      <h2 class={`flex shrink-0 items-center ${actions ? 'pr-3' : ''}`}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            collapsed.value = open;
          }}
          class="flex min-w-0 flex-1 items-center gap-1 px-1 text-xs/6 font-medium text-description-foreground uppercase hover:text-editor-foreground focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-border"
        >
          <ExpandChevron expanded={open} />
          {title}
        </button>
        {actions}
      </h2>
      <div class={`min-h-0 flex-1 overflow-auto ${open ? '' : 'hidden'}`}>{children}</div>
    </div>
  );
}

const currentPercent = () => panePercent.peek();

const percentPerPx = percentOfGrandparent('y');

function PaneSash() {
  return (
    <Sash
      name="pane"
      axis="y"
      label="Resize changes"
      value={panePercent}
      min={PANE_MIN_PERCENT}
      max={PANE_MAX_PERCENT}
      step={KEY_STEP}
      initial={PANE_DEFAULT_PERCENT}
      current={currentPercent}
      unitsPerPx={percentPerPx}
      set={setPanePercent}
    />
  );
}

function WorkspaceChanges({ id, name }: { id: string; name: string }) {
  const [expanded, setExpanded] = useState<boolean>();
  if (unavailable.value.has(id)) return <Unavailable id={id} />;
  const state = stateFor(id);
  const count = new Set(state?.files.map((file) => file.path)).size;
  const open = expanded ?? count > 0;
  const branch = state?.branch;
  return (
    <section>
      <div class="flex items-center gap-2 border-t border-panel-border bg-title-bar-background pr-3 text-xs/6">
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-1 pl-1 text-left"
          aria-expanded={open}
          title={[name, branch?.detached ? 'Detached HEAD' : branch?.head]
            .filter(Boolean)
            .join(' · ')}
          onClick={() => setExpanded(!open)}
        >
          <ExpandChevron expanded={open} />
          <span class="truncate font-medium">{name}</span>
          <span class="min-w-0 flex-1 truncate text-description-foreground">
            {branch?.detached ? 'Detached HEAD' : branch?.head}
          </span>
          <span class="shrink-0">{state ? count : '…'}</span>
        </button>
        <IconButton icon={KIND_ICON.changes} label="Open Changes" onClick={() => openChanges(id)} />
      </div>
      {open && state && <ChangeList files={state.files} />}
    </section>
  );
}

function Changes() {
  if (workspaces.value.length)
    return (
      <>
        {workspaces.value.map((w) => (
          <WorkspaceChanges key={w.id} {...w} />
        ))}
      </>
    );
  const state = repoState.value;
  const error = loadError.value;
  if (state !== null) return <ChangeList files={state.files} />;
  return (
    <SidebarPlaceholder>
      {error === null
        ? 'Loading…'
        : disconnected.value
          ? DISCONNECTED
          : 'Could not load the change list. Reload the page to retry.'}
    </SidebarPlaceholder>
  );
}

export function SourceControl() {
  const both = !changesCollapsed.value && !historyCollapsed.value;

  const showHistory = historyVisible.value;
  const id = activeWorkspace.value;
  const list = workspaces.value;
  const count = list.length ? new Set(allFiles.value.map((file) => file.path)).size : 0;
  useEffect(() => {
    if (!showHistory) {
      invalidateGraphRefs();
      return;
    }
    void ensureHistory(activeState.peek());
  }, [showHistory, id]);

  return (
    <div class="flex h-full flex-col">
      <Pane
        title={
          list.length
            ? `Changes ${count}${unavailable.value.size ? ' · Incomplete' : ''}`
            : 'Changes'
        }
        collapsed={changesCollapsed}
        style={both ? paneStyle : undefined}
        actions={
          <IconButton icon={KIND_ICON.changes} label="Open Changes" onClick={() => openChanges()} />
        }
      >
        <Changes />
      </Pane>
      <div class="relative shrink-0 border-t border-panel-border">{both && <PaneSash />}</div>
      <Pane
        title="History"
        collapsed={historyCollapsed}
        actions={
          list.length ? (
            <span class="relative flex min-w-0 items-center">
              <select
                class="min-w-0 max-w-40 appearance-none truncate bg-side-bar-background pr-4 text-right text-xs [text-align-last:right]"
                aria-label="History workspace"
                value={id}
                onChange={(e) => {
                  activeWorkspace.value = e.currentTarget.value;
                }}
              >
                {list.map((w) => (
                  <option key={w.id} value={w.id} class="text-left [text-align-last:auto]">
                    {w.name}
                  </option>
                ))}
              </select>
              <span class="pointer-events-none absolute right-0 text-description-foreground">
                <ExpandChevron expanded />
              </span>
            </span>
          ) : null
        }
      >
        {unavailable.value.has(id) ? <Unavailable id={id} /> : <HistoryList key={id} />}
      </Pane>
    </div>
  );
}
