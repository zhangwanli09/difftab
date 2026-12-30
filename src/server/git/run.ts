import { spawn } from 'node:child_process';

const GLOBAL_CONFIG = ['-c', 'core.quotePath=false'];

const GIT_ENV = {
  GIT_OPTIONAL_LOCKS: '0',
  GIT_TERMINAL_PROMPT: '0',
  GIT_LITERAL_PATHSPECS: '1',
  // 部分克隆读取缺失对象时，Git 默认会联网并写入对象库。
  GIT_NO_LAZY_FETCH: '1',
} as const;

// 外部驱动可执行任意程序，启用缓存的 textconv 还会写入 refs/notes。
const DIFF_GUARDS = ['--no-ext-diff', '--no-textconv'] as const;

// 即使禁用可选锁，diff 仍可能刷新索引。
const DIFF_CONFIG = ['-c', 'diff.autoRefreshIndex=false'] as const;

const GREP_CONFIG = ['-c', 'grep.column=false', '-c', 'submodule.recurse=false'] as const;

function argvOf(args: readonly string[]): string[] {
  const [subcommand, ...rest] = args;
  if (subcommand === 'diff')
    return [...GLOBAL_CONFIG, ...DIFF_CONFIG, subcommand, ...DIFF_GUARDS, ...rest];
  if (subcommand === 'grep') return [...GLOBAL_CONFIG, ...GREP_CONFIG, ...args];
  return [...GLOBAL_CONFIG, ...args];
}

const MISSING_OBJECT = /promisor remote|lazy fetching disabled/;

const MAX_STDOUT_BYTES = 64 * 1024 * 1024;

export interface RunOptions {
  input?: string;
  maxStdoutBytes?: number;
  truncate?: true;
}

export interface GitResult<Out = string> {
  stdout: Out;
  stderr: string;
  code: number | null;
  truncated?: true;
}

export type GitFailureKind = 'missing' | 'exit' | 'overflow' | 'missing-object';

export class GitError extends Error {
  readonly kind: GitFailureKind;
  readonly args: readonly string[];
  readonly stderr: string;
  readonly code: number | null;

  constructor(kind: GitFailureKind, args: readonly string[], stderr: string, code: number | null) {
    super(`git ${args.join(' ')} failed (${kind})`);
    this.name = 'GitError';
    this.kind = kind;
    this.args = args;
    this.stderr = stderr;
    this.code = code;
  }
}

const waiting: Array<() => void> = [];
let running = 0;
const MAX_GIT = 4;

export async function runGitRaw(
  args: readonly string[],
  cwd: string,
  options: RunOptions = {},
): Promise<GitResult<Buffer>> {
  if (running >= MAX_GIT) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    return await execute(args, cwd, options);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

function execute(
  args: readonly string[],
  cwd: string,
  options: RunOptions = {},
): Promise<GitResult<Buffer>> {
  const limit = Math.min(options.maxStdoutBytes ?? MAX_STDOUT_BYTES, MAX_STDOUT_BYTES);
  return new Promise((resolvePromise, rejectPromise) => {
    const argv = argvOf(args);
    const env: NodeJS.ProcessEnv = { ...process.env, ...GIT_ENV };
    for (const key of [
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_COMMON_DIR',
      'GIT_INDEX_FILE',
      'GIT_OBJECT_DIRECTORY',
      'GIT_PREFIX',
    ])
      delete env[key];
    // check-ignore 拒绝 literal magic，调用方逐条加 ./ 前缀。
    if (args[0] === 'check-ignore') env.GIT_LITERAL_PATHSPECS = '0';
    const child = spawn('git', argv, {
      cwd,
      env,
      stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });

    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let overflowed = false;

    child.stdout?.on('data', (chunk: Buffer) => {
      if (overflowed) return;
      if (options.truncate && outBytes + chunk.length > limit)
        out.push(chunk.subarray(0, limit - outBytes));
      outBytes += chunk.length;
      if (outBytes > limit) {
        overflowed = true;
        child.kill();
        return;
      }
      out.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      err.push(chunk);
    });

    const settleOverflow = (stderr = '', code: number | null = null) => {
      if (options.truncate) {
        resolvePromise({ stdout: Buffer.concat(out), stderr, code, truncated: true });
        return;
      }
      rejectPromise(new GitError('overflow', argv, stderr, code));
    };
    for (const stream of [child.stdin, child.stdout, child.stderr]) {
      stream?.on('error', () => {
        if (overflowed) settleOverflow();
      });
    }

    child.on('error', (cause: NodeJS.ErrnoException) => {
      if (overflowed) {
        settleOverflow();
        return;
      }
      rejectPromise(
        new GitError(
          cause.code === 'ENOENT' ? 'missing' : 'exit',
          argv,
          String(cause.message),
          null,
        ),
      );
    });

    child.on('close', (code) => {
      const stderr = Buffer.concat(err).toString('utf8');
      if (overflowed) {
        settleOverflow(stderr, code);
        return;
      }
      if (code !== 0 && MISSING_OBJECT.test(stderr)) {
        rejectPromise(new GitError('missing-object', argv, stderr, code));
        return;
      }
      resolvePromise({ stdout: Buffer.concat(out), stderr, code });
    });
    child.stdin?.end(options.input);
  });
}

export async function runGit(
  args: readonly string[],
  cwd: string,
  options: RunOptions = {},
): Promise<GitResult> {
  const result = await runGitRaw(args, cwd, options);
  return { ...result, stdout: result.stdout.toString('utf8') };
}

export async function runGitStrict(args: readonly string[], cwd: string): Promise<string> {
  const result = await runGit(args, cwd);
  if (result.code !== 0) {
    throw new GitError('exit', args, result.stderr, result.code);
  }
  return result.stdout;
}
