import { UnfoldVertical } from 'lucide-preact';
import type { ComponentChildren, Ref } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { DiffPayload } from '../../server/shared/protocol';
import type { Gap } from '../diff/fold';
import type { LineKind } from '../diff/parse';
import { type DiffLine, type PreparedBlock, prepareDiff } from '../diff/render';
import { splitRows, unifiedLines } from '../diff/rows';
import {
  contextOf,
  type DiffContext,
  type EditorKey,
  editorKey,
  findEditor,
} from '../state/editors';
import { commitDetails } from '../state/history';
import {
  commitDiffStates,
  type DiffRequestState,
  diffPreviewOf,
  diffStates,
  expandContext,
  PATCH_DEFAULTS,
  type PatchRequest,
  type RenameInfo,
  wordWrap,
} from '../state/store';
import { local, owner } from '../state/workspaces';
import { useGroup } from './group-context';
import { Icon } from './Icon';
import { ImageDiff } from './ImageView';

export function Notice({ children }: { children: ComponentChildren }) {
  return <p class="p-4 text-sm text-description-foreground">{children}</p>;
}

export function ErrorDetail({ message }: { message: string }) {
  return <span class="mt-1 block font-mono break-words">{message}</span>;
}

function Patch({
  path,
  patch,
  full,
  ignoreWhitespace,
  context,
  onExpand,
}: {
  path: string;
  patch: string;
  full: boolean;
  ignoreWhitespace: boolean;
  context: DiffContext;
  onExpand: () => void;
}) {
  const blocks = useMemo(
    () => prepareDiff(local(path), patch, { ignoreWhitespace, full }),
    [path, patch, ignoreWhitespace, full],
  );
  const digits = useMemo(() => maxDigits(blocks), [blocks]);
  const [opened, setOpened] = useState<{ ignoreWhitespace: boolean; ids: ReadonlySet<number> }>({
    ignoreWhitespace,
    ids: NONE_EXPANDED,
  });
  const expanded = opened.ignoreWhitespace === ignoreWhitespace ? opened.ids : NONE_EXPANDED;
  const format = useGroup().format.value;
  const expandRef = useRef(onExpand);
  expandRef.current = onExpand;
  const table = useMemo(() => {
    const fold: Fold = {
      expanded,
      context,
      full,
      expand: (id) => {
        setOpened({ ignoreWhitespace, ids: new Set(expanded).add(id) });
        if (!full) expandRef.current();
      },
    };
    return format === 'side-by-side' ? (
      <SplitPatch blocks={blocks} fold={fold} />
    ) : (
      <UnifiedPatch blocks={blocks} fold={fold} />
    );
  }, [blocks, format, expanded, context, full, ignoreWhitespace]);
  if (blocks.length === 0) {
    return (
      <Notice>
        {ignoreWhitespace && patch === '' ? 'Only whitespace changes.' : 'File without changes.'}
      </Notice>
    );
  }
  return (
    <div
      class={`font-mono text-[13px] leading-5 ${WORD_MARKS}`}
      style={{ '--diff-digits': digits }}
    >
      {table}
    </div>
  );
}

const NONE_EXPANDED: ReadonlySet<number> = new Set();

function maxDigits(blocks: readonly PreparedBlock[]): number {
  let max = 0;
  const see = (line: DiffLine) => {
    max = Math.max(max, line.oldNo ?? 0, line.newNo ?? 0);
  };
  for (const block of blocks) {
    if (block.kind === 'gap') {
      block.lines.forEach(see);
      continue;
    }
    for (const group of block.groups) {
      if (group.kind === 'context') see(group.line);
      else {
        group.deleted.forEach(see);
        group.inserted.forEach(see);
      }
    }
  }
  return String(max).length;
}

const NUMBER_WIDTH = {
  split:
    'w-[max(4em,calc(var(--diff-digits,4)*1ch_+_1em))] min-w-[max(4em,calc(var(--diff-digits,4)*1ch_+_1em))]',
  unified: 'w-[max(3.5em,calc(var(--diff-digits,4)*1ch_+_1em))]',
} as const;

const PREFIX: Record<LineKind, string> = { context: '  ', delete: '- ', insert: '+ ' };

const GUTTER_TABLE = 'border-separate border-spacing-0';
const WORD_MARKS =
  '[&_del]:rounded-[0.2em] [&_del]:bg-diff-removed-text-background [&_del]:no-underline ' +
  '[&_ins]:rounded-[0.2em] [&_ins]:bg-diff-inserted-text-background [&_ins]:no-underline';

