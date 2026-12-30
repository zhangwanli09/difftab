import { type Signal, useComputed, useSignal, useSignalEffect } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import {
  activeGroup,
  canSplit,
  draggingEditor,
  type EditorGroup,
  follow,
  groupFocusRequest,
  keyOf,
  type SplitSide,
} from '../state/editors';
import { observeDiffPanel } from '../state/layout';
import { splitStyle } from '../state/sidebar';
import { moveEditorTo, splitEditorTo } from '../state/store';
import { owner, unavailable } from '../state/workspaces';
import { CommitChangesView } from './CommitChangesView';
import { CommitDiffView, DiffView } from './DiffView';
import { edgeOf, leftTarget } from './drag';
import { EditorTabs } from './EditorTabs';
import { PanelEmptyState } from './EmptyState';
import { FileView } from './FileView';
import { GroupContext } from './group-context';
import { Unavailable } from './Unavailable';
import { WorktreeChangesView } from './WorktreeChangesView';

type DropZone = SplitSide | 'move' | null;

function zoneOf(group: EditorGroup, event: DragEvent, body: HTMLElement): DropZone {
  const dragging = draggingEditor.peek();
  if (dragging === null) return null;
  if (dragging.group !== group) return 'move';
  return canSplit(group) ? edgeOf(event, body) : null;
}

const OVERLAY_STYLE: Record<Exclude<DropZone, null>, string> = {
  left: 'left:0;right:50%',
  right: 'left:50%;right:0',
  move: 'left:0;right:0',
};

function DropOverlay({ zone }: { zone: Signal<DropZone> }) {
  const shown = draggingEditor.value === null ? null : zone.value;
  return shown === null ? null : (
    <div
      data-drop-zone={shown}
      class="pointer-events-none absolute inset-y-0 bg-editor-group-drop-background"
      style={OVERLAY_STYLE[shown]}
    />
  );
}

function GroupBody({ group }: { group: EditorGroup }) {
  const active = group.active.value;
  const body = useRef<HTMLDivElement>(null);
  const zone = useSignal<DropZone>(null);

  if (active === null) return <PanelEmptyState />;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 只接拖放投放，不是可操作的控件，没有对应的 role
    <div
      ref={body}
      class="relative flex min-h-0 flex-1 flex-col"
      onDragOver={(event) => {
        const next = body.current === null ? null : zoneOf(group, event, body.current);
        zone.value = next;
        if (next !== null) event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (leftTarget(event)) zone.value = null;
      }}
      onDrop={(event) => {
        const dragging = draggingEditor.peek();
        const next = body.current === null ? null : zoneOf(group, event, body.current);
        zone.value = null;
        if (dragging === null || next === null) return;
        event.preventDefault();
        draggingEditor.value = null;
        if (next === 'move') moveEditorTo(dragging.group, dragging.key, group);
        else splitEditorTo(group, dragging.key, next);
      }}
    >
      {unavailable.value.has(owner(active.path)) ? (
        <Unavailable id={owner(active.path)} />
      ) : active.kind === 'file' ? (
        <FileView key={keyOf(active)} path={active.path} />
      ) : active.kind === 'changes' ? (
        <WorktreeChangesView id={owner(active.path)} key={keyOf(active)} />
      ) : active.kind === 'commit-changes' ? (
        <CommitChangesView key={keyOf(active)} sha={active.sha} />
      ) : active.kind === 'commit' ? (
        <CommitDiffView key={keyOf(active)} sha={active.sha} path={active.path} />
      ) : (
        <DiffView key={keyOf(active)} path={active.path} />
      )}
      <DropOverlay zone={zone} />
    </div>
  );
}

export function EditorGroupView({ group, first }: { group: EditorGroup; first: boolean }) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    return el === null ? undefined : observeDiffPanel(el, group.width);
  }, [group]);

  useSignalEffect(() => {
    if (groupFocusRequest.value?.group !== group) return;
    root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  });

  const hasTabs = useComputed(() => group.active.value !== null).value;

  const focus = (event: Event) => {
    if (activeGroup.peek() !== group) {
      activeGroup.value = group;
      if (!(event.target instanceof Element && event.target.closest('[data-global-changes]')))
        follow(group.active.peek());
    }
  };

  return (
    <GroupContext.Provider value={group}>
      <div
        ref={root}
        class={
          first
            ? 'flex min-w-0 flex-col border-r border-panel-border'
            : 'flex min-w-0 flex-1 flex-col'
        }
        style={first ? splitStyle : undefined}
        onPointerDown={focus}
        onFocusIn={focus}
      >
        {hasTabs && <EditorTabs group={group} />}
        <GroupBody group={group} />
      </div>
    </GroupContext.Provider>
  );
}
