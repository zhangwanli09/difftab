import { parseArgs } from 'node:util';

export interface CliOptions {
  version: boolean;
  help: boolean;
  noOpen: boolean;
}

export class CliUsageError extends Error {}

export const HELP_TEXT = `difftab — see what changed in this repository (read-only)

Usage:
  difftab [options]

Options:
  --no-open      print the URL instead of opening a browser
  -v, --version  print the version and exit
  -h, --help     print this help and exit

difftab never writes to your repository.
`;

export function parseCliArgs(argv: readonly string[]): CliOptions {
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: {
        version: { type: 'boolean', short: 'v' },
        help: { type: 'boolean', short: 'h' },
        'no-open': { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
    });
    return {
      version: values.version === true,
      help: values.help === true,
      noOpen: values['no-open'] === true,
    };
  } catch (cause) {
    throw new CliUsageError(cause instanceof Error ? cause.message : String(cause));
  }
}
