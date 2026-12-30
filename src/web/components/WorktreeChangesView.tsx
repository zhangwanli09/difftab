import { useComputed } from '@preact/signals';
import { Component, type ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import {
  changesContextOf,
  changesEntryOf,
  changesFilesOf,
  changesOutdated,
  changesStates,
  codeOf,
  ensureChangesSegment,
  expandChangesContext,
} from '../state/store';
import { allFiles, stateFor, unavailable, workspaces } from '../state/workspaces';
import { StatusBadge } from './ChangeList';
import { LOADING, Notice, Panel } from './DiffView';
import { Segment, useSegmentWatcher, type Watcher } from './MultiDiff';
import { ExpandChevron } from './tree-row';
import { Unavailable } from './Unavailable';

function ChangesSegment({ path, watcher }: SegmentProps) {
  const state = useComputed(() => changesStates.value.get(path)).value ?? LOADING;
  const context = useComputed(() => changesContextOf(path)).value;
  const outdated = useComputed(() => changesOutdated(path)).value;
  const code = useComputed(() => {
    const entry = changesEntryOf(path);
    return entry === undefined ? null : codeOf(entry);
  }).value;
  return (
    <Segment
      path={path}
      badge={code !== null && <StatusBadge code={code} />}
      state={state}
      context={context}
      watcher={watcher}
      source={outdated}
      ensure={() => ensureChangesSegment(path)}
      onExpand={() => expandChangesContext(path)}
    />
  );
}

interface SegmentProps {
  path: string;
  watcher: Watcher | null;
}

class ChangesSegmentShell extends Component<SegmentProps> {
  override shouldComponentUpdate(next: SegmentProps): boolean {
    return next.path !== this.props.path || next.watcher !== this.props.watcher;
  }

  override render() {
    return <ChangesSegment path={this.props.path} watcher={this.props.watcher} />;
  }
}

function ChangesSection({
  id,
  name,
  watcher,
}: {
  id: string;
  name?: string;
  watcher: Watcher | null;
}) {
  const [open, setOpen] = useState(true);
  const files = stateFor(id)?.files;
  const ordered = useMemo(() => (files === undefined ? null : changesFilesOf(files)), [files]);

  let body: ComponentChildren;
  if (ordered === null) body = <Notice>Loading…</Notice>;
  else if (ordered.length === 0) body = <Notice>No changes</Notice>;
  else {
    body = ordered.map((file) => (
      <ChangesSegmentShell key={file.path} path={file.path} watcher={watcher} />
    ));
  }
  if (unavailable.value.has(id)) return <Unavailable id={id} />;
  if (!name) return <>{body}</>;
  if (!ordered?.length) return null;
  return (
    <section class="workspace-changes">
      <button
        type="button"
        aria-expanded={open}
        class="sticky top-0 z-20 flex h-8 w-full items-center gap-2 border-b border-panel-border bg-title-bar-background px-2 text-sm font-medium"
        onClick={() => setOpen(!open)}
      >
        <ExpandChevron expanded={open} />
        <span class="truncate">{name}</span>
        {ordered.length}
      </button>
      {open && body}
    </section>
  );
}

export function WorktreeChangesView({ id = '' }: { id?: string }) {
  const { scroller, watcher } = useSegmentWatcher();
  const list = workspaces.value;
  const global = !id && list.length > 0;
  const incomplete = unavailable.value.size > 0;
  const pending = list.some((w) => !stateFor(w.id) && !unavailable.value.has(w.id));
  return (
    <Panel scrollRef={scroller}>
      {global ? (
        <>
          {incomplete && <Notice>Incomplete results</Notice>}
          {pending && <Notice>Loading…</Notice>}
          {!pending && !incomplete && !allFiles.value.length && <Notice>No changes</Notice>}
          {list.map((w) => (
            <ChangesSection key={w.id} {...w} watcher={watcher} />
          ))}
        </>
      ) : (
        <ChangesSection id={id} watcher={watcher} />
      )}
    </Panel>
  );
}
