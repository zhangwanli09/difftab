import { requireParent, resolveCommit } from './history.ts';
import { type RepoInfo, resolveDiffBase } from './repo.ts';
import { GitError, type GitResult, runGit, runGitRaw } from './run.ts';
import {
  inspectFile,
  isSvg,
  literalRepoPath,
  MAX_BYTES,
  previewMimeOf,
  resolveInRepo,
  WorktreeError,
} from './worktree.ts';

export type ImageSideName = 'old' | 'new';

function blobRef(baseRef: string, normalizedPath: string): string {
  return `${baseRef}:${normalizedPath}`;
}

export async function baseBlobSize(
  root: string,
  baseRef: string,
  normalizedPath: string,
): Promise<number | null> {
  const result = await runGit(['cat-file', '-s', blobRef(baseRef, normalizedPath)], root);
  if (result.code !== 0) return null;
  const size = Number(result.stdout.trim());
  return Number.isSafeInteger(size) && size >= 0 ? size : null;
}

export interface ImageBytes {
  buffer: Buffer;
  mime: string;
}

export async function readImageBytes(
  repo: RepoInfo,
  path: string,
  side: ImageSideName,
  commit?: string,
): Promise<ImageBytes> {
  const { root } = repo;
  const mime = previewMimeOf(path);
  if (mime === null) throw new WorktreeError('invalid-path', 'not an image');

  if (commit !== undefined) {
    const resolved = await resolveCommit(repo, commit);
    const rev = side === 'new' ? resolved.commit.sha : requireParent(resolved);
    return { buffer: await readBlob(root, rev, literalRepoPath(root, path).path), mime };
  }

  if (side === 'new') {
    const svg = isSvg(path);
    const file = await inspectFile(root, path, svg ? { maxLines: Infinity } : {});
    if (file.kind === 'too-large') throw new WorktreeError('too-large', 'image too large');
    if ((file.kind === 'image' && !svg) || (file.kind === 'text' && svg)) {
      return { buffer: file.buffer, mime };
    }
    throw new WorktreeError('invalid-path', 'not an image');
  }

  const [base, { path: normalized }] = await Promise.all([
    resolveDiffBase(root),
    resolveInRepo(root, path, { follow: false }),
  ]);
  return { buffer: await readBlob(root, base.ref, normalized), mime };
}

async function readBlob(root: string, rev: string, normalizedPath: string): Promise<Buffer> {
  let result: GitResult<Buffer>;
  try {
    result = await runGitRaw(['cat-file', 'blob', blobRef(rev, normalizedPath)], root, {
      maxStdoutBytes: MAX_BYTES,
    });
  } catch (cause) {
    if (cause instanceof GitError && cause.kind === 'overflow') {
      throw new WorktreeError('too-large', 'image too large');
    }
    throw cause;
  }
  if (result.code !== 0) throw new WorktreeError('not-found', 'no such file in the diff base');
  return result.stdout;
}
