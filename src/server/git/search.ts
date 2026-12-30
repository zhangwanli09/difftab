import {
  MAX_SEARCH_LINES,
  type SearchFile,
  type SearchMatch,
  type SearchPayload,
} from '../shared/protocol.ts';
import { GitError, runGit } from './run.ts';

export const MAX_QUERY_LENGTH = 1000;

const MAX_SEARCH_BYTES = 8 * 1024 * 1024;

const MAX_PREVIEW = 300;
const PREVIEW_LEAD = 40;
const ELLIPSIS = '…';

export interface SearchOptions {
  query: string;
  matchCase: boolean;
  wholeWord: boolean;
}

export function grepArgs({ query, matchCase, wholeWord }: SearchOptions): string[] {
  return [
    'grep',
    '--no-color',
    '--no-textconv',
    '-I',
    '-z',
    '-n',
    '-F',
    '--untracked',
    ...(matchCase ? [] : ['-i']),
    ...(wholeWord ? ['-w'] : []),
    '-e',
    query,
    '--',
  ];
}

export async function searchRepo(
  root: string,
  options: SearchOptions,
  count = 1,
  index = 0,
): Promise<SearchPayload> {
  const share = (budget: number) => Math.floor(budget / count) + (index < budget % count ? 1 : 0);
  const args = grepArgs(options);
  const result = await runGit(args, root, {
    maxStdoutBytes: share(MAX_SEARCH_BYTES),
    truncate: true,
  });
  if (!result.truncated) {
    if (result.code === 1) return { files: [], truncated: false };
    if (result.code !== 0) throw new GitError('exit', args, result.stderr, result.code);
  }
  return parseGrep(result.stdout, options, result.truncated === true, share(MAX_SEARCH_LINES));
}

export function parseGrep(
  output: string,
  options: SearchOptions,
  truncated: boolean,
  limit = MAX_SEARCH_LINES,
): SearchPayload {
  const pattern = patternOf(options);
  const files: SearchFile[] = [];
  let current: SearchFile | undefined;
  let lines = 0;
  let cut = truncated;
  let at = 0;
  while (at < output.length) {
    const afterPath = output.indexOf('\0', at);
    const afterLine = afterPath === -1 ? -1 : output.indexOf('\0', afterPath + 1);
    const end = afterLine === -1 ? -1 : output.indexOf('\n', afterLine + 1);
    if (end === -1) break;
    if (lines === limit) {
      cut = true;
      break;
    }
    lines += 1;
    const path = output.slice(at, afterPath);
    if (current?.path !== path) {
      current = { path, matches: [] };
      files.push(current);
    }
    current.matches.push(
      previewOf(
        Number(output.slice(afterPath + 1, afterLine)),
        output.slice(afterLine + 1, end),
        pattern,
      ),
    );
    at = end + 1;
  }
  return { files, truncated: cut };
}

function patternOf({ query, matchCase, wholeWord }: SearchOptions): RegExp {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const body = wholeWord ? `(?<![A-Za-z0-9_])${literal}(?![A-Za-z0-9_])` : literal;
  return new RegExp(body, matchCase ? 'gu' : 'giu');
}

function previewOf(line: number, raw: string, pattern: RegExp): SearchMatch {
  const trimmed = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
  const text = trimmed.trimStart();
  const long = text.length > MAX_PREVIEW;
  let start = 0;
  let end = long ? clampToCodePoint(text, MAX_PREVIEW) : text.length;
  const ranges: [number, number][] = [];
  for (const match of text.matchAll(pattern)) {
    if (long && ranges.length === 0) {
      start = clampToCodePoint(text, Math.max(0, match.index - PREVIEW_LEAD));
      end = clampToCodePoint(text, Math.min(text.length, start + MAX_PREVIEW));
    }
    if (match.index + match[0].length > end) break;
    ranges.push([match.index, match.index + match[0].length]);
  }
  if (!long) return { line, text, ranges };

  const head = start > 0 ? ELLIPSIS : '';
  const shift = head.length - start;
  return {
    line,
    text: `${head}${text.slice(start, end)}${end < text.length ? ELLIPSIS : ''}`,
    ranges: ranges.map(([from, to]) => [from + shift, to + shift]),
  };
}

function clampToCodePoint(text: string, index: number): number {
  const code = text.charCodeAt(index);
  return index > 0 && code >= 0xdc00 && code <= 0xdfff ? index - 1 : index;
}
