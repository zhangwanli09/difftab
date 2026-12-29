import { afterEach, expect, test, vi } from 'vitest';
import { openCommitChangesEditor, openEditor } from '../../../src/web/state/editors';
import { latestWins } from '../../../src/web/state/http';
import {
  closeEditor,
  diffStates,
  ensureSegment,
  loadDiff,
  segmentKey,
} from '../../../src/web/state/store';
import { file, resetEditors, stubFetchFailure, stubJson } from './helpers';

vi.mock('../../../src/web/state/http', { spy: true });

const tickets = vi
  .mocked(latestWins)
  .mock.results.flatMap((result) => (result.type === 'return' ? [result.value] : []));

afterEach(() => {
  vi.unstubAllGlobals();
  resetEditors();
});
const pending = (key: string) => tickets.some((group) => group.pending(key));

test('补丁成功、失败或关闭后都不保留路径票据', async () => {
  const entry = file({ path: 'a.ts', unstaged: 'M' });
  stubJson({ kind: 'binary' });
  const first = loadDiff(entry);
  expect(pending(entry.path)).toBe(true);
  await first;
  expect(pending(entry.path)).toBe(false);
  stubFetchFailure();
  await loadDiff(entry);
  expect(pending(entry.path)).toBe(false);
  openEditor('diff', entry.path);
  closeEditor('diff:a.ts');
  expect(pending(entry.path)).toBe(false);
});

test('关闭后重开，旧请求先返回也不能释放新票据', async () => {
  const entry = file({ path: 'b.ts', unstaged: 'M' });
  const replies: ((response: Response) => void)[] = [];
  vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => replies.push(resolve)));
  openEditor('diff', entry.path);
  const old = loadDiff(entry);
  closeEditor('diff:b.ts');
  expect(pending(entry.path)).toBe(false);
  openEditor('diff', entry.path);
  const fresh = loadDiff(entry);
  replies[0]?.(Response.json({ kind: 'binary' }));
  await old;
  expect(pending(entry.path)).toBe(true);
  expect(diffStates.value.get(entry.path)?.status).toBe('loading');
  replies[1]?.(Response.json({ kind: 'too-large' }));
  await fresh;
  expect(pending(entry.path)).toBe(false);
  expect(diffStates.value.get(entry.path)).toMatchObject({ payload: { kind: 'too-large' } });
});

test('整组关闭只释放对应提交的段票据', () => {
  stubJson({ kind: 'binary' });
  openCommitChangesEditor('abc', 'first');
  for (const path of ['a.ts', 'b.ts']) ensureSegment('abc', { path, status: 'M' });
  ensureSegment('def', { path: 'a.ts', status: 'M' });
  expect(pending(segmentKey('abc', 'a.ts'))).toBe(true);
  closeEditor('commit-changes:abc');
  expect(pending(segmentKey('abc', 'a.ts'))).toBe(false);
  expect(pending(segmentKey('abc', 'b.ts'))).toBe(false);
  expect(pending(segmentKey('def', 'a.ts'))).toBe(true);
});
