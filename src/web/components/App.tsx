import {
  ChevronsDownUp,
  FileSearch,
  Folder,
  GitBranch,
  List,
  ListTree,
  type LucideIcon,
  Search,
} from 'lucide-preact';
import { Fragment } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { type ChangeView, changeView, toggleChangeView } from '../state/change-tree';
import { DISCONNECTED_NOTICE, disconnected } from '../state/connection';
import { groups } from '../state/editors';
import { quickOpenVisible } from '../state/quick-open';
import { ensureSearchFresh } from '../state/search';
import { handleGlobalKey, SHORTCUTS, type Shortcut, withShortcut } from '../state/shortcuts';
import { dragStyle, sidebarStyle } from '../state/sidebar';
import { activeTab, loadError } from '../state/store';
import { PRODUCT_NAME } from '../state/title';
import { collapseAll, loadDir, ROOT, refreshTree, treeCache } from '../state/tree';
import { activeState, activeWorkspace, workspaces } from '../state/workspaces';
import { BranchStatus } from './BranchStatus';
import { EditorGroupView } from './EditorGroup';
import { EditorSplitSash } from './EditorSplitSash';
import { FileTree } from './FileTree';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { DifftabMark } from './Logo';
import { QuickOpen } from './QuickOpen';
import { SearchView } from './SearchView';
import { SidebarSash } from './SidebarSash';
import { SourceControl } from './SourceControl';
import { ThemeToggle } from './ThemeToggle';
import { TREE_SCOPE } from './tree-row';
import { WatchBadge } from './WatchBadge';

const TABS: readonly {
  id: typeof activeTab.value;
  label: string;
  icon: LucideIcon;
  shortcut?: Shortcut;
}[] = [
  { id: 'changes', label: 'Changes', icon: GitBranch },
  { id: 'files', label: 'Files', icon: Folder },
  { id: 'search', label: SHORTCUTS.search.label, shortcut: SHORTCUTS.search, icon: Search },
];

const TAB_CLASS =
  'flex border-b px-3 py-1.5 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-border';

const VIEW_TOGGLE: Record<ChangeView, { icon: LucideIcon; label: string }> = {
  list: { icon: ListTree, label: 'View as tree' },
  tree: { icon: List, label: 'View as list' },
};

function SideBarTabRow() {
  const active = activeTab.value;
  return (
    <div class="flex shrink-0 items-center justify-between divider-b pr-3">
      <div class="flex" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active === tab.id}
            aria-label={tab.label}
            title={withShortcut(tab.label, tab.shortcut)}
            onClick={() => {
              activeTab.value = tab.id;
            }}
            class={`${TAB_CLASS} ${
              active === tab.id
                ? 'border-editor-foreground text-editor-foreground'
                : 'border-transparent text-description-foreground hover:bg-list-hover-background'
            }`}
          >
            <Icon icon={tab.icon} />
          </button>
        ))}
      </div>

      {active === 'changes' && (
        <IconButton {...VIEW_TOGGLE[changeView.value]} onClick={toggleChangeView} />
      )}

      {active === 'files' && (
        <IconButton icon={ChevronsDownUp} label="Collapse all" onClick={collapseAll} />
      )}
    </div>
  );
}

export function App() {
  const state = activeState.value;
  const list = workspaces.value;
  const error = disconnected.value ? DISCONNECTED_NOTICE : loadError.value;
  const tab = activeTab.value;
  const editorGroups = groups.value;

  useEffect(() => {
    if (tab === 'search') ensureSearchFresh();
    if (tab !== 'files') return;
    if (!workspaces.value.length && !treeCache.value.has(ROOT)) void loadDir(ROOT);
    refreshTree();
  }, [tab]);

  useEffect(() => {
    document.addEventListener('keydown', handleGlobalKey);
    return () => document.removeEventListener('keydown', handleGlobalKey);
  }, []);
  const goToFile = useRef<HTMLButtonElement>(null);

  return (
    <div class="flex h-screen bg-editor-background text-editor-foreground" style={dragStyle}>
      <aside
        class="relative flex shrink-0 flex-col border-r border-panel-border bg-side-bar-background"
        style={sidebarStyle}
      >
        <header class="flex h-9 shrink-0 items-center gap-2 border-b border-panel-border bg-title-bar-background px-3 text-sm font-medium">
          <Icon icon={DifftabMark} class="shrink-0" />
          <span
            class="min-w-0 flex-1 truncate"
            title={list.length ? list.map((w) => w.name).join('\n') : undefined}
          >
            {list.length ? `${list.length} Workspaces` : state?.repoName || PRODUCT_NAME}
          </span>
          <IconButton
            icon={FileSearch}
            label={SHORTCUTS.goToFile.label}
            shortcut={SHORTCUTS.goToFile}
            popup
            buttonRef={goToFile}
            onClick={() => {
              quickOpenVisible.value = !quickOpenVisible.value;
            }}
          />
          <ThemeToggle />
        </header>

        <SideBarTabRow />

        {error !== null && (
          <p
            role="alert"
            class="shrink-0 border-b border-warning-border bg-warning-background px-3 py-2 text-sm break-words"
          >
            {error}
          </p>
        )}

        <nav
          class={`${TREE_SCOPE} min-h-0 flex-1 text-sm/6 ${tab === 'files' ? 'overflow-auto' : ''}`}
        >
          {tab === 'files' ? <FileTree /> : tab === 'search' ? <SearchView /> : <SourceControl />}
        </nav>

        {state !== null && (
          <footer class="flex shrink-0 items-baseline gap-2 border-t border-panel-border px-3 py-1">
            <BranchStatus key={activeWorkspace.value} branch={state.branch} />
            <WatchBadge watch={state.watch} />
          </footer>
        )}

        <SidebarSash />
      </aside>

      <section class="flex min-w-0 flex-1">
        {editorGroups.map((group, index) => (
          <Fragment key={group.id}>
            <EditorGroupView group={group} first={index === 0 && editorGroups.length > 1} />
            {index === 0 && editorGroups.length > 1 && (
              <div class="relative shrink-0">
                <EditorSplitSash />
              </div>
            )}
          </Fragment>
        ))}
      </section>

      {quickOpenVisible.value && <QuickOpen anchor={goToFile} />}
    </div>
  );
}
