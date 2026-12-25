import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  CommitDetail,
  CommitFileEntry,
  CommitPage,
  CommitSummary,
  IncomingPage,
} from '../shared/protocol.ts';
import { atLeast, emptyTreeOf, headOid, isOid, type RepoInfo } from './repo.ts';
import { runGit, runGitStrict } from './run.ts';
import { WorktreeError } from './worktree.ts';

export const PAGE_SIZE = 50;

const LOG_FORMAT = '--format=%H%x00%P%x00%an%x00%at%x00%s%x00%b';
const FIELDS = 6;

function logArgs(rev: string, count: number, skip?: number): string[] {
  return [
    'log',
    '--no-show-signature',
    '--no-color',
    '-z',
    LOG_FORMAT,
    `--max-count=${count}`,
    ...(skip === undefined ? [] : [`--skip=${skip}`]),
    rev,
    '--',
  ];
}

export function assertOid(value: string): string {
  if (!isOid(value)) throw new WorktreeError('invalid-path', 'not a full commit hash');
  return value;
}

export function parseLog(output: string): CommitSummary[] {
  const segments = output.split('\0');
  const commits: CommitSummary[] = [];
  for (let i = 0; i + FIELDS <= segments.length; i += FIELDS) {
    const [sha = '', parents = '', author = '', time = '', subject = '', body = ''] =
      segments.slice(i, i + FIELDS);
    const id = sha.replace(/^\n/, '');
    if (!isOid(id)) continue;
    commits.push({
      sha: id,
      parents: parents === '' ? [] : parents.split(' '),
      author,
      time: Number(time),
      subject,
      body: body.trimEnd(),
    });
  }
  return commits;
}

function toPage(stdout: string): IncomingPage {
  const commits = parseLog(stdout);
  return { commits: commits.slice(0, PAGE_SIZE), hasMore: commits.length > PAGE_SIZE };
}

export async function listCommits(
  root: string,
  query: { head?: string | undefined; skip: number },
): Promise<CommitPage> {
  const rev = query.head === undefined ? 'HEAD' : assertOid(query.head);
  const result = await runGit(logArgs(rev, PAGE_SIZE + 1, query.skip), root);
  if (result.code !== 0) {
    if (query.head !== undefined) throw new WorktreeError('not-found', 'no such commit');
    if ((await headOid(root)) === null) return { head: null, commits: [], hasMore: false };
    throw new Error('HEAD points to a commit that cannot be read');
  }
  const page = toPage(result.stdout);
  return { head: query.head ?? page.commits[0]?.sha ?? null, ...page };
}

export async function listIncoming(
  root: string,
  query: { head: string; upstream: string },
): Promise<IncomingPage> {
  const range = `${assertOid(query.head)}..${assertOid(query.upstream)}`;
  const result = await runGit(logArgs(range, PAGE_SIZE + 1), root);
  if (result.code !== 0) throw new WorktreeError('not-found', 'no such commit');
  return toPage(result.stdout);
}

interface CommitRange {
  commit: CommitSummary;
  parent: string | null;
}

export async function resolveCommit(repo: RepoInfo, sha: string): Promise<CommitRange> {
  assertOid(sha);
  await refuseLazyFetch(repo);
  const result = await runGit(logArgs(sha, 1), repo.root);
  const [commit] = result.code === 0 ? parseLog(result.stdout) : [];
  if (commit?.sha !== sha) throw new WorktreeError('not-found', 'no such commit');
  const [first] = commit.parents;
  if (first !== undefined) return { commit, parent: first };
  return { commit, parent: (await isShallowBoundary(repo, sha)) ? null : emptyTreeOf(sha) };
}

export function requireParent(range: CommitRange): string {
  if (range.parent === null) {
    throw new WorktreeError(
      'unsupported',
      'shallow clone: this commit has no parent to compare with',
    );
  }
  return range.parent;
}

async function isShallowBoundary(repo: RepoInfo, sha: string): Promise<boolean> {
  try {
    const shallow = await readFile(join(repo.commonDir, 'shallow'), 'utf8');
    return shallow.split('\n').some((line) => line.trim() === sha);
  } catch {
    return false;
  }
}

const LAZY_FETCH_SWITCH = { major: 2, minor: 44 };

async function refuseLazyFetch(repo: RepoInfo): Promise<void> {
  if (repo.gitVersion === null || atLeast(repo.gitVersion, LAZY_FETCH_SWITCH)) return;
  let config = '';
  try {
    config = await readFile(join(repo.commonDir, 'config'), 'utf8');
  } catch {
    return;
  }
  if (isPartialCloneConfig(config)) {
    throw new WorktreeError(
      'unsupported',
      'commit history in a partial clone needs git 2.44 or newer',
    );
  }
}

export function isPartialCloneConfig(config: string): boolean {
  return /^\s*(?:partialclone\s*=|promisor\s*(?:$|=\s*"?(?:true|yes|on|1)\b))/im.test(config);
}

export function parseNameStatus(output: string): CommitFileEntry[] {
  const segments = output.split('\0');
  const files: CommitFileEntry[] = [];
  for (let i = 0; i < segments.length; ) {
    const status = segments[i] ?? '';
    const letter = status[0];
    if (letter === 'R' || letter === 'C') {
      const oldPath = segments[i + 1] ?? '';
      const path = segments[i + 2] ?? '';
      if (letter === 'R') files.push({ path, oldPath, status: 'R' });
      i += 3;
      continue;
    }
    if (letter === 'A' || letter === 'M' || letter === 'D' || letter === 'T') {
      files.push({ path: segments[i + 1] ?? '', status: letter });
      i += 2;
      continue;
    }
    i += status === '' ? 1 : 2;
  }
  return files;
}

export async function readCommit(repo: RepoInfo, sha: string): Promise<CommitDetail> {
  const { commit, parent } = await resolveCommit(repo, sha);
  if (parent === null) return { ...commit, files: [], shallow: true };
  const output = await runGitStrict(
    ['diff', parent, commit.sha, '--name-status', '-z', '-M', '--'],
    repo.root,
  );
  return { ...commit, files: parseNameStatus(output) };
}
