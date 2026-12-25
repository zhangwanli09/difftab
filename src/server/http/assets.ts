import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export interface Asset {
  file: string;
  contentType: string;
}

const WEB_ROOT = new URL('../web/', import.meta.url);

export const ASSETS: ReadonlyMap<string, Asset> = new Map([
  ['/', { file: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/app.js', { file: 'app.js', contentType: 'text/javascript; charset=utf-8' }],
  ['/app.css', { file: 'app.css', contentType: 'text/css; charset=utf-8' }],
]);

const cache = new Map<string, Buffer>();

export async function readAsset(asset: Asset): Promise<Buffer> {
  const cached = cache.get(asset.file);
  if (cached) return cached;
  const buffer = await readFile(fileURLToPath(new URL(asset.file, WEB_ROOT)));
  cache.set(asset.file, buffer);
  return buffer;
}
