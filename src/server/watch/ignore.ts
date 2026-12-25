const IGNORE_NAMES = new Set(['node_modules', '.git', 'dist', 'target', '.next', 'build']);

const SEPARATOR = /[\\/]/;

function caseFold(segment: string, platform: string): string {
  return platform === 'win32' || platform === 'darwin' ? segment.toLowerCase() : segment;
}

export function createIsIgnored(platform: string = process.platform): (path: string) => boolean {
  return (path: string) =>
    path.split(SEPARATOR).some((segment) => IGNORE_NAMES.has(caseFold(segment, platform)));
}

export const isIgnored = createIsIgnored();
