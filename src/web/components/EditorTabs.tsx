import { computed, type ReadonlySignal, useComputed, useSignal } from '@preact/signals';
import { Columns2, Eye, type LucideIcon, Pilcrow, Rows2, TextWrap, X } from 'lucide-preact';
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import {
  activeGroup,
  draggingEditor,
  type Editor,
  type EditorGroup,
  filePathOf,
  keyOf,
  pinEditor,
  worktreePathOf,
} from '../state/editors';
import { commitDetails, commitFilesOf, shortSha } from '../state/history';
import { type DiffOutputFormat, toggleDiffOutputFormat } from '../state/layout';
import {
  activateEditor,
  changesStates,
  closeEditor,
  codeByPath,
  commitChangesStates,
  commitDiffStates,
  type DiffRequestState,
  diffPreviewOf,
  diffStates,
  filePreviewOf,
  fileStates,
  ignoreWhitespace,
  isSegmentOf,
  moveEditorTo,
  type PreviewAction,
  toggleIgnoreWhitespace,
  toggleWordWrap,
  wordWrap,
} from '../state/store';
import { allFiles, local, owner, unavailable, workspaceName } from '../state/workspaces';
import { CODE_COLORS, splitForDisplay } from './ChangeList';
import { inRightHalf, leftTarget } from './drag';
import { Icon, KIND_ICON } from './Icon';
import { IconButton } from './IconButton';
import { Toggle } from './Toggle';
import { CopyButton } from './tree-row';

const TAB_CLASS = 'group flex shrink-0 items-center border-b text-sm';

interface EditorActionState {
  copyText: string | null;
  preview: PreviewAction | null;
  format: boolean;
  whitespace: boolean;
  wrap: boolean;
}

const NO_ACTIONS: EditorActionState = {
  copyText: null,
  preview: null,
  format: false,
  whitespace: false,
  wrap: false,
};

function actionsOf(editor: Editor | null): EditorActionState {
  if (editor && unavailable.value.has(owner(editor.path))) return NO_ACTIONS;
  switch (editor?.kind) {
    case undefined:
      return NO_ACTIONS;
    case 'file': {
      const state = fileStates.value.get(editor.path);
      if (state?.status !== 'ready' || state.payload.kind !== 'text') return NO_ACTIONS;
      const { payload } = state;
      const preview = filePreviewOf(payload, editor.path);
      return {
        ...NO_ACTIONS,
        copyText: payload.content,
        preview,
        wrap: !preview?.pressed,
      };
    }
    case 'diff':
    case 'commit': {
      const state =
        editor.kind === 'commit'
          ? commitDiffStates.value.get(keyOf(editor))
          : diffStates.value.get(editor.path);
      if (state?.status !== 'ready' || !('patch' in state.payload)) return NO_ACTIONS;
      const { payload } = state;
      const preview = diffPreviewOf(payload);
      if (preview?.pressed) return { ...NO_ACTIONS, preview };
      return {
        ...NO_ACTIONS,
        preview,
        format: true,
        wrap: true,
        whitespace: payload.kind === 'text',
      };
    }
    case 'commit-changes': {
      if (commitFilesOf(commitDetails.value.get(editor.sha)).kind !== 'files') return NO_ACTIONS;
      return multiDiffActions(commitChangesStates.value, (key) => isSegmentOf(editor.sha, key));
    }
    case 'changes': {
      if (!allFiles.value.some((file) => !editor.path || owner(editor.path) === owner(file.path)))
        return NO_ACTIONS;
      return multiDiffActions(
        changesStates.value,
        (key) => !editor.path || owner(editor.path) === owner(key),
      );
    }
  }
}

function multiDiffActions(
  states: ReadonlyMap<string, DiffRequestState>,
  owned: (key: string) => boolean,
): EditorActionState {
  let preview = null;
  for (const [key, state] of states) {
    if (!owned(key) || state.status !== 'ready') continue;
    preview = diffPreviewOf(state.payload);
    if (preview) break;
  }
  return {
    ...NO_ACTIONS,
    preview,
    format: true,
    wrap: true,
    whitespace: true,
  };
}

const FORMAT_TOGGLE: Record<DiffOutputFormat, { icon: LucideIcon; label: string }> = {
  'side-by-side': { icon: Rows2, label: 'View inline' },
  'line-by-line': { icon: Columns2, label: 'View side by side' },
};

