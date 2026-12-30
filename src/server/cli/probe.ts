import { request } from 'node:http';
import { type Roots, rootsDigest } from '../http/roots.ts';
import { BIND_HOST, cookieName, sessionUrl } from '../http/security.ts';
import type { InstanceInfo } from '../http/server.ts';
import { matchesRoots, type RegistryEntry, readRegistry } from './registry.ts';

export const PROBE_TIMEOUT_MS = 1500;

const MAX_BODY_BYTES = 64 * 1024;

export interface LiveInstance {
  pid: number;
  url: string;
}

function requestInstance(entry: RegistryEntry, timeoutMs: number): Promise<InstanceInfo | null> {
  return new Promise((resolvePromise) => {
    const req = request(
      {
        host: BIND_HOST,
        port: entry.port,
        path: '/api/instance',
        headers: {
          Host: `${BIND_HOST}:${entry.port}`,
          Cookie: `${cookieName(entry.port)}=${entry.token}`,
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          req.destroy();
          resolvePromise(null);
          return;
        }
        res.on('close', () => resolvePromise(null));

        let body = '';
        let bytes = 0;
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          bytes += Buffer.byteLength(chunk);
          if (bytes > MAX_BODY_BYTES) {
            req.destroy();
            resolvePromise(null);
            return;
          }
          body += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body) as Partial<InstanceInfo>;
            if (
              typeof parsed.pid !== 'number' ||
              ('rootsDigest' in parsed
                ? typeof parsed.rootsDigest !== 'string'
                : !('repoRoot' in parsed) || typeof parsed.repoRoot !== 'string')
            ) {
              resolvePromise(null);
              return;
            }
            resolvePromise(parsed as InstanceInfo);
          } catch {
            resolvePromise(null);
          }
        });
      },
    );

    req.on('error', () => resolvePromise(null));
    const timer = setTimeout(() => {
      req.destroy();
      resolvePromise(null);
    }, timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.end();
  });
}

export async function findLiveInstance(
  repoRoot: Roots,
  { timeoutMs = PROBE_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<LiveInstance | null> {
  const entry = readRegistry(repoRoot);
  if (!entry) return null;

  const info = await requestInstance(entry, timeoutMs);
  if (!info) return null;

  if ('rootsDigest' in info) {
    if (!entry.repoRoots || info.rootsDigest !== rootsDigest(repoRoot)) return null;
  } else if (!matchesRoots(info, repoRoot)) return null;

  return { pid: info.pid, url: sessionUrl(entry.port, entry.token) };
}
