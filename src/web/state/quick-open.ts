import { signal } from '@preact/signals';
import type { FileList } from '../../server/shared/protocol';
import { getJson, latestWins, toMessage } from './http';
import { local, scoped, workspaces, workspaceUrl } from './workspaces';

export const quickOpenVisible = signal(false);

export const fileList = signal<readonly string[] | null>(null);
export const fileListError = signal<string | null>(null);

export const missingLists = signal<string[]>([]);
const tickets = latestWins();

export async function loadFileList(): Promise<void> {
  const ticket = tickets.claim();
  fileListError.value = null;
  try {
    const failed: string[] = [];
    const paths = workspaces.value.length
      ? (
          await Promise.all(
            workspaces.value.map(async ({ id }) => {
              try {
                const list = await getJson<FileList>(workspaceUrl('/api/files', id));
                return list.paths.map((path) => scoped(id, path));
              } catch {
                failed.push(id);
                return [];
              }
            }),
          )
        ).flat()
      : (await getJson<FileList>('/api/files')).paths;
    if (!tickets.isCurrent(ticket)) return;
    missingLists.value = failed;
    fileList.value = paths;
  } catch (cause) {
    if (!tickets.isCurrent(ticket)) return;
    fileList.value = null;
    fileListError.value = toMessage(cause);
  } finally {
    tickets.release(ticket);
  }
}

export interface PathMatch {
  path: string;
  score: number;
  positions: readonly number[];
}

const SEPARATORS = new Set(['/', '.', '-', '_', ' ']);

function subsequence(hay: string, needle: string, from: number): number[] | null {
  const positions: number[] = [];
  let at = from;
  for (const char of needle) {
    const found = hay.indexOf(char, at);
    if (found === -1) return null;
    positions.push(found);
    at = found + 1;
  }
  return positions;
}

function bestRun(hay: string, needle: string, from: number): number[] | null {
  const run = hay.indexOf(needle, from);
  if (run !== -1) return Array.from(needle, (_, i) => run + i);
  return subsequence(hay, needle, from);
}

const normalize = (query: string) => query.replace(/\s+/g, '').toLowerCase();

function foldCase(path: string): string {
  const lower = path.toLowerCase();
  if (lower.length === path.length) return lower;
  return path.replace(/[\s\S]/g, (char) => {
    const folded = char.toLowerCase();
    return folded.length === 1 ? folded : char;
  });
}

export function matchPath(query: string, path: string): PathMatch | null {
  return score(normalize(query), path, foldCase(path));
}

function score(needle: string, path: string, hay: string): PathMatch | null {
  if (needle === '') return { path, score: 0, positions: [] };
  const base = path.lastIndexOf('/') + 1;

  const inBase = bestRun(hay, needle, base);
  const positions = inBase ?? bestRun(hay, needle, 0);
  if (positions === null) return null;

  let points = inBase === null ? 0 : 1000;
  for (let i = 0; i < positions.length; i += 1) {
    const at = positions[i] as number;
    const previous = hay[at - 1];
    if (at === 0 || (previous !== undefined && SEPARATORS.has(previous))) points += 30;
    if (i > 0 && positions[i - 1] === at - 1) points += 20;
  }
  if (inBase !== null && inBase[0] === base) points += 200;
  return { path, score: points, positions };
}

let folded: { source: readonly string[]; hays: string[] } | null = null;

export function matchFiles(paths: readonly string[], query: string): PathMatch[] {
  if (folded?.source !== paths)
    folded = { source: paths, hays: paths.map((path) => foldCase(local(path))) };
  const { hays } = folded;
  const needle = normalize(query);
  const matches: PathMatch[] = [];
  paths.forEach((path, i) => {
    const match = score(needle, local(path), hays[i] as string);
    if (match !== null) matches.push({ ...match, path });
  });
  return matches.sort(
    (a, b) =>
      b.score - a.score ||
      local(a.path).length - local(b.path).length ||
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
}