export function distinguishingDirs(paths: readonly string[]): Map<string, string> {
  const byName = new Map<string, { path: string; segments: string[] }[]>();
  for (const path of new Set(paths)) {
    const { name } = splitForDisplay(path);
    const entry = { path, segments: local(path).split('/').slice(0, -1) };
    const label = `${owner(path)}/${name}`;
    const group = byName.get(label);
    if (group === undefined) byName.set(label, [entry]);
    else group.push(entry);
  }
  const dirs = new Map<string, string>();
  for (const group of byName.values()) {
    if (group.length === 1) continue;
    for (const { path, segments } of group) {
      let shared = 0;
      for (const other of group) {
        if (other.path === path) continue;
        let n = 0;
        while (n < segments.length && segments.at(-1 - n) === other.segments.at(-1 - n)) n++;
        shared = Math.max(shared, n);
      }
      const count = Math.min(shared + 1, segments.length);
      const tail = segments.slice(segments.length - count).join('/');
      dirs.set(path, count < segments.length ? `…/${tail}` : tail);
    }
  }
  return dirs;
}

interface GroupView {
  actions: ReadonlySignal<EditorActionState>;
  actionCount: ReadonlySignal<number>;
  dirs: ReadonlySignal<Map<string, string>>;
}

const views = new WeakMap<EditorGroup, GroupView>();

function viewOf(group: EditorGroup): GroupView {
  let view = views.get(group);
  if (view === undefined) {
    const actions = computed(() => actionsOf(group.active.value));
    view = {
      actions,
      actionCount: computed(() => {
        const state = actions.value;
        return (
          Number(state.preview !== null) +
          Number(state.copyText !== null) +
          Number(state.format) +
          Number(state.whitespace) +
          Number(state.wrap)
        );
      }),
      dirs: computed(() =>
        distinguishingDirs(
          group.editors.value.flatMap((editor) => {
            const path = filePathOf(editor);
            return path === null ? [] : [path];
          }),
        ),
      ),
    };
    views.set(group, view);
  }
  return view;
}

function tabTitle(editor: Editor): string {
  switch (editor.kind) {
    case 'changes':
      return 'Working tree changes';
    case 'commit':
      return `${local(editor.path)} @ ${local(editor.sha)}`;
    case 'commit-changes':
      return `${editor.subject} @ ${local(editor.sha)}`;
    default:
      return local(editor.path);
  }
}

function TabLabel({ editor }: { editor: Editor }) {
  switch (editor.kind) {
    case 'diff':
    case 'file':
      return <>{splitForDisplay(editor.path).name}</>;
    case 'commit':
      return (
        <>
          {splitForDisplay(editor.path).name}
          <span class="ml-1.5 font-mono text-xs text-description-foreground">
            {shortSha(editor.sha)}
          </span>
        </>
      );
    case 'commit-changes':
      return (
        <>
          <span class="mr-1.5 font-mono text-xs text-description-foreground">
            {shortSha(editor.sha)} ·
          </span>
          {editor.subject}
        </>
      );
    case 'changes':
      return <>Changes</>;
  }
}

const DRAG_TYPE = 'application/x-difftab-editor';

function Tab({
  group,
  editor,
  index,
  active,
  focused,
  dir,
}: {
  group: EditorGroup;
  editor: Editor;
  index: number;
  active: boolean;
  focused: boolean;
  dir: string | undefined;
}) {
  const key = keyOf(editor);
  const workspace = workspaceName(editor.path);
  const self = useRef<HTMLDivElement>(null);
  const actionCount = active ? viewOf(group).actionCount.value : 0;
  const code = useComputed(() => {
    const path = worktreePathOf(editor);
    return path === null ? undefined : codeByPath.value.get(path);
  }).value;
  const color = code === undefined ? '' : CODE_COLORS[code];

  useEffect(() => {
    if (active) self.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, actionCount]);

  return (
    <div
      ref={self}
      data-tab-index={index}
      class={`${TAB_CLASS} ${
        active
          ? `border-editor-foreground bg-editor-background ${focused ? 'text-editor-foreground' : 'text-description-foreground'}`
          : 'border-transparent text-description-foreground hover:bg-list-hover-background'
      }`}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        data-global-changes={editor.kind === 'changes' && !editor.path ? true : undefined}
        title={[workspace, tabTitle(editor)].filter(Boolean).join(' · ')}
        draggable
        onDragStart={(event) => {
          event.dataTransfer?.setData(DRAG_TYPE, key);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
          draggingEditor.value = { group, key };
        }}
        onDragEnd={() => {
          draggingEditor.value = null;
        }}
        onClick={() => activateEditor(key, group)}
        onDblClick={() => pinEditor(key, group)}
        onAuxClick={(event) => {
          if (event.button === 1) closeEditor(key, group);
        }}
        class="flex items-center gap-1.5 self-stretch pl-3 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-border"
      >
        <Icon icon={KIND_ICON[editor.kind]} class="shrink-0" />
        <span class={`max-w-64 min-w-0 truncate pr-0.5 ${editor.pinned ? '' : 'italic'} ${color}`}>
          <TabLabel editor={editor} />
          {workspace && <span class="ml-1.5 text-xs text-description-foreground">{workspace}</span>}
          {dir && <span class="ml-1.5 text-xs text-description-foreground">{dir}</span>}
        </span>
      </button>
      <span
        class={
          active
            ? 'flex px-1.5'
            : 'flex px-1.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
        }
      >
        <IconButton icon={X} label="Close" onClick={() => closeEditor(key, group)} />
      </span>
    </div>
  );
}

