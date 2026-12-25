import { useComputed } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { CommitFileEntry } from '../../server/shared/protocol';
import { commitDetails, commitFilesOf } from '../state/history';
import {
  commitChangesStates,
  ensureSegment,
  expandSegmentContext,
  segmentContextOf,
  segmentKey,
} from '../state/store';
import { StatusBadge } from './ChangeList';
import { ErrorDetail, LOADING, MergeNotice, Notice, Panel } from './DiffView';
import { Segment, useSegmentWatcher, type Watcher } from './MultiDiff';

function CommitSegment({
  sha,
  file,
  watcher,
}: {
  sha: string;
  file: CommitFileEntry;
  watcher: Watcher | null;
}) {
  const key = segmentKey(sha, file.path);
  const state = useComputed(() => commitChangesStates.value.get(key)).value ?? LOADING;
  const context = useComputed(() => segmentContextOf(key)).value;
  return (
    <Segment
      path={file.path}
      badge={<StatusBadge code={file.status} />}
      state={state}
      context={context}
      sha={sha}
      watcher={watcher}
      source={file}
      ensure={() => ensureSegment(sha, file)}
      onExpand={() => expandSegmentContext(sha, file)}
    />
  );
}

export function CommitChangesView({ sha }: { sha: string }) {
  const detail = useComputed(() => commitDetails.value.get(sha)).value;
  const { scroller, watcher } = useSegmentWatcher();

  const view = commitFilesOf(detail);
  let body: ComponentChildren;
  if (view.kind === 'notice') body = <Notice>{view.text}</Notice>;
  else if (view.kind === 'error') {
    body = (
      <Notice>
        Could not load the commit
        <ErrorDetail message={view.message} />
      </Notice>
    );
  } else {
    body = view.files.map((file) => (
      <CommitSegment key={file.path} sha={sha} file={file} watcher={watcher} />
    ));
  }
  const merge = detail?.status === 'ready' && detail.detail.parents.length > 1;
  return (
    <Panel scrollRef={scroller}>
      {merge && <MergeNotice />}
      {body}
    </Panel>
  );
}
