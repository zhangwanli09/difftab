import { render } from 'preact';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from '../../../src/web/components/App';
import { blobUrl } from '../../../src/web/components/ImageView';
import { renderMarkdown } from '../../../src/web/components/MarkdownView';
import {
  activeEditor,
  activeGroup,
  editorKey,
  groups,
  pinEditor,
  splitActiveEditor,
  visibleEditors,
} from '../../../src/web/state/editors';
import {
  commitDetails,
  ensureCommitDetail,
  ensureHistory,
  historyList,
  incomingList,
} from '../../../src/web/state/history';
import { resetSearch, runSearch, searchQuery, searchResult } from '../../../src/web/state/search';
import {
  activateEditor,
  activeTab,
  changesEntryOf,
  diffStates,
  fileStates,
  loadFile,
  loadState,
  openChanges,
  openCommitChanges,
  openFile,
  refresh,
  selectFile,
} from '../../../src/web/state/store';
import { syncDocumentTitle } from '../../../src/web/state/title';
import { expandedDirs, toggleDir, treeCache, treeErrors } from '../../../src/web/state/tree';
import {
  activeWorkspace,
  allFiles,
  scoped,
  states,
  unavailable,
  workspaces,
} from '../../../src/web/state/workspaces';
import {
  branch,
  file,
  repo,
  resetEditors,
  resetHistory,
  stubClipboard,
  stubFetchFailure,
  stubJsonBy,
  waitFor,
} from './helpers';

