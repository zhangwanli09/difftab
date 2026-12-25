import { useComputed } from '@preact/signals';
import { Component, type ComponentChildren } from 'preact';
import { useMemo } from 'preact/hooks';
import {
  changesContextOf,
  changesEntryOf,
  changesFilesOf,
  changesOutdated,
  changesStates,
  codeOf,
  ensureChangesSegment,
  expandChangesContext,
  repoState,
} from '../state/store';
import { StatusBadge } from './ChangeList';
import { LOADING, Notice, Panel } from './DiffView';
import { Segment, useSegmentWatcher, type Watcher } from './MultiDiff';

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

export function WorktreeChangesView() {
  const files = repoState.value?.files;
  const { scroller, watcher } = useSegmentWatcher();
  const ordered = useMemo(() => (files === undefined ? null : changesFilesOf(files)), [files]);

  let body: ComponentChildren;
  if (ordered === null) body = <Notice>Loading…</Notice>;
  else if (ordered.length === 0) body = <Notice>No changes</Notice>;
  else {
    body = ordered.map((file) => (
      <ChangesSegmentShell key={file.path} path={file.path} watcher={watcher} />
    ));
  }
  return <Panel scrollRef={scroller}>{body}</Panel>;
}
