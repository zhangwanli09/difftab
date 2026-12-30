import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { homedir } from 'node:os';
import { type PatchOptions, readCommitDiff, readDiff } from '../git/diff.ts';
import { readFileContent } from '../git/file.ts';
import { listCommits, listIncoming, readCommit } from '../git/history.ts';
import { readImageBytes } from '../git/image.ts';
import { listRefs } from '../git/refs.ts';
import { checkWorkspace, type RepoInfo, repoNameOf, workspaceNames } from '../git/repo.ts';
import { GitError } from '../git/run.ts';
import { MAX_QUERY_LENGTH, searchRepo } from '../git/search.ts';
import { readStatus, readStatusRaw } from '../git/status.ts';
import { listFiles, readTree } from '../git/tree.ts';
import { isSvg, WorktreeError } from '../git/worktree.ts';
import type { ErrorPayload, RepoState, WatchState, WorkspaceList } from '../shared/protocol.ts';
import { forcedTierWarning, initialMode, resolveTier } from '../watch/tier.ts';
import { createWatcher, type WatchHandle } from '../watch/watcher.ts';
import { ASSETS, readAsset } from './assets.ts';
import { createIdleWatchdog, resolveIdleMs } from './idle.ts';
import { rootsDigest } from './roots.ts';
import {
  BIND_HOST,
  composeToken,
  createSecret,
  isHostAllowed,
  isOriginAllowed,
  readCookieToken,
  SECURITY_HEADERS,
  SVG_CSP,
  sessionUrl,
  tokenCookie,
  tokensMatch,
} from './security.ts';
import { createSseChannel } from './sse.ts';

export interface DifftabServer {
  port: number;
  token: string;
  url: string;
  close(): Promise<void>;
}

export interface ServerOptions {
  onIdle?: () => void;
}

export type InstanceInfo = { pid: number; repoRoot: string } | { pid: number; rootsDigest: string };

export function sanitizeMessage(message: string, repoRoot: string): string {
  const home = homedir();
  let out = message.split(repoRoot).join('<repo>');
  if (home) out = out.split(home).join('~');
  return out.split('\n')[0]?.trim() ?? '';
}

function send(
  res: ServerResponse,
  status: number,
  body: Buffer | string,
  contentType: string,
  headers: Readonly<Record<string, string>> = {},
) {
  const payload = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...headers,
    'Content-Type': contentType,
    'Content-Length': payload.byteLength,
  });
  res.end(payload);
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  send(res, status, JSON.stringify(body), 'application/json; charset=utf-8');
}

const PATCH_OPTION_ERROR = 'ignoreWhitespace and fullContext only accept 1';

export function patchOptionsOf(params: URLSearchParams): Required<PatchOptions> | null {
  const flag = (name: string): boolean | null => {
    const value = params.get(name);
    if (value === null) return false;
    return value === '1' ? true : null;
  };
  const ignoreWhitespace = flag('ignoreWhitespace');
  const fullContext = flag('fullContext');
  if (ignoreWhitespace === null || fullContext === null) return null;
  return { ignoreWhitespace, fullContext };
}

