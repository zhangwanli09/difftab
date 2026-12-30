import { readFileSync, writeSync } from 'node:fs';
import type { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { CliUsageError, HELP_TEXT, parseCliArgs } from './cli/args.ts';
import { start } from './cli/start.ts';
import { PreflightError } from './git/repo.ts';
import { IdleConfigError } from './http/idle.ts';
import { WatchTierError } from './watch/tier.ts';

function readVersion(): string {
  const manifestPath = fileURLToPath(new URL('../../package.json', import.meta.url));
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version: string };
  return manifest.version;
}

function fail(message: string): never {
  try {
    writeSync(2, `difftab: ${message}\n`);
  } catch {}
  process.exit(1);
}

const BROKEN_PIPE_CODES = new Set(['EPIPE', 'ECONNRESET', 'ENOTCONN']);

export function ignoreBrokenPipe(stream: Writable): void {
  stream.on('error', (cause: NodeJS.ErrnoException) => {
    if (!BROKEN_PIPE_CODES.has(cause.code ?? '')) throw cause;
  });
}

export async function main(argv: string[]): Promise<void> {
  ignoreBrokenPipe(process.stdout);
  ignoreBrokenPipe(process.stderr);

  let options: ReturnType<typeof parseCliArgs>;
  try {
    options = parseCliArgs(argv);
  } catch (cause) {
    if (cause instanceof CliUsageError) fail(`${cause.message}\n\n${HELP_TEXT}`);
    throw cause;
  }

  if (options.help) {
    process.stdout.write(HELP_TEXT);
    return;
  }
  if (options.version) {
    process.stdout.write(`difftab ${readVersion()}\n`);
    return;
  }

  try {
    await start({ cwd: process.cwd(), paths: options.paths, noOpen: options.noOpen });
  } catch (cause) {
    if (
      cause instanceof PreflightError ||
      cause instanceof WatchTierError ||
      cause instanceof IdleConfigError
    ) {
      fail(cause.message);
    }
    throw cause;
  }
}
