import { Component } from 'preact';
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { FilePayload, FilePreview } from '../../server/shared/protocol';
import { getHljs, languageOf } from '../diff/hljs';
import type { LineMark, MarkKind } from '../diff/marks';
import { lineCountOf, splitHighlighted } from '../diff/render';
import { revealRequest } from '../state/editors';
import { fileMarkStates, fileStates, shownMarkdown, shownPreview, wordWrap } from '../state/store';
import { ErrorDetail, Notice, Panel, tooLargeNotice } from './DiffView';
import { ImageFile } from './ImageView';
import { MarkdownView } from './MarkdownView';

const LINE_HEIGHT = 20;
const PAD_TOP = 8;

const lineTop = (line: number): number => PAD_TOP + (line - 1) * LINE_HEIGHT;

const MARK_CLASS: Record<MarkKind, string> = {
  added: 'w-[3px] bg-editor-gutter-added-background',
  modified: 'w-[3px] bg-editor-gutter-modified-background',
  deleted:
    'size-0 border-y-4 border-l-4 border-y-transparent border-l-editor-gutter-deleted-background',
};

const DELETED_HALF = 4;

function Marks({ marks }: { marks: readonly LineMark[] }) {
  return marks.map(({ kind, line, count }) => {
    const top = lineTop(line);
    return (
      <span
        key={`${kind}:${line}`}
        data-mark={kind}
        class={`absolute right-1 ${MARK_CLASS[kind]}`}
        style={
          count === 0
            ? { top: `${top - DELETED_HALF}px` }
            : { top: `${top}px`, height: `${count * LINE_HEIGHT}px` }
        }
      />
    );
  });
}

function Content({
  path,
  content,
  reveal,
  marks,
}: {
  path: string;
  content: string;
  reveal: { readonly line: number } | null;
  marks: readonly LineMark[];
}) {
  const { html, gutter } = useMemo(
    () => ({
      html: highlightFile(path, content),
      gutter: Array.from({ length: lineCountOf(content) }, (_, index) => index + 1).join('\n'),
    }),
    [path, content],
  );

  const band = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (reveal !== null) band.current?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }, [reveal]);

  return (
    <div class="relative isolate flex font-mono text-xs leading-5">
      {reveal !== null && (
        <div
          ref={band}
          aria-hidden="true"
          data-reveal-line={reveal.line}
          class="pointer-events-none absolute inset-x-0 -z-10 bg-editor-range-highlight-background"
          style={{
            top: `${lineTop(reveal.line)}px`,
            height: `${LINE_HEIGHT}px`,
          }}
        />
      )}
      <pre class="sticky left-0 shrink-0 bg-editor-background px-3 py-2 text-right text-description-foreground select-none">
        {gutter}
        <Marks marks={marks} />
      </pre>
      <pre class="min-w-0 py-2 pr-4" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

interface RowMark {
  kind: MarkKind;
  edge?: 'top' | 'bottom';
}

const NO_MARKS: readonly LineMark[] = [];

function rowMarksOf(marks: readonly LineMark[], lineCount: number): Map<number, RowMark[]> {
  const rows = new Map<number, RowMark[]>();
  const push = (line: number, mark: RowMark) => {
    const row = rows.get(line);
    if (row === undefined) rows.set(line, [mark]);
    else row.push(mark);
  };
  for (const { kind, line, count } of marks) {
    if (kind !== 'deleted') {
      for (let n = line; n < line + count && n <= lineCount; n++) push(n, { kind });
    } else if (line <= lineCount) push(line, { kind, edge: 'top' });
    else if (lineCount > 0) push(lineCount, { kind, edge: 'bottom' });
  }
  return rows;
}

let lastHighlight: { path: string; content: string; html: string } | null = null;

function highlightFile(path: string, content: string): string {
  if (lastHighlight?.path !== path || lastHighlight.content !== content) {
    lastHighlight = {
      path,
      content,
      html: getHljs().highlight(content, { language: languageOf(path) }).value,
    };
  }
  return lastHighlight.html;
}

interface RowProps {
  line: number;
  html: string;
  marks: readonly RowMark[] | undefined;
  revealed: boolean;
  gutterWidth: string;
}

class Row extends Component<RowProps> {
  override shouldComponentUpdate(next: RowProps): boolean {
    const { props } = this;
    return (
      next.html !== props.html ||
      next.marks !== props.marks ||
      next.revealed !== props.revealed ||
      next.gutterWidth !== props.gutterWidth
    );
  }

  override render() {
    const { line, html, marks, revealed, gutterWidth } = this.props;
    return (
      <div class="flex [contain-intrinsic-size:auto_20px] [content-visibility:auto]">
        <span
          class="relative shrink-0 px-3 text-right text-description-foreground select-none"
          style={{ width: gutterWidth }}
        >
          {line}
          {marks?.map(({ kind, edge }) => (
            <span
              key={`${kind}:${edge}`}
              data-mark={kind}
              class={`absolute right-1 ${edge === undefined ? 'inset-y-0' : ''} ${MARK_CLASS[kind]}`}
              style={edge === undefined ? undefined : { [edge]: `${-DELETED_HALF}px` }}
            />
          ))}
        </span>
        <span
          data-reveal-line={revealed ? line : undefined}
          class={
            'min-w-0 flex-1 pr-4 whitespace-pre-wrap wrap-anywhere' +
            (revealed ? ' bg-editor-range-highlight-background' : '')
          }
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    );
  }
}

function WrappedContent({
  path,
  content,
  reveal,
  marks,
}: {
  path: string;
  content: string;
  reveal: { readonly line: number } | null;
  marks: readonly LineMark[];
}) {
  const lines = useMemo(
    () => splitHighlighted(highlightFile(path, content), lineCountOf(content)),
    [path, content],
  );
  const rowMarks = useMemo(() => rowMarksOf(marks, lines.length), [marks, lines]);
  const revealLine = reveal?.line ?? null;

  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (reveal === null) return;
    root.current
      ?.querySelector('[data-reveal-line]')
      ?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }, [reveal]);

  const gutterWidth = `calc(${String(lines.length).length}ch + 1.5rem)`;
  return (
    <div ref={root} class="py-2 font-mono text-xs leading-5">
      {lines.map((html, index) => (
        <Row
          key={index + 1}
          line={index + 1}
          html={html}
          marks={rowMarks.get(index + 1)}
          revealed={index + 1 === revealLine}
          gutterWidth={gutterWidth}
        />
      ))}
    </div>
  );
}

