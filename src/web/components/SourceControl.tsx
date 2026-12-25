import type { ReadonlySignal, Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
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
import { ChangeList } from './ChangeList';
import { SidebarPlaceholder } from './EmptyState';
import { HistoryList } from './HistoryList';
import { KIND_ICON } from './Icon';
import { IconButton } from './IconButton';
import { percentOfGrandparent, Sash } from './Sash';
import { ExpandChevron } from './tree-row';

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

function Changes() {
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
  useEffect(() => {
    if (!showHistory) {
      invalidateGraphRefs();
      return;
    }
    void ensureHistory(repoState.peek());
  }, [showHistory]);

  return (
    <div class="flex h-full flex-col">
      <Pane
        title="Changes"
        collapsed={changesCollapsed}
        style={both ? paneStyle : undefined}
        actions={<IconButton icon={KIND_ICON.changes} label="Open Changes" onClick={openChanges} />}
      >
        <Changes />
      </Pane>
      <div class="relative shrink-0 border-t border-panel-border">{both && <PaneSash />}</div>
      <Pane title="History" collapsed={historyCollapsed}>
        <HistoryList />
      </Pane>
    </div>
  );
}