export async function startServer(
  input: RepoInfo | RepoInfo[],
  options: ServerOptions = {},
): Promise<DifftabServer> {
  const repos = Array.isArray(input) ? input : [input];
  const first = repos[0];
  if (!first) throw new Error('No workspace selected');
  const multiple = repos.length > 1;
  const instance: InstanceInfo = multiple
    ? { pid: process.pid, rootsDigest: rootsDigest(repos.map((repo) => repo.root)) }
    : { pid: process.pid, repoRoot: first.root };
  const names = workspaceNames(repos);
  const workspaces = repos.map((repo, index) => ({
    id: `w${index}`,
    name: names[index] ?? repoNameOf(repo),
  }));
  const sanitize = (message: string) =>
    repos.reduce((text, r) => sanitizeMessage(text, r.root), message);
  const sendError = (res: ServerResponse, status: number, code: string, message: string) => {
    const payload: ErrorPayload = { error: { code, message: sanitize(message) } };
    sendJson(res, status, payload);
  };

  const secret = createSecret();
  let token = '';
  let port = 0;

  const tier = resolveTier();
  const tierWarning = forcedTierWarning();
  if (tierWarning) process.stderr.write(`difftab: ${tierWarning}\n`);

  const events = createSseChannel({ onChange: () => idle.touch() });

  const idle = createIdleWatchdog({
    idleMs: resolveIdleMs(),
    hasClients: () => events.size > 0,
    onIdle: () => options.onIdle?.(),
  });

  const watchers = new Map<string, WatchHandle>();
  const ensureWatcher = () =>
    repos.forEach((repo, index) => {
      const id = workspaces[index]?.id;
      if (!id) return;
      if (watchers.has(id)) return;
      const change = () => events.send('change', multiple ? { workspace: id } : {});
      watchers.set(
        id,
        createWatcher({
          gitDir: repo.gitDir,
          repoRoot: repo.root,
          tier,
          onChange: change,
          pollStatus: async () => {
            if (multiple) await checkWorkspace(repo);
            return readStatusRaw(repo.root);
          },
          onDegrade: (cause) => {
            process.stderr.write(`difftab: file watching degraded — ${sanitize(cause.message)}\n`);
            change();
          },
        }),
      );
    });

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!isHostAllowed(req.headers.host, port)) {
      sendError(res, 403, 'forbidden', 'forbidden');
      return;
    }
    if (!isOriginAllowed(req.headers.origin, port)) {
      sendError(res, 403, 'forbidden', 'forbidden');
      return;
    }

    const url = new URL(req.url ?? '/', `http://${BIND_HOST}:${port}`);

    const fromQuery = url.searchParams.get('token');
    if (fromQuery !== null) {
      if (!tokensMatch(fromQuery, token)) {
        sendError(res, 403, 'forbidden', 'forbidden');
        return;
      }
      idle.touch();
      url.searchParams.delete('token');
      res.writeHead(302, {
        ...SECURITY_HEADERS,
        'Set-Cookie': tokenCookie(port, token),
        Location: `${url.pathname}${url.search}`,
        'Content-Length': 0,
      });
      res.end();
      return;
    }
    if (!tokensMatch(readCookieToken(req.headers.cookie, port), token)) {
      sendError(res, 403, 'forbidden', 'forbidden');
      return;
    }
    idle.touch();

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'method-not-allowed', 'only GET is supported');
      return;
    }

    const asset = ASSETS.get(url.pathname);
    if (asset) {
      send(res, 200, await readAsset(asset), asset.contentType);
      return;
    }

    const ids = url.searchParams.getAll('workspace');
    const id = ids[0] ?? 'w0';
    const index = workspaces.findIndex((w) => w.id === id);
    const repo = repos[index];
    if (
      !repo ||
      ids.length > 1 ||
      ['root', 'repoRoot', 'workspaceRoot'].some((key) => url.searchParams.has(key))
    ) {
      sendError(res, 400, 'bad-request', 'Unknown workspace');
      return;
    }
    switch (url.pathname) {
      case '/api/instance':
        sendJson(res, 200, instance);
        return;
      case '/api/events': {
        const headers = {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/event-stream; charset=utf-8',
          Connection: 'keep-alive',
        };
        if (req.method === 'HEAD') {
          res.writeHead(200, headers);
          res.end();
          return;
        }
        res.writeHead(200, headers);
        res.write(': connected\n\n');

        res.on('close', () => events.remove(res));
        res.on('error', () => events.remove(res));

        events.add(res);
        setImmediate(ensureWatcher);
        return;
      }
    }
    if (multiple) {
      if (!ids.length) {
        if (url.pathname === '/api/state')
          sendJson(res, 200, { workspaces } satisfies WorkspaceList);
        else sendError(res, 400, 'bad-request', 'workspace is required');
        return;
      }
      try {
        await checkWorkspace(repo);
      } catch {
        sendError(res, 503, 'unavailable', 'Workspace unavailable');
        return;
      }
    }
    switch (url.pathname) {
      case '/api/state': {
        const status = await readStatus(repo);
        sendJson(res, 200, {
          repoName: repoNameOf(repo),
          branch: status.branch,
          files: status.files,
          watch: { mode: watchers.get(id)?.mode ?? initialMode(tier), tier } satisfies WatchState,
        } satisfies RepoState);
        return;
      }

      case '/api/diff': {
        const path = url.searchParams.get('path');
        if (!path) {
          sendError(res, 400, 'bad-request', 'path is required');
          return;
        }
        const options = patchOptionsOf(url.searchParams);
        if (options === null) {
          sendError(res, 400, 'bad-request', PATCH_OPTION_ERROR);
          return;
        }
        const oldPath = url.searchParams.get('oldPath');
        sendJson(
          res,
          200,
          await readDiff(repo.root, { path, ...(oldPath ? { oldPath } : {}), ...options }),
        );
        return;
      }

      case '/api/tree': {
        sendJson(res, 200, await readTree(repo.root, url.searchParams.get('path') ?? ''));
        return;
      }

      case '/api/file': {
        const path = url.searchParams.get('path');
        if (!path) {
          sendError(res, 400, 'bad-request', 'path is required');
          return;
        }
        sendJson(res, 200, await readFileContent(repo.root, path));
        return;
      }

      case '/api/blob': {
        const path = url.searchParams.get('path');
        const side = url.searchParams.get('side');
        if (!path) {
          sendError(res, 400, 'bad-request', 'path is required');
          return;
        }
        if (side !== 'old' && side !== 'new') {
          sendError(res, 400, 'bad-request', 'side must be old or new');
          return;
        }
        const commit = url.searchParams.get('commit');
        const image = await readImageBytes(repo, path, side, commit ?? undefined);
        const headers = isSvg(path) ? { 'Content-Security-Policy': SVG_CSP } : {};
        send(res, 200, image.buffer, image.mime, headers);
        return;
      }

      case '/api/commits': {
        const head = url.searchParams.get('head');
        const rawSkip = url.searchParams.get('skip') ?? '0';
        if (!/^\d{1,9}$/.test(rawSkip)) {
          sendError(res, 400, 'bad-request', 'skip must be a non-negative integer');
          return;
        }
        sendJson(
          res,
          200,
          await listCommits(repo.root, { head: head ?? undefined, skip: Number(rawSkip) }),
        );
        return;
      }

      case '/api/commits/incoming': {
        const head = url.searchParams.get('head');
        const upstream = url.searchParams.get('upstream');
        if (!head || !upstream) {
          sendError(res, 400, 'bad-request', 'head and upstream are required');
          return;
        }
        sendJson(res, 200, await listIncoming(repo.root, { head, upstream }));
        return;
      }

      case '/api/commit': {
        const sha = url.searchParams.get('sha');
        if (!sha) {
          sendError(res, 400, 'bad-request', 'sha is required');
          return;
        }
        sendJson(res, 200, await readCommit(repo, sha));
        return;
      }

      case '/api/commit-diff': {
        const sha = url.searchParams.get('sha');
        const path = url.searchParams.get('path');
        if (!sha || !path) {
          sendError(res, 400, 'bad-request', 'sha and path are required');
          return;
        }
        const options = patchOptionsOf(url.searchParams);
        if (options === null) {
          sendError(res, 400, 'bad-request', PATCH_OPTION_ERROR);
          return;
        }
        const oldPath = url.searchParams.get('oldPath');
        sendJson(
          res,
          200,
          await readCommitDiff(repo, sha, { path, ...(oldPath ? { oldPath } : {}), ...options }),
        );
        return;
      }

      case '/api/refs': {
        sendJson(res, 200, await listRefs(repo.root));
        return;
      }

      case '/api/files': {
        sendJson(res, 200, await listFiles(repo.root));
        return;
      }

      case '/api/search': {
        const query = url.searchParams.get('q') ?? '';
        if (query === '') {
          sendError(res, 400, 'bad-request', 'q is required');
          return;
        }
        if (query.length > MAX_QUERY_LENGTH || /[\n\r\0]/.test(query)) {
          sendError(
            res,
            400,
            'bad-request',
            `q must be a single line of at most ${MAX_QUERY_LENGTH} characters`,
          );
          return;
        }
        sendJson(
          res,
          200,
          await searchRepo(
            repo.root,
            {
              query,
              matchCase: url.searchParams.get('case') === '1',
              wholeWord: url.searchParams.get('word') === '1',
            },
            repos.length,
            index,
          ),
        );
        return;
      }

      default:
        sendError(res, 404, 'not-found', 'not found');
    }
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((cause: unknown) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (cause instanceof WorktreeError) {
        sendError(res, 400, cause.code, cause.message);
        return;
      }
      if (cause instanceof GitError && cause.kind === 'missing-object') {
        sendError(
          res,
          400,
          'unsupported',
          'not available locally (partial clone); difftab does not fetch',
        );
        return;
      }
      const detail = cause instanceof Error ? cause.message : String(cause);
      sendError(res, 500, 'internal', detail);
    });
  });

  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, BIND_HOST, () => {
      server.removeListener('error', rejectPromise);
      resolvePromise();
    });
  });

  server.on('error', (cause: Error) => {
    process.stderr.write(`difftab: local server error — ${sanitize(cause.message)}\n`);
  });

  const address = server.address();
  if (typeof address === 'string' || address === null) {
    throw new Error('failed to determine the listening port');
  }
  port = address.port;
  token = composeToken(port, secret);

  idle.touch();

  return {
    port,
    token,
    url: sessionUrl(port, token),
    close: () =>
      new Promise<void>((resolvePromise) => {
        idle.stop();
        for (const watcher of watchers.values()) watcher.close();
        events.close();
        for (const socket of sockets) socket.destroy();
        server.close(() => resolvePromise());
      }),
  };
}