const list = [
  { id: 'a', name: 'one/app' },
  { id: 'b', name: 'two/app' },
  { id: 'c', name: 'clean' },
];
const path = 'src/index.ts';
const sha = '1'.repeat(40);
const commit = { sha, subject: 'demo', author: 'Demo', body: '', time: 0, parents: [] };
const container = document.createElement('div');
let calls: string[];
let renamed = false;
let missing = false;
beforeEach(async () => {
  renamed = false;
  missing = false;
  document.body.append(container);
  calls = stubJsonBy((url) => {
    const id = url.searchParams.get('workspace');
    if (!id) return { payload: { workspaces: list } };
    if (missing && id === 'a') return { status: 503, payload: {} };
    switch (url.pathname) {
      case '/api/state':
        return {
          payload: repo({
            branch: branch({ head: id, oid: sha }),
            files:
              id === 'c'
                ? []
                : id === 'a'
                  ? [
                      renamed
                        ? file({ path: 'next.ts', oldPath: path, staged: 'R' })
                        : file({ path, staged: 'M', unstaged: 'M' }),
                      file({ path: 'other.ts', unstaged: 'M' }),
                    ]
                  : [file({ path, unstaged: 'M' })],
          }),
        };
      case '/api/refs':
        return { payload: { refs: [] } };
      case '/api/commit':
        return { payload: { ...commit, files: [{ path, status: 'M' }] } };
      case '/api/commits':
        return { payload: { head: sha, commits: [commit], hasMore: false } };
      case '/api/search':
        return {
          payload: {
            files: [{ path, matches: [{ line: 1, text: id, ranges: [] }] }],
            truncated: false,
          },
        };
      case '/api/tree':
        return { payload: { entries: [] } };
      case '/api/files':
        return { payload: { paths: [path] } };
      default:
        return { payload: { kind: 'text', patch: '', full: false } };
    }
  });
  await loadState();
});
afterEach(() => {
  render(null, container);
  container.remove();
  activeTab.value = 'changes';
  activeWorkspace.value = '';
  workspaces.value = [];
  unavailable.value = new Set();
  states.value = new Map();
  expandedDirs.value = new Set();
  treeCache.value = new Map();
  treeErrors.value = new Map();
  resetHistory();
  resetSearch();
  resetEditors();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('同名根与干净工作区保留顺序，双状态文件只计一次，复制相对路径', async () => {
  const stop = syncDocumentTitle();
  const copy = stubClipboard();
  render(<App />, container);
  expect(document.title).toBe('one/app +2 · difftab');
  expect(container.querySelector<HTMLElement>('header span')?.title).toBe(
    'one/app\ntwo/app\nclean',
  );
  expect(container.querySelector('nav h2')?.textContent).toContain('Changes 3');
  expect(container.querySelector('[title^="clean"]')?.textContent).toContain('0');
  expect(container.querySelectorAll('nav [title="src/index.ts"]')).toHaveLength(3);
  container.querySelector<HTMLButtonElement>('[aria-label="Copy path"]')?.click();
  expect(copy).toHaveBeenCalledWith(path);
  container.querySelector<HTMLButtonElement>('header button')?.click();
  await waitFor(() =>
    expect(container.querySelectorAll('[role=dialog] [role=option]')).toHaveLength(3),
  );
  expect(container.querySelector('[role=dialog]')?.textContent).toContain('two/app');
  container
    .querySelector<HTMLInputElement>('[role=dialog] input')
    ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  stop();
});

test('分屏同路径，改名、失效和恢复只刷新所属工作区', async () => {
  const a = scoped('a', path);
  const b = scoped('b', path);
  const first = activeGroup.value;
  const left = changesEntryOf(a);
  const right = changesEntryOf(b);
  if (!left || !right) throw new Error('未加载两份变更');
  selectFile(left);
  splitActiveEditor();
  selectFile(right);
  expect(activeWorkspace.value).toBe('b');
  await waitFor(() => expect(diffStates.value.get(b)?.status).toBe('ready'));
  const previous = diffStates.value.get(b);
  calls.length = 0;
  renamed = true;
  await refresh('a');
  expect(first.active.value?.path).toBe(scoped('a', 'next.ts'));
  expect(activeEditor.value?.path).toBe(b);
  expect(diffStates.value.get(b)).toBe(previous);
  expect(calls.every((url) => url.includes('workspace=a'))).toBe(true);
  expect(calls.join()).toContain('oldPath=src%2Findex.ts');
  missing = true;
  await refresh('a');
  expect(unavailable.value.has('a')).toBe(true);
  expect(visibleEditors.value).toHaveLength(2);
  expect(allFiles.value).toHaveLength(1);
  missing = false;
  await refresh('a');
  expect(unavailable.value.size).toBe(0);
  expect(groups.value).toHaveLength(2);
});

test('全局总览不切换手选工作区，工作区总览、提交总览与同哈希缓存彼此独立', async () => {
  activeWorkspace.value = 'b';
  openChanges();
  pinEditor('changes:');
  expect(activeWorkspace.value).toBe('b');
  openChanges('a');
  expect(activeWorkspace.value).toBe('a');
  pinEditor(editorKey('changes', scoped('a', '')));
  openCommitChanges({ ...commit, sha: scoped('b', sha) });
  ensureCommitDetail(scoped('a', sha));
  expect(activeWorkspace.value).toBe('b');
  expect(activeGroup.value.editors.value).toHaveLength(3);
  activateEditor('changes:');
  expect(activeWorkspace.value).toBe('b');
  await waitFor(() =>
    expect([...commitDetails.value.values()].filter((s) => s.status === 'ready')).toHaveLength(2),
  );
  for (const id of ['a', 'b']) {
    expect(commitDetails.value.get(scoped(id, sha))).toMatchObject({
      detail: { files: [{ path: scoped(id, path) }] },
    });
  }
});
test('局部搜索合并保留其他结果，图片和 Markdown 使用来源工作区', async () => {
  activeTab.value = 'search';
  searchQuery.value = 'demo';
  await runSearch();
  calls.length = 0;
  await refresh('a');
  expect(calls.filter((url) => url.startsWith('/api/search'))).toEqual([
    '/api/search?q=demo&workspace=a',
  ]);
  expect(searchResult.value?.files.map((f) => f.path)).toEqual(list.map((w) => scoped(w.id, path)));
  expect(blobUrl(scoped('b', 'img.png'), 'old', 'v', scoped('b', sha))).toContain(
    `workspace=b&side=old&v=v&commit=${sha}`,
  );
  expect(renderMarkdown(scoped('a', 'docs/readme.md'), '![x](../x.png)')).toContain('workspace=a');
});

test('首次展开失败的根和子目录在重试后恢复', async () => {
  activeTab.value = 'files';
  const dirs = [scoped('a', ''), scoped('a', 'src')];
  missing = true;
  dirs.forEach(toggleDir);
  await waitFor(() => expect(treeErrors.value.size).toBe(2));
  missing = false;
  await refresh('a');
  await waitFor(() => expect(treeErrors.value.size).toBe(0));
  for (const dir of dirs) expect(treeCache.value.get(dir)).toEqual([]);
});

test('断线保留工作区变更和可见文件', async () => {
  const key = scoped('a', path);
  openFile(key);
  await loadFile(key);
  const previous = allFiles.value;
  stubFetchFailure();
  await refresh('a');
  expect(unavailable.value.size).toBe(0);
  expect(allFiles.value).toEqual(previous);
  expect(fileStates.value.get(key)?.status).toBe('ready');
});

test('切换工作区后历史和传入提交都能立即加载，旧响应不覆盖新结果', async () => {
  const state = repo({
    branch: branch({ oid: sha, upstream: { name: 'origin/main', behind: 1, ahead: 0 } }),
  });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending: string[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'http://localhost');
    const id = url.searchParams.get('workspace');
    if (url.pathname === '/api/refs')
      return Response.json({
        refs: [{ kind: 'remote', name: 'origin/main', sha: '2'.repeat(40) }],
      });
    if (id === 'a') {
      pending.push(url.pathname);
      await gate;
    }
    return Response.json({ head: id, commits: [{ ...commit, subject: id }], hasMore: false });
  });
  const old = ensureHistory(state);
  await waitFor(() => expect(pending).toHaveLength(2));
  activeWorkspace.value = 'b';
  const next = ensureHistory(state);
  try {
    await waitFor(() => {
      expect(historyList.value?.head).toBe('b');
      expect(incomingList.value?.commits[0]?.subject).toBe('b');
    });
  } finally {
    release();
    await Promise.all([old, next]);
  }
  expect(historyList.value?.head).toBe('b');
  expect(incomingList.value?.commits[0]?.subject).toBe('b');
});
