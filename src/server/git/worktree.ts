import { lstat, readFile, readlink, realpath } from 'node:fs/promises';
import { isAbsolute, posix, relative, resolve, sep } from 'node:path';

export const MAX_BYTES = 5 * 1024 * 1024;

export const MAX_LINES = 50_000;

const IMAGE_MIME: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
};

export function imageMimeOf(path: string): string | null {
  return IMAGE_MIME[extensionOf(path)] ?? null;
}

function extensionOf(path: string): string {
  return posix.extname(path).slice(1).toLowerCase();
}

export function isSvg(path: string): boolean {
  return extensionOf(path) === 'svg';
}

export function isMarkdown(path: string): boolean {
  const ext = extensionOf(path);
  return ext === 'md' || ext === 'markdown';
}

export function previewMimeOf(path: string): string | null {
  return isSvg(path) ? 'image/svg+xml' : imageMimeOf(path);
}

export type WorktreeErrorCode = 'invalid-path' | 'not-found' | 'too-large' | 'unsupported';

export class WorktreeError extends Error {
  readonly code: WorktreeErrorCode;
  constructor(code: WorktreeErrorCode, message: string) {
    super(message);
    this.name = 'WorktreeError';
    this.code = code;
  }
}

function contains(base: string, target: string): boolean {
  const rel = relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export interface ResolveOptions {
  follow: boolean;
  allowRoot?: boolean;
}

export interface RepoPath {
  abs: string;
  path: string;
  alias?: true;
}

export function literalRepoPath(root: string, path: string, allowRoot = false): RepoPath {
  if (path.includes('\0') || isAbsolute(path)) {
    throw new WorktreeError('invalid-path', 'invalid path');
  }
  if (path === '' && !allowRoot) throw new WorktreeError('invalid-path', 'invalid path');
  const abs = path === '' ? resolve(root) : resolve(root, path);
  const rel = relative(root, abs);
  if (!contains(root, abs) || (rel === '' && !allowRoot)) {
    throw new WorktreeError('invalid-path', 'invalid path');
  }
  return { abs, path: rel.split(sep).join('/') };
}

export async function resolveInRepo(
  root: string,
  path: string,
  options: ResolveOptions,
): Promise<RepoPath> {
  const { abs, path: normalized } = literalRepoPath(root, path, options.allowRoot === true);

  const realRoot = await realpath(root);
  if (options.follow) {
    let real: string;
    try {
      real = await realpath(abs);
    } catch {
      throw new WorktreeError('not-found', 'no longer exists');
    }
    if (!contains(realRoot, real)) throw new WorktreeError('invalid-path', 'invalid path');
    if (real !== resolve(realRoot, normalized)) return { abs, path: normalized, alias: true };
  } else {
    let realParent: string;
    try {
      realParent = await realpath(resolve(abs, '..'));
    } catch {
      throw new WorktreeError('not-found', 'file no longer exists');
    }
    if (!contains(realRoot, realParent)) throw new WorktreeError('invalid-path', 'invalid path');
  }

  return { abs, path: normalized };
}

export function countLines(text: Buffer | string): number {
  if (text.length === 0) return 0;
  let lines = 0;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines += 1;
  return text.lastIndexOf('\n') === text.length - 1 ? lines : lines + 1;
}

export type WorktreeFile =
  | { kind: 'symlink'; target: string }
  | { kind: 'binary' }
  | { kind: 'image'; buffer: Buffer; size: number; version: string }
  | { kind: 'too-large'; size: number; reason: 'size' | 'lines' }
  | {
      kind: 'text';
      buffer: Buffer;
      size: number;
      lines: number;
      executable: boolean;
      version: string;
    };

export function worktreeVersion(info: { size: number; mtimeMs: number }): string {
  return `${info.size}-${info.mtimeMs}`;
}

export async function inspectFile(
  root: string,
  path: string,
  { maxLines = MAX_LINES }: { maxLines?: number } = {},
): Promise<WorktreeFile> {
  const { abs } = await resolveInRepo(root, path, { follow: false });

  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(abs);
  } catch {
    throw new WorktreeError('not-found', 'file no longer exists');
  }

  if (info.isSymbolicLink()) return { kind: 'symlink', target: await readlink(abs) };
  if (!info.isFile()) throw new WorktreeError('invalid-path', 'not a regular file');
  if (info.size > MAX_BYTES) return { kind: 'too-large', size: info.size, reason: 'size' };

  const buffer = await readFile(abs);
  if (buffer.includes(0)) {
    if (imageMimeOf(path) === null) return { kind: 'binary' };
    return { kind: 'image', buffer, size: info.size, version: worktreeVersion(info) };
  }

  const lines = countLines(buffer);
  if (lines > maxLines) return { kind: 'too-large', size: info.size, reason: 'lines' };

  return {
    kind: 'text',
    buffer,
    size: info.size,
    lines,
    executable: (info.mode & 0o111) !== 0,
    version: worktreeVersion(info),
  };
}