const GUTTER = 'diff-gutter whitespace-nowrap text-right text-description-foreground select-none';
const CODE = 'diff-code h-5 whitespace-pre pl-[0.5em]';

const CELLS = {
  split: { gutter: `${GUTTER} px-[0.5em] ${NUMBER_WIDTH.split}`, code: `${CODE} pr-[4.5em]` },
  unified: { gutter: GUTTER, code: `${CODE} pr-[8em]` },
} as const;

const UNIFIED_NUMBER = `inline-block px-[0.5em] ${NUMBER_WIDTH.unified}`;
const UNIFIED_NEW_NUMBER = `ml-[0.5em] ${UNIFIED_NUMBER}`;

type Row = { key: string; line: DiffLine | null } | { key: string; gap: Gap<DiffLine> };

const keyOf = (line: DiffLine) =>
  line.kind === 'insert' ? `i${line.newNo}` : `${line.kind[0]}${line.oldNo}`;

interface Fold {
  expanded: ReadonlySet<number>;
  context: DiffContext;
  full: boolean;
  expand: (id: number) => void;
}

const isOpen = (gap: Gap<DiffLine>, fold: Fold) =>
  fold.expanded.has(gap.id) && gap.lines.length > 0;

function gapLabel(gap: Gap<DiffLine>, fold: Fold): { text: string; clickable: boolean } {
  const lines =
    gap.count === null
      ? 'Show remaining lines'
      : `${gap.count} hidden ${gap.count === 1 ? 'line' : 'lines'}`;
  if (fold.context === 'unavailable') {
    return {
      text: `${gap.count === null ? 'Remaining lines' : lines} · too large to expand`,
      clickable: false,
    };
  }
  if (fold.expanded.has(gap.id) && !fold.full) return { text: 'Loading…', clickable: false };
  return { text: lines, clickable: true };
}

function GapCell({ gap, fold }: { gap: Gap<DiffLine>; fold: Fold }) {
  const { text, clickable } = gapLabel(gap, fold);
  const body = (
    <>
      <Icon icon={UnfoldVertical} size={14} />
      {text}
    </>
  );
  return clickable ? (
    <button
      type="button"
      onClick={() => fold.expand(gap.id)}
      class="flex w-full items-center gap-1.5 text-left hover:text-editor-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-border"
    >
      {body}
    </button>
  ) : (
    <span class="flex items-center gap-1.5">{body}</span>
  );
}

const lineOf = (row: Row) => ('gap' in row ? 'hunk' : (row.line?.kind ?? 'empty'));

function CodeCell({ row, side, fold }: { row: Row; side: Side; fold: Fold }) {
  if ('gap' in row) return side === 'new' ? null : <GapCell gap={row.gap} fold={fold} />;
  if (!row.line) return null;
  return (
    <>
      <span class="shrink-0 whitespace-pre select-none">{PREFIX[row.line.kind]}</span>
      <span
        data-code
        class={row.line.language ? `hljs ${row.line.language}` : 'hljs'}
        dangerouslySetInnerHTML={{ __html: row.line.html }}
      />
    </>
  );
}

type Side = 'unified' | 'old' | 'new';

interface SideProps {
  rows: Row[];
  fold: Fold;
  side: Side;
}

function lineNumbers(side: Side, line: DiffLine | null) {
  if (side === 'old') return line?.oldNo;
  if (side === 'new') return line?.newNo;
  return (
    <>
      <span class={UNIFIED_NUMBER}>{line?.oldNo}</span>
      <span class={UNIFIED_NEW_NUMBER}>{line?.newNo}</span>
    </>
  );
}

const dividerOf = (side: Side) => (side === 'new' ? 'border-l border-panel-border' : '');

function WrappedSide({ rows, fold, side }: SideProps) {
  const cells = side === 'unified' ? CELLS.unified : CELLS.split;
  const divider = dividerOf(side);
  return (
    <div data-diff-side={side === 'unified' ? undefined : side} class="contents">
      {rows.map((row) => (
        <div key={row.key} data-line={lineOf(row)} class={`flex ${divider}`}>
          <div class={`${cells.gutter} min-h-5 shrink-0`}>
            {lineNumbers(side, 'line' in row ? row.line : null)}
          </div>
          <div class="diff-code flex min-w-0 flex-1 px-[0.5em] whitespace-pre-wrap wrap-anywhere">
            <CodeCell row={row} side={side} fold={fold} />
          </div>
        </div>
      ))}
    </div>
  );
}

