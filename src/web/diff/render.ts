import {
  closeTags,
  mergeStreams,
  nodeStream,
} from 'diff2html/lib-esm/ui/js/highlight.js-helpers.js';

import type { HighlightResult } from 'highlight.js';
import { foldHunks, type Gap } from './fold';
import { createLineLanguage, getHljs } from './hljs';
import { type LineKind, type PatchLine, parsePatch } from './parse';
import { type Group, groupLines, type Range, wordRanges } from './rows';

export interface DiffLine {
  readonly kind: LineKind;
  readonly oldNo: number | undefined;
  readonly newNo: number | undefined;
  readonly html: string;
  readonly language: string | undefined;
}

export type PreparedBlock = { kind: 'lines'; groups: Group<DiffLine>[] } | Gap<DiffLine>;

export interface PrepareOptions {
  ignoreWhitespace: boolean;
  full: boolean;
}

export function prepareDiff(
  path: string,
  patch: string,
  { ignoreWhitespace, full }: PrepareOptions,
): PreparedBlock[] {
  return parsePatch(patch).flatMap((section) => {
    const oldLanguageAt = createLineLanguage(path);
    const newLanguageAt = createLineLanguage(path);
    const context = (line: PatchLine): DiffLine => {
      oldLanguageAt(line.text);
      return toLine(line, newLanguageAt(line.text));
    };
    return foldHunks(section, full).map((block): PreparedBlock => {
      if (block.kind === 'gap') return { ...block, lines: block.lines.map(context) };
      return {
        kind: 'lines',
        groups: groupLines(block.lines).map((group): Group<DiffLine> => {
          if (group.kind === 'context') return { kind: 'context', line: context(group.line) };
          const ranges = group.deleted.map((line, i) => {
            const partner = group.inserted[i];
            return partner ? wordRanges(line.text, partner.text, ignoreWhitespace) : null;
          });
          return {
            kind: 'change',
            deleted: group.deleted.map((line, i) =>
              toLine(line, oldLanguageAt(line.text), ranges[i]?.deleted, 'del'),
            ),
            inserted: group.inserted.map((line, i) =>
              toLine(line, newLanguageAt(line.text), ranges[i]?.inserted, 'ins'),
            ),
          };
        }),
      };
    });
  });
}

function toLine(
  line: PatchLine,
  language: string,
  marks: readonly Range[] = NO_MARKS,
  tag: 'del' | 'ins' = 'del',
): DiffLine {
  return new LazyLine(line, language, marks, tag);
}

const NO_MARKS: readonly Range[] = [];

class LazyLine implements DiffLine {
  readonly kind: LineKind;
  readonly oldNo: number | undefined;
  readonly newNo: number | undefined;
  #text: string;
  #language: string;
  #marks: readonly Range[];
  #tag: 'del' | 'ins';
  #result: { html: string; language: string | undefined } | undefined;

  constructor(line: PatchLine, language: string, marks: readonly Range[], tag: 'del' | 'ins') {
    this.kind = line.kind;
    this.oldNo = line.oldNo;
    this.newNo = line.newNo;
    this.#text = line.text;
    this.#language = language;
    this.#marks = marks;
    this.#tag = tag;
  }

  #highlighted() {
    if (this.#result === undefined) {
      this.#result = highlightLine(this.#text, this.#language, this.#marks, this.#tag);
      this.#text = '';
      this.#marks = NO_MARKS;
    }
    return this.#result;
  }

  get html(): string {
    return this.#highlighted().html;
  }

  get language(): string | undefined {
    return this.#highlighted().language;
  }
}

type NodeEvent = Parameters<typeof mergeStreams>[0][number];

function highlightLine(
  text: string,
  language: string,
  marks: readonly Range[],
  tag: 'del' | 'ins',
): { html: string; language: string | undefined } {
  const result = closeTags(getHljs().highlight(text, { language, ignoreIllegals: true }));
  if (marks.length) {
    const node = document.createElement(tag);
    const stream = marks.flatMap(({ start, end }): NodeEvent[] => [
      { event: 'start', offset: start, node },
      { event: 'stop', offset: end, node },
    ]);
    const rendered = document.createElement('div');
    rendered.innerHTML = result.value;
    result.value = mergeStreams(stream, nodeStream(rendered), text);
  }
  return { html: result.value, language: result.language };
}

export function lineCountOf(text: string): number {
  let count = text.endsWith('\n') ? 0 : 1;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) count++;
  return count;
}

export function splitHighlighted(html: string, count: number): string[] {
  return closeTags({ value: html } as HighlightResult)
    .value.split('\n')
    .slice(0, count);
}
