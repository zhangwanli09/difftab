import { diffWords, diffWordsWithSpace } from 'diff';
import type { LineKind } from './parse';

export type Group<L> =
  | { kind: 'context'; line: L }
  | { kind: 'change'; deleted: L[]; inserted: L[] };

export function groupLines<L extends { kind: LineKind }>(lines: readonly L[]): Group<L>[] {
  const groups: Group<L>[] = [];
  let deleted: L[] = [];
  let inserted: L[] = [];
  const flush = () => {
    if (deleted.length || inserted.length) groups.push({ kind: 'change', deleted, inserted });
    deleted = [];
    inserted = [];
  };
  for (const line of lines) {
    if (line.kind === 'context') {
      flush();
      groups.push({ kind: 'context', line });
    } else if (line.kind === 'delete') {
      if (inserted.length) flush();
      deleted.push(line);
    } else {
      inserted.push(line);
    }
  }
  flush();
  return groups;
}

export function unifiedLines<L>(groups: readonly Group<L>[]): L[] {
  return groups.flatMap((g) => (g.kind === 'context' ? [g.line] : [...g.deleted, ...g.inserted]));
}

export interface SplitRow<L> {
  left: L | null;
  right: L | null;
}

export function splitRows<L>(groups: readonly Group<L>[]): SplitRow<L>[] {
  return groups.flatMap((g) => {
    if (g.kind === 'context') return [{ left: g.line, right: g.line }];
    const rows: SplitRow<L>[] = [];
    for (let i = 0; i < Math.max(g.deleted.length, g.inserted.length); i++) {
      rows.push({ left: g.deleted[i] ?? null, right: g.inserted[i] ?? null });
    }
    return rows;
  });
}

export interface Range {
  start: number;
  end: number;
}

export const MAX_WORD_DIFF_LENGTH = 10000;

export function wordRanges(
  before: string,
  after: string,
  ignoreWhitespace = false,
): { deleted: Range[]; inserted: Range[] } {
  if (before.length > MAX_WORD_DIFF_LENGTH || after.length > MAX_WORD_DIFF_LENGTH) {
    return { deleted: [], inserted: [] };
  }
  if (ignoreWhitespace) {
    return { deleted: addedRanges(after, before), inserted: addedRanges(before, after) };
  }
  const deleted: Range[] = [];
  const inserted: Range[] = [];
  let atOld = 0;
  let atNew = 0;
  for (const part of diffWordsWithSpace(before, after)) {
    const length = part.value.length;
    if (part.removed) {
      deleted.push({ start: atOld, end: atOld + length });
      atOld += length;
    } else if (part.added) {
      inserted.push({ start: atNew, end: atNew + length });
      atNew += length;
    } else {
      atOld += length;
      atNew += length;
    }
  }
  return { deleted, inserted };
}

function addedRanges(from: string, to: string): Range[] {
  const ranges: Range[] = [];
  let at = 0;
  for (const part of diffWords(from, to)) {
    if (part.removed) continue;
    const length = part.value.length;
    if (part.added) ranges.push({ start: at, end: at + length });
    at += length;
  }
  return ranges;
}