function PatchTable({
  rows,
  fold,
  side,
  scrollRef,
}: SideProps & { scrollRef?: Ref<HTMLDivElement> }) {
  const unified = side === 'unified';
  const cells = unified ? CELLS.unified : CELLS.split;
  const scroll = unified ? 'overflow-x-auto' : 'overflow-x-scroll overflow-y-hidden';
  const outer = unified ? '' : `w-1/2 ${dividerOf(side)}`;
  return (
    <div class={`flex items-start ${outer}`}>
      <table class={GUTTER_TABLE}>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} data-line={lineOf(row)}>
              <td class={`${cells.gutter} h-5`}>
                {'line' in row && row.line && lineNumbers(side, row.line)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div ref={scrollRef ?? null} class={`min-w-0 flex-1 ${scroll}`}>
        <table data-diff-side={unified ? undefined : side} class="min-w-full">
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} data-line={lineOf(row)}>
                <td class={cells.code}>
                  <CodeCell row={row} side={side} fold={fold} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const gapRows = (gap: Gap<DiffLine>, fold: Fold): Row[] =>
  isOpen(gap, fold)
    ? gap.lines.map((line) => ({ key: keyOf(line), line }))
    : [{ key: `g${gap.id}`, gap }];

function UnifiedPatch({ blocks, fold }: { blocks: PreparedBlock[]; fold: Fold }) {
  const rows = blocks.flatMap((block): Row[] => {
    if (block.kind === 'lines') {
      return unifiedLines(block.groups).map((line) => ({ key: keyOf(line), line }));
    }
    return gapRows(block, fold);
  });
  return (
    <div data-diff-layout="line-by-line">
      {wordWrap.value ? (
        <WrappedSide rows={rows} fold={fold} side="unified" />
      ) : (
        <PatchTable rows={rows} fold={fold} side="unified" />
      )}
    </div>
  );
}

function SplitPatch({ blocks, fold }: { blocks: PreparedBlock[]; fold: Fold }) {
  const left: Row[] = [];
  const right: Row[] = [];
  for (const block of blocks) {
    if (block.kind === 'gap') {
      const rows = gapRows(block, fold);
      left.push(...rows);
      right.push(...rows);
      continue;
    }
    for (const row of splitRows(block.groups)) {
      const anchor = (row.left ?? row.right) as DiffLine;
      left.push({ key: row.left ? keyOf(row.left) : `e${keyOf(anchor)}`, line: row.left });
      right.push({ key: row.right ? keyOf(row.right) : `e${keyOf(anchor)}`, line: row.right });
    }
  }
  if (wordWrap.value) {
    return (
      <div
        data-diff-layout="side-by-side"
        class="grid grid-flow-col grid-cols-2"
        style={{ gridTemplateRows: `repeat(${left.length}, auto)` }}
      >
        <WrappedSide rows={left} fold={fold} side="old" />
        <WrappedSide rows={right} fold={fold} side="new" />
      </div>
    );
  }
  return <ScrollingSplit left={left} right={right} fold={fold} />;
}

function ScrollingSplit({ left, right, fold }: { left: Row[]; right: Row[]; fold: Fold }) {
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const a = leftRef.current;
    const b = rightRef.current;
    if (!a || !b) return;
    const unbind = (
      [
        [a, b],
        [b, a],
      ] as const
    ).map(([from, to]) => {
      const sync = () => {
        to.scrollLeft = from.scrollLeft;
      };
      from.addEventListener('scroll', sync);
      return () => from.removeEventListener('scroll', sync);
    });
    return () => {
      for (const off of unbind) off();
    };
  }, []);
  return (
    <div data-diff-layout="side-by-side" class="flex">
      <PatchTable rows={left} fold={fold} side="old" scrollRef={leftRef} />
      <PatchTable rows={right} fold={fold} side="new" scrollRef={rightRef} />
    </div>
  );
}

export function formatSize(bytes: number, precise = false): string {
  const kb = bytes / 1024;
  const mb = kb / 1024;
  if (mb >= 1) return `${mb.toFixed(precise ? 2 : 1)} MB`;
  return precise ? `${kb.toFixed(2)} KB` : `${Math.max(1, Math.round(kb))} KB`;
}

export function tooLargeNotice(
  payload: Extract<DiffPayload, { kind: 'too-large' }>,
  view: 'diff' | 'file',
): string {
  const size = payload.size > 0 ? formatSize(payload.size) : null;
  const lines = payload.reason === 'lines';
  const head = lines
    ? `Too many lines to ${view === 'diff' ? 'diff' : 'show'}`
    : `${view === 'diff' ? 'Diff' : 'File'} too large to show`;
  const detail = !lines && view === 'diff' ? `file is ${size}` : size;
  return size ? `${head} (${detail}).` : `${head}.`;
}

