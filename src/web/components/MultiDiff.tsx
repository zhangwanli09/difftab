import type { ComponentChildren, Ref } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { DiffContext } from '../state/editors';
import { type DiffRequestState, ignoreWhitespace } from '../state/store';
import { local } from '../state/workspaces';
import { splitForDisplay } from './ChangeList';
import { DiffContent, fillsPanel } from './DiffView';
import { CopyPathButton, ExpandChevron } from './tree-row';

export interface Watcher {
  watch(el: Element, onChange: (visible: boolean) => void): () => void;
  disconnect(): void;
}

function createWatcher(root: Element): Watcher {
  const listeners = new Map<Element, (visible: boolean) => void>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
    },
    { root, rootMargin: '100% 0px' },
  );
  return {
    watch(el, onChange) {
      listeners.set(el, onChange);
      observer.observe(el);
      return () => {
        observer.unobserve(el);
        listeners.delete(el);
      };
    },
    disconnect: () => observer.disconnect(),
  };
}

export function useSegmentWatcher(): { scroller: Ref<HTMLDivElement>; watcher: Watcher | null } {
  const scroller = useRef<HTMLDivElement>(null);
  const [watcher, setWatcher] = useState<Watcher | null>(null);
  useLayoutEffect(() => {
    const root = scroller.current;
    if (root === null) return;
    const created = createWatcher(root);
    setWatcher(created);
    return () => created.disconnect();
  }, []);
  return { scroller, watcher };
}

function SegmentHeader({
  path,
  badge,
  collapsed,
  onToggle,
}: {
  path: string;
  badge: ComponentChildren;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { dir, name } = splitForDisplay(path);
  return (
    <div
      class="sticky top-0 [.workspace-changes_&]:top-8 z-10 flex h-8 items-center gap-1.5 border-b border-panel-border bg-side-bar-section-header-background pr-1.5 pl-2 text-sm"
      title={local(path)}
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggle}
        class="flex min-w-0 flex-1 items-center gap-1.5 self-stretch text-left focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-border"
      >
        <ExpandChevron expanded={!collapsed} />
        <span class="min-w-0 truncate">
          {name}
          {dir && <span class="ml-2 text-xs text-description-foreground">{dir}</span>}
        </span>
      </button>
      {badge}
      <CopyPathButton path={path} />
    </div>
  );
}

function bodyClass(state: DiffRequestState): string | undefined {
  if (state.status === 'loading') return 'min-h-[50vh]';
  return fillsPanel(state) ? 'flex h-96 flex-col' : undefined;
}

export function Segment({
  path,
  badge,
  state,
  context,
  sha,
  watcher,
  source,
  ensure,
  onExpand,
}: {
  path: string;
  badge: ComponentChildren;
  state: DiffRequestState;
  context: DiffContext;
  sha?: string | undefined;
  watcher: Watcher | null;
  source: unknown;
  ensure: () => void;
  onExpand: () => void;
}) {
  const self = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const whitespace = ignoreWhitespace.value;
  const ensureRef = useRef(ensure);
  ensureRef.current = ensure;

  useEffect(() => {
    const el = self.current;
    if (watcher === null || el === null) return;
    return watcher.watch(el, setVisible);
  }, [watcher]);

  useEffect(() => {
    if (visible && !collapsed) ensureRef.current();
  }, [visible, collapsed, whitespace, context, source]);

  return (
    <section ref={self} class="border-b border-panel-border">
      <SegmentHeader
        path={path}
        badge={badge}
        collapsed={collapsed}
        onToggle={() => setCollapsed(!collapsed)}
      />
      {!collapsed && (
        <div class={bodyClass(state)}>
          <DiffContent path={path} state={state} sha={sha} context={context} onExpand={onExpand} />
        </div>
      )}
    </section>
  );
}
