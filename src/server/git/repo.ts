import { access, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { GitError, runGit } from './run.ts';

const MIN_GIT = { major: 2, minor: 11 };

const EMPTY_TREE = {
  sha1: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  sha256: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321',
};

export type PreflightCode = 'git-missing' | 'git-too-old' | 'not-a-repo' | 'bare-repo';

export class PreflightError extends Error {
  readonly code: PreflightCode;
  constructor(code: PreflightCode, message: string) {
    super(message);
    this.name = 'PreflightError';
    this.code = code;
  }
}

export interface RepoInfo {
  root: string;
  gitDir: string;
  commonDir: string;
  gitVersion: GitVersion | null;
}

export function parseGitVersion(output: string): GitVersion | null {
  const m = /\bversion\s+(\d+)\.(\d+)/.exec(output);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]) };
}

export interface GitVersion {
  major: number;
  minor: number;
}

export function atLeast(v: GitVersion, min: GitVersion): boolean {
  return v.major > min.major || (v.major === min.major && v.minor >= min.minor);
}

export function isOid(value: string): boolean {
  return /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(value);
}

export async function locateRepo(cwd: string): Promise<RepoInfo> {
  const [version, located] = await Promise.all([
    runGit(['--version'], cwd),
    runGit(['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir'], cwd),
  ]).catch((cause: unknown) => {
    if (cause instanceof GitError && cause.kind === 'missing') {
      throw new PreflightError(
        'git-missing',
        'git was not found on your PATH. Install git and try again.',
      );
    }
    throw cause;
  });

  const parsed = version.code === 0 ? parseGitVersion(version.stdout) : null;
  if (parsed && !atLeast(parsed, MIN_GIT)) {
    throw new PreflightError(
      'git-too-old',
      `difftab needs git ${MIN_GIT.major}.${MIN_GIT.minor} or newer ` +
        `(for --porcelain=v2), but found ${parsed.major}.${parsed.minor}.`,
    );
  }

  if (located.code !== 0) {
    const bare = await runGit(['rev-parse', '--is-bare-repository'], cwd);
    if (bare.code === 0 && bare.stdout.trim() === 'true') {
      throw new PreflightError(
        'bare-repo',
        'this is a bare repository — it has no working tree to show changes for.',
      );
    }
    throw new PreflightError('not-a-repo', 'this directory is not inside a git repository.');
  }

  const lines = located.stdout.split('\n');
  const root = lines[0];
  const gitDir = lines[1];
  const commonDir = lines[2];
  if (!root || !gitDir || !commonDir) {
    throw new PreflightError('not-a-repo', 'this directory is not inside a git repository.');
  }

  return {
    root,
    gitDir: isAbsolute(gitDir) ? gitDir : resolve(root, gitDir),
    commonDir: resolve(cwd, commonDir),
    gitVersion: parsed,
  };
}

export async function checkWorkspace(repo: RepoInfo): Promise<void> {
  const root = await realpath(repo.root);
  if (root !== repo.root) throw new Error('Workspace moved');
  await access(join(root, '.git'));
  await access(join(repo.gitDir, 'HEAD'));
}

export function workspaceNames(repos: RepoInfo[]): string[] {
  const parts = repos.map((r) => r.root.split(sep));
  return parts.map((path, i) => {
    for (let depth = 1; depth <= path.length; depth++) {
      const name = path.slice(-depth).join('/');
      if (!parts.some((other, j) => i !== j && other.slice(-depth).join('/') === name))
        return name || '/';
    }
    return path.join('/');
  });
}

export function repoNameOf(repo: RepoInfo): string {
  return basename(repo.root);
}

export interface DiffBase {
  ref: string;
  oid: string;
}

export async function resolveDiffBase(root: string): Promise<DiffBase> {
  const oid = await headOid(root);
  if (oid !== null) return { ref: 'HEAD', oid };
  const empty = await emptyTree(root);
  return { ref: empty, oid: empty };
}

export async function headOid(root: string): Promise<string | null> {
  const head = await runGit(['rev-parse', '--verify', '--quiet', 'HEAD'], root);
  const oid = head.stdout.trim();
  return head.code === 0 && oid ? oid : null;
}

export function emptyTreeOf(oid: string): string {
  return oid.length === 64 ? EMPTY_TREE.sha256 : EMPTY_TREE.sha1;
}

async function emptyTree(root: string): Promise<string> {
  const format = await runGit(['rev-parse', '--show-object-format'], root);
  const name = format.code === 0 ? format.stdout.trim() : 'sha1';
  return name === 'sha256' ? EMPTY_TREE.sha256 : EMPTY_TREE.sha1;
}