function RenameNotice({ rename }: { rename: RenameInfo }) {
  return (
    <p class="border-b border-panel-border px-4 py-1 text-xs text-description-foreground">
      Renamed from <span class="font-mono break-all">{rename.oldPath}</span>
    </p>
  );
}

export function Panel({
  children,
  fill = false,
  scrollRef = null,
}: {
  children: ComponentChildren;
  fill?: boolean;
  scrollRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={scrollRef} class={`${fill ? 'flex flex-col ' : ''}min-h-0 flex-1 overflow-auto`}>
      {children}
    </div>
  );
}

const FILLS_PANEL: Record<DiffPayload['kind'], boolean> = {
  text: false,
  'untracked-text': false,
  binary: false,
  image: true,
  'too-large': false,
};

export const fillsPanel = (state: DiffRequestState): boolean =>
  state.status === 'ready' &&
  (FILLS_PANEL[state.payload.kind] || diffPreviewOf(state.payload)?.pressed === true);

function Payload({
  path,
  payload,
  sha,
  options,
  context,
  onExpand,
}: {
  path: string;
  payload: DiffPayload;
  sha?: string | undefined;
  options: PatchRequest;
  context: DiffContext;
  onExpand: () => void;
}) {
  const patch = (text: string, full: boolean) => (
    <Patch
      path={path}
      patch={text}
      full={full}
      ignoreWhitespace={options.ignoreWhitespace}
      context={context}
      onExpand={onExpand}
    />
  );
  const preview = diffPreviewOf(payload)?.shown;
  if (preview !== undefined) return <ImageDiff id={owner(path)} sides={preview} sha={sha} />;
  switch (payload.kind) {
    case 'text':
      return patch(payload.patch, payload.full);
    case 'untracked-text':
      return patch(payload.patch, true);
    case 'binary':
      return <Notice>Binary file — contents are not compared.</Notice>;
    case 'image':
      return <ImageDiff id={owner(path)} sides={payload} sha={sha} />;
    case 'too-large':
      return <Notice>{tooLargeNotice(payload, 'diff')}</Notice>;
  }
}

export function DiffView({ path }: { path: string }) {
  return (
    <DiffBody
      path={path}
      state={diffStates.value.get(path) ?? LOADING}
      tab={editorKey('diff', path)}
    />
  );
}

export function CommitDiffView({ sha, path }: { sha: string; path: string }) {
  const key = editorKey('commit', path, sha);
  const state = commitDiffStates.value.get(key) ?? LOADING;
  const detail = commitDetails.value.get(sha);
  const merge = detail?.status === 'ready' && detail.detail.parents.length > 1;
  return (
    <DiffBody path={path} state={state} sha={sha} tab={key}>
      {merge && <MergeNotice />}
    </DiffBody>
  );
}

export function MergeNotice() {
  return (
    <p class="border-b border-panel-border px-4 py-1 text-xs text-description-foreground">
      Merge commit · compared with first parent
    </p>
  );
}

export const LOADING: DiffRequestState = {
  status: 'loading',
  rename: null,
  options: PATCH_DEFAULTS,
};

function DiffBody({
  path,
  state,
  sha,
  tab,
  children,
}: {
  path: string;
  state: DiffRequestState;
  sha?: string;
  tab: EditorKey;
  children?: ComponentChildren;
}) {
  return (
    <Panel fill={fillsPanel(state)}>
      {children}
      <DiffContent
        path={path}
        state={state}
        sha={sha}
        context={contextOf(findEditor(tab))}
        onExpand={() => expandContext(tab)}
      />
    </Panel>
  );
}

export function DiffContent({
  path,
  state,
  sha,
  context,
  onExpand,
}: {
  path: string;
  state: DiffRequestState;
  sha?: string | undefined;
  context: DiffContext;
  onExpand: () => void;
}) {
  return (
    <>
      {state.rename && <RenameNotice rename={state.rename} />}
      {state.status === 'loading' && <Notice>Loading…</Notice>}
      {state.status === 'error' && (
        <Notice>
          Could not load the diff
          <ErrorDetail message={state.message} />
        </Notice>
      )}
      {state.status === 'ready' && (
        <Payload
          path={path}
          payload={state.payload}
          sha={sha}
          options={state.options}
          context={context}
          onExpand={onExpand}
        />
      )}
    </>
  );
}
