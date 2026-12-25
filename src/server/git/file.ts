import type { FilePayload } from '../shared/protocol.ts';
import { inspectFile, isMarkdown, isSvg } from './worktree.ts';

export async function readFileContent(root: string, path: string): Promise<FilePayload> {
  const file = await inspectFile(root, path);
  switch (file.kind) {
    case 'symlink':
      return { kind: 'symlink', target: file.target };
    case 'binary':
    case 'too-large':
      return file;
    case 'image':
      return { kind: 'image', size: file.size, version: file.version };
    case 'text':
      return {
        kind: 'text',
        content: file.buffer.toString('utf8'),
        ...(isSvg(path) && { preview: { size: file.size, version: file.version } }),
        ...(isMarkdown(path) && { markdown: true }),
      };
  }
}
