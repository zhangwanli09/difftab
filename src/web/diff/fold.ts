import { DIFF_CONTEXT_LINES } from '../../server/shared/protocol';
import type { Hunk, PatchLine } from './parse';

export interface Gap<L> {
  kind: 'gap';
  id: number;
  count: number | null;
  lines: L[];
}

export type Block<L> = { kind: 'lines'; lines: L[] } | Gap<L>;

export function foldHunks(hunks: readonly Hunk[], full: boolean): Block<PatchLine>[] {
  const blocks: Block<PatchLine>[] = [];
  let oldLast = 0;
  for (const hunk of hunks) {
    const before = hunk.oldFirst - oldLast - 1;
    if (before > 0) blocks.push({ kind: 'gap', id: oldLast + 1, count: before, lines: [] });
    if (full) blocks.push(...openWindows(hunk.lines));
    else blocks.push({ kind: 'lines', lines: hunk.lines });
    oldLast = hunk.oldFirst + hunk.oldCount - 1;
  }
  const last = hunks.at(-1);
  if (!full && last !== undefined && trailingContext(last.lines) >= DIFF_CONTEXT_LINES) {
    blocks.push({ kind: 'gap', id: oldLast + 1, count: null, lines: [] });
  }
  return blocks;
}

function trailingContext(lines: readonly PatchLine[]): number {
  let count = 0;
  for (let i = lines.length - 1; i >= 0 && lines[i]?.kind === 'context'; i--) count += 1;
  return count;
}

function openWindows(lines: readonly PatchLine[]): Block<PatchLine>[] {
  const distance = lines.map(() => Number.POSITIVE_INFINITY);
  for (const order of [lines.keys(), [...lines.keys()].reverse()]) {
    let since = Number.POSITIVE_INFINITY;
    for (const i of order) {
      if (lines[i]?.kind === 'context') {
        since += 1;
        distance[i] = Math.min(distance[i] ?? since, since);
      } else {
        since = 0;
        distance[i] = 0;
      }
    }
  }

  const blocks: Block<PatchLine>[] = [];
  lines.forEach((line, i) => {
    const hidden = (distance[i] ?? 0) > DIFF_CONTEXT_LINES;
    const tail = blocks.at(-1);
    if (hidden) {
      if (tail?.kind === 'gap') {
        tail.lines.push(line);
        tail.count = tail.lines.length;
      } else {
        blocks.push({ kind: 'gap', id: line.oldNo ?? 0, count: 1, lines: [line] });
      }
    } else if (tail?.kind === 'lines') {
      tail.lines.push(line);
    } else {
      blocks.push({ kind: 'lines', lines: [line] });
    }
  });
  return blocks;
}
