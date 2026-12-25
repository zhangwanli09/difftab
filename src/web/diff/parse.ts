import { parse } from 'diff2html/lib-esm/diff-parser.js';
import type { LineType } from 'diff2html/lib-esm/types.js';

export type LineKind = `${LineType}`;

export interface PatchLine {
  kind: LineKind;
  oldNo: number | undefined;
  newNo: number | undefined;
  text: string;
}

export interface Hunk {
  oldFirst: number;
  oldCount: number;
  lines: PatchLine[];
}

export function parsePatch(patch: string): Hunk[][] {
  return parse(patch).map((file) =>
    file.blocks.map((block) => {
      const lines = block.lines.map(
        (line): PatchLine => ({
          kind: line.type as LineKind,
          oldNo: line.oldNumber,
          newNo: line.newNumber,
          text: line.content.slice(1),
        }),
      );
      const oldCount = lines.filter((line) => line.kind !== 'insert').length;
      const oldFirst = oldCount === 0 ? block.oldStartLine + 1 : block.oldStartLine;
      return { oldFirst, oldCount, lines };
    }),
  );
}
