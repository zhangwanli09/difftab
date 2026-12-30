export type StatusCode = '.' | 'M' | 'T' | 'A' | 'D' | 'R' | 'C' | 'U' | '?';

export interface FileEntry {
  path: string;
  oldPath?: string;
  kind: 'tracked' | 'untracked';
  staged: StatusCode;
  unstaged: StatusCode;
  conflicted?: true;
}

export function hasStagedChange(entry: FileEntry): boolean {
  return entry.kind === 'tracked' && !entry.conflicted && entry.staged !== '.';
}

export function hasUnstagedChange(entry: FileEntry): boolean {
  return entry.kind === 'tracked' && !entry.conflicted && entry.unstaged !== '.';
}

export function isUntracked(entry: FileEntry): boolean {
  return entry.kind === 'untracked';
}

export function isConflicted(entry: FileEntry): boolean {
  return entry.conflicted === true;
}

export function isAbsentFromWorktree(entry: FileEntry): boolean {
  if (isConflicted(entry)) return entry.staged === 'D' && entry.unstaged === 'D';
  return entry.unstaged === 'D' || (entry.staged === 'D' && entry.unstaged === '.');
}

export function isAbsentFromHead(entry: FileEntry): boolean {
  if (isConflicted(entry))
    return entry.staged === 'D' || (entry.staged === 'U' && entry.unstaged === 'A');
  return isUntracked(entry) || entry.staged === 'A' || entry.unstaged === 'A';
}

export interface BranchState {
  head: string;
  detached: boolean;
  upstream: null | { name: string; ahead: number; behind: number };
  oid?: string;
  operation?: 'rebase' | 'am' | 'merge' | 'cherry-pick' | 'revert' | 'bisect';
}

export const HEARTBEAT_MS = 15_000;

export interface WatchState {
  mode: 'native' | 'polling';
  tier: 'A' | 'B' | 'C';
}

export interface Workspace {
  id: string;
  name: string;
}
export interface WorkspaceList {
  workspaces: Workspace[];
}

export interface RepoState {
  repoName: string;
  branch: BranchState;
  files: FileEntry[];
  watch: WatchState;
}

export interface ImageSide {
  path: string;
  size: number;
  version: string;
}

export interface ImagePreview {
  old: ImageSide | null;
  new: ImageSide | null;
}

export interface FilePreview {
  size: number;
  version: string;
}

export type DiffPayload =
  | {
      kind: 'text';
      patch: string;
      full: boolean;
      preview?: ImagePreview;
    }
  | { kind: 'untracked-text'; patch: string; preview?: ImagePreview }
  | { kind: 'binary' }
  | ({ kind: 'image' } & ImagePreview)
  | {
      kind: 'too-large';
      size: number;
      reason: 'size' | 'lines';
    };

export interface ErrorPayload {
  error: { code: string; message: string };
}

export interface TreeEntry {
  name: string;
  path: string;
  kind: 'directory' | 'file';
  ignored: boolean;
}

export interface TreePayload {
  path: string;
  entries: TreeEntry[];
}

export type FilePayload =
  | { kind: 'text'; content: string; preview?: FilePreview; markdown?: true }
  | { kind: 'symlink'; target: string }
  | { kind: 'binary' }
  | ({ kind: 'image' } & FilePreview)
  | { kind: 'too-large'; size: number; reason: 'size' | 'lines' };

export interface CommitSummary {
  sha: string;
  parents: string[];
  author: string;
  time: number;
  subject: string;
  body: string;
}

export interface CommitPage {
  head: string | null;
  commits: CommitSummary[];
  hasMore: boolean;
}

export type IncomingPage = Omit<CommitPage, 'head'>;

export interface CommitFileEntry {
  path: string;
  oldPath?: string;
  status: 'A' | 'M' | 'D' | 'R' | 'T';
}

export interface CommitDetail extends CommitSummary {
  files: CommitFileEntry[];
  shallow?: true;
}

export interface RefEntry {
  kind: 'local' | 'remote' | 'tag';
  name: string;
  sha: string;
  author: string;
  time: number;
  subject: string;
}

export interface RefList {
  refs: RefEntry[];
}

export interface FileList {
  paths: string[];
}

export interface SearchMatch {
  line: number;
  text: string;
  ranges: [start: number, end: number][];
}

export interface SearchFile {
  path: string;
  matches: SearchMatch[];
}

export const MAX_SEARCH_LINES = 2000;

export const DIFF_CONTEXT_LINES = 3;

export interface SearchPayload {
  files: SearchFile[];
  truncated: boolean;
}