function EditorActions({ group }: { group: EditorGroup }) {
  const view = viewOf(group);
  const editor = group.active.value;
  if (editor === null || view.actionCount.value === 0) return null;
  const { copyText, preview, format, whitespace, wrap } = view.actions.value;
  const previewToggle = preview && (
    <Toggle icon={Eye} label="Preview" pressed={preview.pressed} onClick={preview.toggle} />
  );
  return (
    <span class="flex shrink-0 items-center px-1.5">
      {wrap && (
        <Toggle
          icon={TextWrap}
          label="Word Wrap"
          pressed={wordWrap.value}
          onClick={toggleWordWrap}
        />
      )}
      {copyText !== null && (
        <CopyButton key={keyOf(editor)} text={copyText} label="Copy file contents" />
      )}
      {whitespace && (
        <Toggle
          icon={Pilcrow}
          label="Hide whitespace changes"
          pressed={ignoreWhitespace.value}
          onClick={toggleIgnoreWhitespace}
        />
      )}
      {format && (
        <IconButton
          {...FORMAT_TOGGLE[group.format.value]}
          onClick={() => toggleDiffOutputFormat(group.format)}
        />
      )}
      {previewToggle}
    </span>
  );
}

function dropIndex(event: DragEvent): number | undefined {
  const target = event.target instanceof Element ? event.target.closest('[data-tab-index]') : null;
  if (!(target instanceof HTMLElement)) return undefined;
  const index = Number(target.dataset.tabIndex);
  return inRightHalf(event, target) ? index + 1 : index;
}

const draggedFromOther = (group: EditorGroup) => {
  const dragging = draggingEditor.peek();
  return dragging !== null && dragging.group !== group ? dragging : null;
};

export function EditorTabs({ group }: { group: EditorGroup }) {
  const active = group.activeKey.value;
  const focused = useComputed(() => activeGroup.value === group).value;
  const dirs = viewOf(group).dirs.value;
  const over = useSignal(false);
  const highlighted = useComputed(() => over.value && draggingEditor.value !== null).value;
  const onDragOver = (event: JSX.TargetedDragEvent<HTMLDivElement>) => {
    if (draggedFromOther(group) === null) return;
    event.preventDefault();
    over.value = true;
  };
  const onDragLeave = (event: JSX.TargetedDragEvent<HTMLDivElement>) => {
    if (leftTarget(event)) over.value = false;
  };
  const onDrop = (event: JSX.TargetedDragEvent<HTMLDivElement>) => {
    over.value = false;
    const dragging = draggedFromOther(group);
    if (dragging === null) return;
    event.preventDefault();
    event.stopPropagation();
    draggingEditor.value = null;
    moveEditorTo(dragging.group, dragging.key, group, dropIndex(event));
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 只接拖放投放，不是可操作的控件，没有对应的 role
    <div
      class={`flex h-9 shrink-0 divider-b ${highlighted ? 'bg-editor-group-drop-background' : 'bg-title-bar-background'}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div
        role="tablist"
        aria-label="Open editors"
        class="flex min-w-0 flex-1 overflow-x-auto scrollbar-none"
      >
        {group.editors.value.map((editor, index) => {
          const key = keyOf(editor);
          return (
            <Tab
              key={key}
              group={group}
              editor={editor}
              index={index}
              active={key === active}
              focused={focused}
              dir={dirs.get(editor.path)}
            />
          );
        })}
      </div>
      <EditorActions group={group} />
    </div>
  );
}
