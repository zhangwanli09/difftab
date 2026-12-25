import type { Stats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { DIFF_CONTEXT_LINES, type DiffPayload, type ImagePreview } from '../shared/protocol.ts';
import { requireParent, resolveCommit } from './history.ts';
import { baseBlobSize } from './image.ts';
import { type DiffBase, type RepoInfo, resolveDiffBase } from './repo.ts';
import { GitError, runGit, runGitStrict } from './run.ts';
import {
  countLines,
  imageMimeOf,
  inspectFile,
  isSvg,
  literalRepoPath,
  MAX_BYTES,
  MAX_LINES,
  resolveInRepo,
  WorktreeError,
  worktreeVersion,
} from './worktree.ts';

function lists(output: string, path: string): boolean {
  return output.split('\0').some((entry) => entry === path);
}

async function inIndex(root: string, path: string): Promise<boolean> {
  return lists(await runGitStrict(['ls-files', '-z', '--', path], root), path);
}

export interface Numstat {
  binary: boolean;
  lines: number;
  path: string;
  oldPath: string | null;
}

export function parseNumstat(output: string): Numstat[] {
  const segments = output.split('\0');
  const records: Numstat[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(segments[i] ?? '');
    if (!match) continue;
    const binary = match[1] === '-' || match[2] === '-';
    let path = match[3] as string;
    let oldPath: string | null = null;
    if (path === '') {
      oldPath = segments[i + 1] ?? '';
      path = segments[i + 2] ?? '';
      i += 2;
    }
    records.push({
      binary,
      lines: binary ? 0 : Number(match[1]) + Number(match[2]),
      path,
      oldPath,
    });
  }
  return records;
}

async function readNumstat(
  root: string,
  range: readonly string[],
  path: string,
  oldPath: string | undefined,
): Promise<{ binary: boolean; lines: number } | null> {
  const args = oldPath
    ? ['diff', ...range, '--numstat', '-z', '-M', '--', path, oldPath]
    : ['diff', ...range, '--numstat', '-z', '--', path];
  const records = parseNumstat(await runGitStrict(args, root));

  const mine = records.filter(
    (record) => record.path === path || (oldPath !== undefined && record.path === oldPath),
  );
  if (mine.length === 0) return null;
  return {
    binary: mine.some((record) => record.binary),
    lines: mine.reduce((total, record) => total + record.lines, 0),
  };
}

async function worktreeStat(abs: string): Promise<Stats | null> {
  try {
    return await lstat(abs);
  } catch {
    return null;
  }
}

async function worktreeSize(abs: string): Promise<number | null> {
  return (await worktreeStat(abs))?.size ?? null;
}

async function worktreeImageSides(
  root: string,
  base: DiffBase,
  path: string,
  abs: string,
  oldPath: string | undefined,
): Promise<ImagePreview> {
  const basePath = oldPath ?? path;
  const [oldSize, info] = await Promise.all([
    baseBlobSize(root, base.ref, basePath),
    worktreeStat(abs),
  ]);
  return {
    old: oldSize === null ? null : { path: basePath, size: oldSize, version: base.oid },
    new: info === null ? null : { path, size: info.size, version: worktreeVersion(info) },
  };
}

function largestSide({ old, new: fresh }: ImagePreview): number {
  return Math.max(old?.size ?? 0, fresh?.size ?? 0);
}

function imagePayload(sides: ImagePreview): DiffPayload {
  const largest = largestSide(sides);
  if (largest > MAX_BYTES) return { kind: 'too-large', size: largest, reason: 'size' };
  return { kind: 'image', ...sides };
}

function previewOf(sides: ImagePreview): ImagePreview | undefined {
  return largestSide(sides) > MAX_BYTES ? undefined : sides;
}

async function trackedDiff(
  root: string,
  base: DiffBase,
  path: string,
  abs: string,
  oldPath: string | undefined,
  stat: { binary: boolean; lines: number } | null,
  options: PatchOptions,
): Promise<DiffPayload> {
  return gatedPatch(root, {
    range: [base.ref],
    path,
    oldPath,
    stat,
    options,
    sides: () => worktreeImageSides(root, base, path, abs, oldPath),
    size: async () => (await worktreeSize(abs)) ?? 0,
  });
}

interface PatchSource {
  range: readonly string[];
  path: string;
  oldPath: string | undefined;
  stat: { binary: boolean; lines: number } | null;
  options: PatchOptions;
  sides: () => Promise<ImagePreview>;
  size: () => Promise<number>;
}

export interface PatchOptions {
  ignoreWhitespace?: boolean;
  fullContext?: boolean;
}

function patchArgs(source: PatchSource, context: number): string[] {
  const { range, path, oldPath, options } = source;
  return [
    'diff',
    ...range,
    `--unified=${context}`,
    '--inter-hunk-context=0',
    ...(options.ignoreWhitespace ? ['-w'] : []),
    ...(oldPath ? ['-M', '--', path, oldPath] : ['--', path]),
  ];
}

async function fetchPatch(root: string, args: string[]): Promise<string | null> {
  let result: Awaited<ReturnType<typeof runGit>>;
  try {
    result = await runGit(args, root, { maxStdoutBytes: MAX_BYTES });
  } catch (cause) {
    if (cause instanceof GitError && cause.kind === 'overflow') return null;
    throw cause;
  }
  if (result.code !== 0) {
    throw new WorktreeError('not-found', 'no diff available for this path');
  }
  return result.stdout;
}

function touchesSymlink(patch: string): boolean {
  const end = patch.indexOf('\n@@');
  const header = end === -1 ? patch : patch.slice(0, end);
  return /^(?:(?:old|new|new file|deleted file) mode 120000|index \S+ 120000)$/m.test(header);
}

async function withPreview(
  source: PatchSource,
  payload: Extract<DiffPayload, { kind: 'text' }>,
): Promise<DiffPayload> {
  if (!isSvg(source.path) || touchesSymlink(payload.patch)) return payload;
  const preview = previewOf(await source.sides());
  return preview === undefined ? payload : { ...payload, preview };
}

async function gatedPatch(root: string, source: PatchSource): Promise<DiffPayload> {
  const { path, stat } = source;
  if (stat?.binary) {
    return imageMimeOf(path) === null ? { kind: 'binary' } : imagePayload(await source.sides());
  }
  if (stat && stat.lines > MAX_LINES) {
    return { kind: 'too-large', size: await source.size(), reason: 'lines' };
  }

  if (source.options.fullContext) {
    const full = await fetchPatch(root, patchArgs(source, MAX_LINES));
    if (full !== null && countLines(full) <= MAX_LINES) {
      return withPreview(source, { kind: 'text', patch: full, full: true });
    }
  }
  const patch = await fetchPatch(root, patchArgs(source, DIFF_CONTEXT_LINES));
  if (patch === null) return { kind: 'too-large', size: await source.size(), reason: 'size' };
  return withPreview(source, { kind: 'text', patch, full: false });
}

function newFileHeader(path: string, mode: string): string[] {
  return [
    `diff --git a/${path} b/${path}`,
    `new file mode ${mode}`,
    '--- /dev/null',
    `+++ b/${path}`,
  ];
}

export async function untrackedDiff(root: string, path: string): Promise<DiffPayload> {
  const file = await inspectFile(root, path);

  switch (file.kind) {
    case 'symlink':
      return {
        kind: 'untracked-text',
        patch: `${[
          ...newFileHeader(path, '120000'),
          '@@ -0,0 +1 @@',
          `+${file.target}`,
          '\\ No newline at end of file',
        ].join('\n')}\n`,
      };
    case 'binary':
    case 'too-large':
      return file;
    case 'image':
      return { kind: 'image', old: null, new: { path, size: file.size, version: file.version } };
    case 'text':
      break;
  }

  const head = newFileHeader(path, file.executable ? '100755' : '100644');
  if (file.lines === 0) {
    return { kind: 'untracked-text', patch: `${head.join('\n')}\n` };
  }

  const text = file.buffer.toString('utf8');
  const endsWithNewline = text.endsWith('\n');
  const lines = text.split('\n');
  if (endsWithNewline) lines.pop();
  const body = lines.map((line) => `+${line}`);
  if (!endsWithNewline) body.push('\\ No newline at end of file');

  const patch = `${[...head, `@@ -0,0 +1,${lines.length} @@`, ...body].join('\n')}\n`;
  return {
    kind: 'untracked-text',
    patch,
    ...(isSvg(path) && {
      preview: { old: null, new: { path, size: file.size, version: file.version } },
    }),
  };
}

export interface DiffQuery extends PatchOptions {
  path: string;
  oldPath?: string | undefined;
}

export async function readDiff(root: string, query: DiffQuery): Promise<DiffPayload> {
  const { abs, path } = await resolveInRepo(root, query.path, { follow: false });
  const oldPath = query.oldPath
    ? (await resolveInRepo(root, query.oldPath, { follow: false })).path
    : undefined;

  const [base, listed] = await Promise.all([resolveDiffBase(root), inIndex(root, path)]);

  const stat = await readNumstat(root, [base.ref], path, oldPath);

  if (listed || stat !== null) {
    return trackedDiff(root, base, path, abs, oldPath, stat, query);
  }
  return untrackedDiff(root, path);
}

export async function readCommitDiff(
  repo: RepoInfo,
  sha: string,
  query: DiffQuery,
): Promise<DiffPayload> {
  const { root } = repo;
  const path = literalRepoPath(root, query.path).path;
  const oldPath = query.oldPath ? literalRepoPath(root, query.oldPath).path : undefined;
  const resolved = await resolveCommit(repo, sha);
  const parent = requireParent(resolved);
  const { commit } = resolved;
  const range = [parent, commit.sha];

  const stat = await readNumstat(root, range, path, oldPath);
  if (stat === null) throw new WorktreeError('not-found', 'file not changed in this commit');
  return gatedPatch(root, {
    range,
    path,
    oldPath,
    stat,
    options: query,
    sides: () => commitImageSides(root, parent, commit.sha, path, oldPath),
    size: async () =>
      (await baseBlobSize(root, commit.sha, path)) ??
      (await baseBlobSize(root, parent, oldPath ?? path)) ??
      0,
  });
}

async function commitImageSides(
  root: string,
  parent: string,
  sha: string,
  path: string,
  oldPath: string | undefined,
): Promise<ImagePreview> {
  const basePath = oldPath ?? path;
  const [oldSize, newSize] = await Promise.all([
    baseBlobSize(root, parent, basePath),
    baseBlobSize(root, sha, path),
  ]);
  return {
    old: oldSize === null ? null : { path: basePath, size: oldSize, version: parent },
    new: newSize === null ? null : { path, size: newSize, version: sha },
  };
}
