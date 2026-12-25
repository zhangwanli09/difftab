import { readdir } from 'node:fs/promises';
import type { FileList, TreeEntry, TreePayload } from '../shared/protocol.ts';
import { GitError, runGit, runGitStrict } from './run.ts';
import { resolveInRepo, WorktreeError } from './worktree.ts';

const OTHERS_ARGS = ['-z', '--exclude-standard', '--directory', '--no-empty-directory'] as const;

const CACHED_ARGS = ['ls-files', '-z', '--stage', '--cached'] as const;

const GITLINK_MODE = '160000';

function parseStaged(output: string): { path: string; gitlink: boolean }[] {
  const entries: { path: string; gitlink: boolean }[] = [];
  for (const segment of output.split('\0')) {
    const tab = segment.indexOf('\t');
    if (tab !== -1) {
      entries.push({ path: segment.slice(tab + 1), gitlink: segment.startsWith(GITLINK_MODE) });
    }
  }
  return entries;
}

async function ignoredPaths(root: string, paths: readonly string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const args = ['check-ignore', '--no-index', '-z', '--stdin'] as const;
  const input = paths.map((path) => `./${path}\0`).join('');
  const { stdout, stderr, code } = await runGit(args, root, { input });
  if (code !== 0 && code !== 1) throw new GitError('exit', args, stderr, code);
  return new Set(
    stdout
      .split('\0')
      .filter(Boolean)
      .map((path) => path.slice(2)),
  );
}

async function readMissingPaths(
  abs: string,
  prefix: string,
  byName: ReadonlyMap<string, TreeEntry>,
  includeFiles: boolean,
): Promise<string[]> {
  const children = await readdir(abs, { withFileTypes: true }).catch(
    (cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOTDIR') throw new WorktreeError('invalid-path', 'not a directory');
      if (cause.code === 'ENOENT') throw new WorktreeError('not-found', 'no longer exists');
      throw cause;
    },
  );
  const missing: string[] = [];
  for (const child of children) {
    if (child.name === '.git' || byName.has(child.name)) continue;
    const isDirectory = child.isDirectory();
    if (!includeFiles && !isDirectory) continue;
    missing.push(`${prefix}${child.name}${isDirectory ? '/' : ''}`);
  }
  return missing;
}

export async function readTree(root: string, dir: string): Promise<TreePayload> {
  const { abs, path, alias } = await resolveInRepo(root, dir, { follow: true, allowRoot: true });
  if (path.split('/').includes('.git')) return { path, entries: [] };

  const scope = path === '' ? [] : ['--', path];
  const firstSlash = path.indexOf('/');
  const runOthers = (args: readonly string[]) =>
    runGitStrict([...args, ...scope], root).catch((cause: unknown) => {
      if (!(cause instanceof GitError) || cause.kind !== 'exit' || firstSlash === -1) throw cause;
      return runGitStrict([...args, '--', path.slice(0, firstSlash)], root).catch(() => {
        throw cause;
      });
    });
  const [cached, others, ignoredOut] = await Promise.all([
    runGitStrict([...CACHED_ARGS, ...scope], root),
    runOthers(['ls-files', ...OTHERS_ARGS, '--others']),
    runOthers(['ls-files', ...OTHERS_ARGS, '--others', '--ignored']),
  ]);

  const prefix = path === '' ? '' : `${path}/`;
  let collapsed = false;
  const byName = new Map<string, TreeEntry>();

  const add = (path: string, isIgnored: boolean, gitlink = false) => {
    if (!path.startsWith(prefix)) return;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf('/');
    const name = slash === -1 ? rest : rest.slice(0, slash);
    if (name === '' || byName.has(name)) return;
    byName.set(name, {
      name,
      path: `${prefix}${name}`,
      kind: slash === -1 && !gitlink ? 'file' : 'directory',
      ignored: isIgnored,
    });
  };

  let selfKind: 'file' | 'gitlink' | null = null;

  for (const { path: entryPath, gitlink } of parseStaged(cached)) {
    if (entryPath === path) {
      selfKind = gitlink ? 'gitlink' : 'file';
      continue;
    }
    add(entryPath, false, gitlink);
  }

  const collectOthers = (output: string, isIgnored: boolean) => {
    for (const line of output.split('\0')) {
      if (line === '') continue;
      if (line.endsWith('/') && prefix.startsWith(line)) {
        collapsed = true;
        continue;
      }
      if (line === path) {
        selfKind ??= 'file';
        continue;
      }
      add(line, isIgnored);
    }
  };
  collectOthers(others, false);
  collectOthers(ignoredOut, true);

  if (selfKind === 'file') throw new WorktreeError('invalid-path', 'not a directory');

  if (!alias) {
    const isSubmodule = selfKind === 'gitlink';
    const missing = await readMissingPaths(abs, prefix, byName, collapsed || isSubmodule);
    const ignored = isSubmodule ? new Set<string>() : await ignoredPaths(root, missing);
    for (const entryPath of missing) add(entryPath, ignored.has(entryPath));
  }

  const entries = [...byName.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return { path, entries };
}

export async function listFiles(root: string): Promise<FileList> {
  const [cached, others] = await Promise.all([
    runGitStrict(CACHED_ARGS, root),
    runGitStrict(['ls-files', '-z', '--others', '--exclude-standard'], root),
  ]);
  const paths = new Set<string>();
  for (const { path, gitlink } of parseStaged(cached)) {
    if (!gitlink) paths.add(path);
  }
  for (const path of others.split('\0')) {
    if (path !== '' && !path.endsWith('/')) paths.add(path);
  }
  return { paths: [...paths].sort() };
}
