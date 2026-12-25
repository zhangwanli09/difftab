import type { Hunk } from './parse';
import { groupLines } from './rows';

export type MarkKind = 'added' | 'modified' | 'deleted';

export interface LineMark {
  kind: MarkKind;
  line: number;
  count: number;
}

export function marksOf(files: readonly (readonly Hunk[])[]): LineMark[] {
  const hunks = files.at(-1) ?? [];
  return hunks.flatMap((hunk) => {
    const marks: LineMark[] = [];
    let next = hunk.lines.find((line) => line.newNo !== undefined)?.newNo ?? 1;
    for (const group of groupLines(hunk.lines)) {
      if (group.kind === 'context') {
        next = (group.line.newNo ?? next) + 1;
        continue;
      }
      const first = group.inserted[0]?.newNo;
      if (first === undefined) {
        marks.push({ kind: 'deleted', line: next, count: 0 });
        continue;
      }
      const kind = group.deleted.length > 0 ? 'modified' : 'added';
      marks.push({ kind, line: first, count: group.inserted.length });
      next = first + group.inserted.length;
    }
    return marks;
  });
}