const NEEDS_WIDE_BOX: Record<FilePayload['kind'], boolean> = {
  text: true,
  symlink: false,
  binary: false,
  image: false,
  'too-large': false,
};

const FILLS_PANEL: Record<FilePayload['kind'], boolean> = {
  text: false,
  symlink: false,
  binary: false,
  image: true,
  'too-large': false,
};

function Payload({
  path,
  payload,
  preview,
  rendered,
  wrap,
}: {
  path: string;
  payload: FilePayload;
  preview: FilePreview | undefined;
  rendered: boolean;
  wrap: boolean;
}) {
  if (preview !== undefined) return <ImageFile path={path} payload={preview} />;
  switch (payload.kind) {
    case 'text': {
      if (rendered) return <MarkdownView path={path} content={payload.content} />;
      const request = revealRequest.value;
      const reveal = request?.path === path ? request : null;
      const marks = fileMarkStates.value.get(path) ?? NO_MARKS;
      const View = wrap ? WrappedContent : Content;
      return <View path={path} content={payload.content} reveal={reveal} marks={marks} />;
    }
    case 'symlink':
      return (
        <Notice>
          Symbolic link to <span class="font-mono break-all">{payload.target}</span>
        </Notice>
      );
    case 'binary':
      return <Notice>Binary file — contents are not shown.</Notice>;
    case 'image':
      return <ImageFile path={path} payload={payload} />;
    case 'too-large':
      return <Notice>{tooLargeNotice(payload, 'file')}</Notice>;
  }
}

export function FileView({ path }: { path: string }) {
  const state = fileStates.value.get(path) ?? { status: 'loading' };

  const payload = state.status === 'ready' ? state.payload : null;
  const preview = payload === null ? undefined : shownPreview(payload, path);
  const previewing = preview !== undefined;
  const rendered = payload !== null && shownMarkdown(payload, path);
  const wrap = wordWrap.value;
  const wide =
    payload !== null && NEEDS_WIDE_BOX[payload.kind] && !previewing && !rendered && !wrap;
  const fill = payload !== null && (FILLS_PANEL[payload.kind] || previewing);

  const body = (
    <>
      {state.status === 'loading' && <Notice>Loading…</Notice>}
      {state.status === 'error' && (
        <Notice>
          Could not load this file
          <ErrorDetail message={state.message} />
        </Notice>
      )}
      {state.status === 'ready' && (
        <Payload
          path={path}
          payload={state.payload}
          preview={preview}
          rendered={rendered}
          wrap={wrap}
        />
      )}
    </>
  );

  return <Panel fill={fill}>{wide ? <div class="w-max">{body}</div> : body}</Panel>;
}
