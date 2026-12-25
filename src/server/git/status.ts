import type { BranchState, FileEntry, StatusCode } from '../shared/protocol.ts';
import { readOperation } from './operation.ts';
import type { RepoInfo } from './repo.ts';
import { isOid } from './repo.ts';
import { runGitStrict } from './run.ts';

export const STATUS_ARGS = ['status', '--porcelain=v2', '--branch', '-uall', '-z'] as const;

export interface StatusResult {
  branch: BranchState;
  files: FileEntry[];
}

const STATUS_CODES = new Set(['.', 'M', 'T', 'A', 'D', 'R', 'C', 'U']);

function asStatusCode(ch: string | undefined): StatusCode {
  return ch && STATUS_CODES.has(ch) ? (ch as StatusCode) : '.';
}

function splitLeading(rec: string, n: number): [string[], string] | null {
  const fields: string[] = [];
  let start = 0;
  for (let k = 0; k < n; k += 1) {
    const sp = rec.indexOf(' ', start);
    if (sp === -1) return null;
    fields.push(rec.slice(start, sp));
    start = sp + 1;
  }
  const rest = rec.slice(start);
  return rest ? [fields, rest] : null;
}

export function parseStatus(raw: string): StatusResult {
  const segments = raw.split('\0');
  const files: FileEntry[] = [];
  let head = '';
  let detached = false;
  let ab: { ahead: number; behind: number } | null = null;
  let upstreamName = '';
  let oid: string | undefined;

  for (let i = 0; i < segments.length; i += 1) {
    const rec = segments[i];
    if (!rec) continue;

    switch (rec[0]) {
      case '#': {
        const sp = rec.indexOf(' ', 2);
        const key = sp === -1 ? rec.slice(2) : rec.slice(2, sp);
        const value = sp === -1 ? '' : rec.slice(sp + 1);
        if (key === 'branch.oid') {
          if (isOid(value)) oid = value;
        } else if (key === 'branch.head') {
          head = value;
          detached = value === '(detached)';
        } else if (key === 'branch.upstream') {
          upstreamName = value;
        } else if (key === 'branch.ab') {
          const m = /^\+(\d+)\s+-(\d+)$/.exec(value.trim());
          if (m?.[1] && m[2]) ab = { ahead: Number(m[1]), behind: Number(m[2]) };
        }
        break;
      }

      case '1': {
        const split = splitLeading(rec, 8);
        if (!split) break;
        const [fields, path] = split;
        files.push({
          path,
          kind: 'tracked',
          staged: asStatusCode(fields[1]?.[0]),
          unstaged: asStatusCode(fields[1]?.[1]),
        });
        break;
      }

      case '2': {
        const split = splitLeading(rec, 9);
        const oldPath = segments[i + 1] ?? '';
        i += 1;
        if (!split) break;
        const [fields, path] = split;
        files.push({
          path,
          oldPath,
          kind: 'tracked',
          staged: asStatusCode(fields[1]?.[0]),
          unstaged: asStatusCode(fields[1]?.[1]),
        });
        break;
      }

      case 'u': {
        const split = splitLeading(rec, 10);
        if (!split) break;
        const [fields, path] = split;
        files.push({
          path,
          kind: 'tracked',
          staged: asStatusCode(fields[1]?.[0]),
          unstaged: asStatusCode(fields[1]?.[1]),
          conflicted: true,
        });
        break;
      }

      case '?': {
        files.push({ path: rec.slice(2), kind: 'untracked', staged: '.', unstaged: '?' });
        break;
      }

      case '!':
        break;

      default:
        break;
    }
  }

  const upstream: BranchState['upstream'] = ab === null ? null : { name: upstreamName, ...ab };
  return { branch: { head, detached, upstream, ...(oid === undefined ? {} : { oid }) }, files };
}

export async function readStatusRaw(root: string): Promise<string> {
  return runGitStrict(STATUS_ARGS, root);
}

export async function readStatus(repo: RepoInfo): Promise<StatusResult> {
  const [raw, operation] = await Promise.all([
    readStatusRaw(repo.root),
    readOperation(repo.gitDir),
  ]);
  const status = parseStatus(raw);
  if (operation !== undefined) status.branch.operation = operation;
  return status;
}
