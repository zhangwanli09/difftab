import { request } from 'node:http';
import { BIND_HOST, cookieName, sessionUrl } from '../http/security.ts';
import type { InstanceInfo } from '../http/server.ts';
import { normalizeRepoKey, type RegistryEntry, readRegistry } from './registry.ts';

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
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
          if (body.length > MAX_BODY_BYTES) {
            req.destroy();
            resolvePromise(null);
          }
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body) as Partial<InstanceInfo>;
            if (typeof parsed.repoRoot !== 'string' || typeof parsed.pid !== 'number') {
              resolvePromise(null);
              return;
            }
            resolvePromise({ repoRoot: parsed.repoRoot, pid: parsed.pid });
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
  repoRoot: string,
  { timeoutMs = PROBE_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<LiveInstance | null> {
  const entry = readRegistry(repoRoot);
  if (!entry) return null;

  const info = await requestInstance(entry, timeoutMs);
  if (!info) return null;

  if (normalizeRepoKey(info.repoRoot) !== normalizeRepoKey(repoRoot)) return null;

  return { pid: info.pid, url: sessionUrl(entry.port, entry.token) };
}
