import { effect } from '@preact/signals';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type {
  DiffPayload,
  FileEntry,
  FilePayload,
  RepoState,
} from '../../../src/server/shared/protocol';
import { DISCONNECTED } from '../../../src/web/state/connection';
import {
  activeEditorKey,
  activeEditorPath,
  activeGroup,
  type EditorGroup,
  editors,
  focusEditor,
  groups,
  keyOf,
  openEditor,
  pinEditor,
  splitActiveEditor,
} from '../../../src/web/state/editors';
import {
  activateEditor,
  activeTab,
  closeEditor,
  comparePaths,
  diffStates,
  fileMarkStates,
  fileStates,
  groupFiles,
  loadDiff,
  loadError,
  loadState,
  moveEditorTo,
  openFile,
  refresh,
  repoState,
  selectFile,
  splitEditorTo,
} from '../../../src/web/state/store';
import { expandedDirs, loadDir, ROOT, treeCache } from '../../../src/web/state/tree';
import {
  file,
  hideHistory,
  openPinned,
  resetEditors,
  stubFetchFailure,
  stubJson,
  stubJsonBy,
} from './helpers';

const OFF = { ignoreWhitespace: false, fullContext: false };

beforeEach(hideHistory);

const tabs = () => editors.value.map(keyOf);

const count = (calls: readonly string[], endpoint: string) =>
  calls.filter((url) => url.startsWith(endpoint)).length;

const byId = (files: readonly FileEntry[]) =>
  Object.fromEntries(groupFiles(files).map((g) => [g.id, g.files.map((f) => f.path)]));

const query = (url: string) => new URLSearchParams(url.slice(url.indexOf('?')));

const diffQuery = (calls: readonly string[]): URLSearchParams | null => {
  const call = calls.find((url) => url.startsWith('/api/diff?'));
  return call === undefined ? null : query(call);
};

function stubSlowThenFast(slow: unknown, fast: unknown): void {
  let first = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const slowest = first;
      first = false;
      await new Promise((r) => setTimeout(r, slowest ? 30 : 0));
      return new Response(JSON.stringify(slowest ? slow : fast), { status: 200 });
    }),
  );
}

describe('groupFiles', () => {
  test('三类文件各就各位，未跟踪混在 Changes 里', () => {
    expect(
      byId([
        file({ path: 'a.txt', staged: 'M' }),
        file({ path: 'b.txt', unstaged: 'M' }),
        file({ path: 'new.txt', kind: 'untracked', unstaged: '?' }),
      ]),
    ).toEqual({
      conflicted: [],
      staged: ['a.txt'],
      unstaged: ['b.txt', 'new.txt'],
    });
  });

  test('三组标题照 VS Code Source Control', () => {
    expect(groupFiles([]).map((g) => g.title)).toEqual([
      'Merge Changes',
      'Staged Changes',
      'Changes',
    ]);
  });

  test('Changes 里未跟踪按路径插进已跟踪之间，而不是堆在组尾', () => {
    expect(
      byId([
        file({ path: 'b.ts', unstaged: 'M' }),
        file({ path: 'd.ts', unstaged: 'M' }),
        file({ path: 'a.ts', kind: 'untracked', unstaged: '?' }),
        file({ path: 'c.ts', kind: 'untracked', unstaged: '?' }),
      ]).unstaged,
    ).toEqual(['a.ts', 'b.ts', 'c.ts', 'd.ts']);
  });

  test('X=M Y=M 的文件同时出现在已暂存与未暂存里', () => {
    const groups = byId([file({ path: 'c.txt', staged: 'M', unstaged: 'M' })]);
    expect(groups.staged).toEqual(['c.txt']);
    expect(groups.unstaged).toEqual(['c.txt']);
  });

  test('未跟踪文件在 Changes 里只出现一次——判据是 kind 而不是状态位', () => {
    expect(byId([file({ path: 'new.txt', kind: 'untracked', unstaged: '?' })])).toEqual({
      conflicted: [],
      staged: [],
      unstaged: ['new.txt'],
    });
  });

  test('冲突条目自成一组，不同时进已暂存与未暂存', () => {
    expect(
      byId([
        file({ path: 'both-modified.txt', staged: 'U', unstaged: 'U', conflicted: true }),
        file({ path: 'both-deleted.txt', staged: 'D', unstaged: 'D', conflicted: true }),
      ]),
    ).toEqual({
      conflicted: ['both-deleted.txt', 'both-modified.txt'],
      staged: [],
      unstaged: [],
    });
  });

  test('冲突组排在最前面——rebase 停在半路时它就是唯一要处理的东西', () => {
    const ids = groupFiles([]).map((g) => g.id);
    expect(ids[0]).toBe('conflicted');
  });

  test('重命名条目按新路径进已暂存组，oldPath 原样带着', () => {
    const entry = file({
      path: 'src/new.ts',
      oldPath: 'src/old.ts',
      staged: 'R',
    });
    const staged = groupFiles([entry]).find((g) => g.id === 'staged');
    expect(staged?.files[0]?.oldPath).toBe('src/old.ts');
  });

  test('组内照 VS Code 的 comparePaths 排：同层文件在子目录前，未跟踪落回各自的位置', () => {
    const files = [
      file({ path: 'src/pages-main-try/b.vue', unstaged: 'M' }),
      file({ path: 'src/pages.json', unstaged: 'M' }),
      file({ path: 'src/a/new.vue', kind: 'untracked', unstaged: '?' }),
    ];
    expect(byId(files).unstaged).toEqual([
      'src/pages.json',
      'src/a/new.vue',
      'src/pages-main-try/b.vue',
    ]);
  });

  test('comparePaths：段内 numeric、不分大小写，只差大小写时次序稳定', () => {
    const sorted = ['file10.ts', 'File2.ts', 'b/x.ts', 'a.ts', 'file2.ts'].sort(comparePaths);
    expect(sorted).toEqual(['a.ts', 'File2.ts', 'file2.ts', 'file10.ts', 'b/x.ts']);
  });

  test('comparePaths：只差大小写的两个目录不交错，平局在那一段上就判', () => {
    const sorted = ['Docs/b.md', 'docs/a.md', 'Docs/c.md'].sort(comparePaths);
    expect(sorted).toEqual(['Docs/b.md', 'Docs/c.md', 'docs/a.md']);
  });

  test('已暂存组同样排序，入参不被就地改动', () => {
    const files = [file({ path: 'z/a.ts', staged: 'M' }), file({ path: 'b.ts', staged: 'D' })];
    expect(byId(files).staged).toEqual(['b.ts', 'z/a.ts']);
    expect(files.map((f) => f.path)).toEqual(['z/a.ts', 'b.ts']);
  });

  test('工作区干净时三组都是空的，而不是缺组', () => {
    expect(groupFiles([]).map((g) => g.id)).toEqual(['conflicted', 'staged', 'unstaged']);
  });
});

describe('loadState', () => {
  const state: RepoState = {
    repoName: 'demo',
    branch: { head: 'main', detached: false, upstream: null },
    files: [file({ path: 'a.txt', staged: 'M' })],
    watch: { mode: 'native', tier: 'A' },
  };

  beforeEach(() => {
    repoState.value = null;
    loadError.value = null;
  });

  test('成功时填 repoState 并清掉上一次的错误', async () => {
    loadError.value = '上一次失败了';
    stubJson(state);

    await loadState();
    expect(repoState.value).toEqual(state);
    expect(loadError.value).toBeNull();
  });

  test('后端返回错误体时展示它的 message', async () => {
    stubJson({ error: { code: 'forbidden', message: 'forbidden' } }, 403);

    await loadState();
    expect(loadError.value).toBe('forbidden');
    expect(repoState.value).toBeNull();
  });

  test('错误正文不是 JSON 时，报的是 HTTP 状态而不是解析错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Error: connect ECONNREFUSED', { status: 500 })),
    );

    await loadState();
    expect(loadError.value).toBe('Request failed (HTTP 500).');
    expect(loadError.value).not.toContain('JSON');
  });

  test('两次请求重叠时，后发的赢——旧快照不会盖掉新快照', async () => {
    const stale: RepoState = { ...state, files: [file({ path: 'stale.txt', unstaged: 'M' })] };
    const fresh: RepoState = { ...state, files: [file({ path: 'fresh.txt', unstaged: 'M' })] };
    stubSlowThenFast(stale, fresh);

    await Promise.all([loadState(), loadState()]);
    expect(repoState.value?.files[0]?.path).toBe('fresh.txt');
  });

  test('fetch 本身失败时报 Disconnected，不让浏览器原话上屏', async () => {
    stubFetchFailure('Load failed');

    await loadState();
    expect(loadError.value).toBe(DISCONNECTED);
  });
});

describe('loadDiff（按文件懒加载）', () => {
  const text: DiffPayload = { kind: 'text', patch: 'diff --git a/a.txt b/a.txt\n', full: false };
  const diffOf = (path: string) => diffStates.value.get(path);

  beforeEach(() => {
    resetEditors();
    loadError.value = null;
  });

  test('一次点击只发一个请求，且只带这一个文件的 path', async () => {
    const calls = stubJson(text);
    await loadDiff(file({ path: 'pkg/mod001.ts', unstaged: 'M' }));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.startsWith('/api/diff?')).toBe(true);
    expect([...query(calls[0] as string).keys()]).toEqual(['path']);
    expect(query(calls[0] as string).get('path')).toBe('pkg/mod001.ts');
  });

  test('重命名条目把 oldPath 一并传上——漏传会退化成一个全新增文件', async () => {
    const calls = stubJson(text);
    await loadDiff(file({ path: 'src/new.ts', oldPath: 'src/old.ts', staged: 'R' }));

    expect(query(calls[0] as string).get('path')).toBe('src/new.ts');
    expect(query(calls[0] as string).get('oldPath')).toBe('src/old.ts');
  });

  test('非 ASCII / 空格 / 引号的路径经编码后原样到达后端', async () => {
    const path = "docs/需求 文档 it's.md";
    const calls = stubJson(text);
    await loadDiff(file({ path, unstaged: 'M' }));

    expect(calls[0]).not.toContain(' ');
    expect(query(calls[0] as string).get('path')).toBe(path);
  });

  test('payload 原样落进这个路径的缓存——binary / too-large 不例外', async () => {
    for (const payload of [
      text,
      { kind: 'untracked-text', patch: '+new\n' },
      { kind: 'binary' },
      { kind: 'too-large', size: 6 * 1024 * 1024, reason: 'size' },
      { kind: 'too-large', size: 100 * 1024, reason: 'lines' },
    ] satisfies DiffPayload[]) {
      stubJson(payload);
      await loadDiff(file({ path: 'a.bin', unstaged: 'M' }));
      expect(diffOf('a.bin')).toEqual({ status: 'ready', rename: null, payload, options: OFF });
    }
  });

  test('重命名条目把旧路径带进状态，普通条目是 null', async () => {
    stubJson(text);
    await loadDiff(file({ path: 'src/new.ts', oldPath: 'src/old.ts', staged: 'R' }));
    expect(diffOf('src/new.ts')?.rename).toEqual({ oldPath: 'src/old.ts' });

    await loadDiff(file({ path: 'plain.ts', unstaged: 'M' }));
    expect(diffOf('plain.ts')?.rename).toBeNull();
  });

  test('同一个路径两次请求重叠时后发的赢——先发后到不会盖掉新补丁', async () => {
    const slow: DiffPayload = { kind: 'text', patch: 'stale\n', full: false };
    const fast: DiffPayload = { kind: 'text', patch: 'fresh\n', full: false };
    stubSlowThenFast(slow, fast);

    await Promise.all([
      loadDiff(file({ path: 'a.txt', unstaged: 'M' })),
      loadDiff(file({ path: 'a.txt', unstaged: 'M' })),
    ]);
    expect(diffOf('a.txt')).toEqual({
      status: 'ready',
      rename: null,
      options: OFF,
      payload: fast,
    });
  });

  test('两个不同路径的请求各落各的槽，互不顶掉', async () => {
    const slow: DiffPayload = { kind: 'text', patch: 'a\n', full: false };
    const fast: DiffPayload = { kind: 'text', patch: 'b\n', full: false };
    stubSlowThenFast(slow, fast);

    await Promise.all([
      loadDiff(file({ path: 'a.txt', unstaged: 'M' })),
      loadDiff(file({ path: 'b.txt', unstaged: 'M' })),
    ]);
    expect(diffOf('a.txt')).toEqual({
      status: 'ready',
      rename: null,
      options: OFF,
      payload: slow,
    });
    expect(diffOf('b.txt')).toEqual({
      status: 'ready',
      rename: null,
      options: OFF,
      payload: fast,
    });
  });

  test('一个文件取不到 diff 时不动整页的错误横幅', async () => {
    stubJson({ error: { code: 'not-found', message: '文件不在了' } }, 400);

    await loadDiff(file({ path: 'gone.txt', unstaged: 'D' }));
    expect(diffOf('gone.txt')).toEqual({
      status: 'error',
      rename: null,
      message: '文件不在了',
    });
    expect(loadError.value).toBeNull();
  });

  test('请求发出前就进 loading 态，且带的是这个文件的 path', async () => {
    stubJson(text);
    const pending = loadDiff(file({ path: 'new.txt', unstaged: 'M' }));
    expect(diffOf('new.txt')).toEqual({ status: 'loading', rename: null, options: OFF });
    await pending;
  });

  test('同一个文件重新取时不回退到 loading——否则每次刷新都把画好的 diff 拆掉重画', async () => {
    diffStates.value = new Map([
      ['a.txt', { status: 'ready', rename: null, payload: text, options: OFF }],
    ]);
    const fresh: DiffPayload = { kind: 'text', patch: 'updated\n', full: false };
    stubJson(fresh);

    const pending = loadDiff(file({ path: 'a.txt', unstaged: 'M' }));
    expect(diffOf('a.txt')).toEqual({
      status: 'ready',
      rename: null,
      options: OFF,
      payload: text,
    });
    await pending;
    expect(diffOf('a.txt')).toEqual({
      status: 'ready',
      rename: null,
      options: OFF,
      payload: fresh,
    });
  });
});

describe('selectFile / openFile（预览与固定）', () => {
  const text: DiffPayload = { kind: 'text', patch: 'x\n', full: false };

  beforeEach(() => {
    resetEditors();
    loadError.value = null;
  });

  test('selectFile 开一个预览 diff tab、激活它并拉 diff——组件不必知道这是三件事', async () => {
    const calls = stubJson(text);
    selectFile(file({ path: 'src/new.ts', oldPath: 'src/old.ts', staged: 'R' }));

    expect(editors.value).toEqual([{ kind: 'diff', path: 'src/new.ts', pinned: false }]);
    expect(activeEditorPath.value).toBe('src/new.ts');
    await vi.waitFor(() => expect(diffStates.value.get('src/new.ts')?.status).toBe('ready'));
    expect(query(calls[0] as string).get('oldPath')).toBe('src/old.ts');
  });

  test('同一个文件点几次只有一个 tab；固定之后再点仍是固定', async () => {
    stubJson(text);
    selectFile(file({ path: 'a.ts', unstaged: 'M' }));
    pinEditor('diff:a.ts');
    selectFile(file({ path: 'a.ts', unstaged: 'M' }));
    expect(editors.value).toEqual([{ kind: 'diff', path: 'a.ts', pinned: true }]);
    await vi.waitFor(() => expect(diffStates.value.get('a.ts')?.status).toBe('ready'));
  });

  test('再单击别的文件顶掉预览 tab，被顶掉那份的缓存与在途结果一起作废', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('path=a.ts')) await gate;
        return new Response(JSON.stringify(text), { status: 200 });
      }),
    );
    selectFile(file({ path: 'a.ts', unstaged: 'M' }));
    selectFile(file({ path: 'b.ts', unstaged: 'M' }));
    expect(tabs()).toEqual(['diff:b.ts']);
    expect(diffStates.value.has('a.ts')).toBe(false);

    release();
    await vi.waitFor(() => expect(diffStates.value.get('b.ts')?.status).toBe('ready'));
    expect(diffStates.value.has('a.ts')).toBe(false);
  });

  test('openFile 开一个预览 file tab 并取内容', async () => {
    const calls = stubJson({ kind: 'text', content: 'hello\n' } satisfies FilePayload);
    openFile('src/app.ts');
    expect(editors.value).toEqual([{ kind: 'file', path: 'src/app.ts', pinned: false }]);
    expect(activeEditorPath.value).toBe('src/app.ts');
    await vi.waitFor(() => expect(fileStates.value.get('src/app.ts')?.status).toBe('ready'));
    expect(query(calls[0] as string).get('path')).toBe('src/app.ts');
  });

  test('同一路径从两边点开是两个 tab', async () => {
    stubJson({ kind: 'text', content: '' } satisfies FilePayload);
    selectFile(file({ path: 'a.ts', unstaged: 'M' }));
    pinEditor('diff:a.ts');
    openFile('a.ts');
    expect(tabs()).toEqual(['diff:a.ts', 'file:a.ts']);
  });

  test('取不到时错误落在右侧自己的位置上，不写进那条全局错误条', async () => {
    stubJson({ error: { code: 'not-found', message: 'file no longer exists' } }, 404);

    openFile('gone.ts');
    await vi.waitFor(() => expect(fileStates.value.get('gone.ts')?.status).toBe('error'));
    expect(loadError.value).toBeNull();
  });

  test('同一个文件重新取时不回退 loading——一回退高亮好的 DOM 连同滚动位置一起没了', async () => {
    stubJson({ kind: 'text', content: 'a\n' } satisfies FilePayload);
    openFile('a.ts');
    await vi.waitFor(() => expect(fileStates.value.get('a.ts')?.status).toBe('ready'));

    const seen: string[] = [];
    const stop = effect(() => {
      const state = fileStates.value.get('a.ts');
      if (state !== undefined) seen.push(state.status);
    });
    openFile('a.ts');
    await vi.waitFor(() => expect(fileStates.value.get('a.ts')?.status).toBe('ready'));
    stop();
    expect(seen).not.toContain('loading');
  });
});

describe('activateEditor / closeEditor', () => {
  const text: DiffPayload = { kind: 'text', patch: 'x\n', full: false };
  const stateWith = (files: FileEntry[]): RepoState => ({
    repoName: 'demo',
    branch: { head: 'main', detached: false, upstream: null },
    files,
    watch: { mode: 'native', tier: 'A' },
  });

  beforeEach(() => {
    resetEditors();
    loadError.value = null;
    repoState.value = stateWith([
      file({ path: 'a.ts', unstaged: 'M' }),
      file({ path: 'b.ts', oldPath: 'b0.ts', staged: 'R' }),
    ]);
  });

  test('切到一个后台 diff tab 时重取它，条目从新列表里拿（oldPath 跟着）', async () => {
    openPinned('diff', 'a.ts');
    openPinned('diff', 'b.ts');
    openPinned('diff', 'a.ts');
    diffStates.value = new Map([
      ['b.ts', { status: 'ready', rename: null, payload: text, options: OFF }],
    ]);
    const calls = stubJson({ kind: 'text', patch: 'fresh\n', full: false } satisfies DiffPayload);

    activateEditor('diff:b.ts');
    expect(activeEditorKey.value).toBe('diff:b.ts');
    expect(diffStates.value.get('b.ts')?.status).toBe('ready');
    await vi.waitFor(() => expect(count(calls, '/api/diff')).toBe(1));
    expect(diffQuery(calls)?.get('oldPath')).toBe('b0.ts');
  });

  test('切到一个后台 file tab 时重取它', async () => {
    openPinned('file', 'a.ts');
    openPinned('diff', 'a.ts');
    const calls = stubJson({ kind: 'text', content: '' } satisfies FilePayload);
    activateEditor('file:a.ts');
    await vi.waitFor(() => expect(count(calls, '/api/file')).toBe(1));
  });

  test('键不在栏里时什么都不做', () => {
    openPinned('diff', 'a.ts');
    const calls = stubJson(text);
    activateEditor('diff:zzz');
    expect(activeEditorKey.value).toBe('diff:a.ts');
    expect(calls).toEqual([]);
  });

  test('关掉活动 tab：删缓存、邻居顶上并重取一次', async () => {
    openPinned('diff', 'a.ts');
    openPinned('diff', 'b.ts');
    openPinned('diff', 'a.ts');
    diffStates.value = new Map([
      ['a.ts', { status: 'ready', rename: null, payload: text, options: OFF }],
    ]);
    const calls = stubJson(text);

    closeEditor('diff:a.ts');
    expect(tabs()).toEqual(['diff:b.ts']);
    expect(activeEditorKey.value).toBe('diff:b.ts');
    expect(diffStates.value.has('a.ts')).toBe(false);
    await vi.waitFor(() => expect(count(calls, '/api/diff')).toBe(1));
    expect(diffQuery(calls)?.get('path')).toBe('b.ts');
  });

  test('关掉非活动 tab 一个请求都不发', () => {
    openPinned('diff', 'a.ts');
    openPinned('diff', 'b.ts');
    const calls = stubJson(text);
    closeEditor('diff:a.ts');
    expect(activeEditorKey.value).toBe('diff:b.ts');
    expect(calls).toEqual([]);
  });

  test('关掉之后，在途的那次请求不许把缓存写回来', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await gate;
        return new Response(JSON.stringify(text), { status: 200 });
      }),
    );
    openPinned('diff', 'a.ts');
    const inFlight = loadDiff(file({ path: 'a.ts', unstaged: 'M' }));
    expect(diffStates.value.get('a.ts')?.status).toBe('loading');
    closeEditor('diff:a.ts');
    expect(diffStates.value.has('a.ts')).toBe(false);

    release();
    await inFlight;
    expect(diffStates.value.has('a.ts')).toBe(false);
  });
});

describe('refresh（一次 SSE change 之后要重取什么）', () => {
  const text: DiffPayload = { kind: 'text', patch: 'old\n', full: false };
  const fresh: DiffPayload = { kind: 'text', patch: 'new\n', full: false };
  const ready = (path: string) =>
    [path, { status: 'ready', rename: null, payload: text, options: OFF }] as const;

  const stateWith = (files: FileEntry[]): RepoState => ({
    repoName: 'demo',
    branch: { head: 'main', detached: false, upstream: null },
    files,
    watch: { mode: 'native', tier: 'A' },
  });

  function stubEndpoints(state: RepoState, diff: DiffPayload, gate?: Promise<void>): string[] {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.startsWith('/api/state'))
          return new Response(JSON.stringify(state), { status: 200 });
        if (gate) await gate;
        return new Response(JSON.stringify(diff), { status: 200 });
      }),
    );
    return calls;
  }

  beforeEach(() => {
    resetEditors();
    repoState.value = null;
    loadError.value = null;
  });

  test('栏里没有 tab 时只重取列表', async () => {
    const calls = stubEndpoints(stateWith([file({ path: 'a.txt', unstaged: 'M' })]), fresh);

    await refresh();
    expect(calls).toEqual(['/api/state']);
    expect(diffStates.value.size).toBe(0);
  });

  test('活动的 diff tab 也重取——只刷列表的话右侧会停在旧补丁上', async () => {
    openPinned('diff', 'a.txt');
    diffStates.value = new Map([ready('a.txt')]);
    const calls = stubEndpoints(stateWith([file({ path: 'a.txt', unstaged: 'M' })]), fresh);

    await refresh();
    expect(count(calls, '/api/diff')).toBe(1);
    expect(diffStates.value.get('a.txt')).toEqual({
      status: 'ready',
      rename: null,
      options: OFF,
      payload: fresh,
    });
  });

  test('只重取活动那一个——后台 tab 不取，切过去时再取', async () => {
    openPinned('diff', 'a.txt');
    openPinned('diff', 'b.txt');
    openPinned('diff', 'c.txt');
    diffStates.value = new Map([ready('a.txt'), ready('b.txt'), ready('c.txt')]);
    const calls = stubEndpoints(
      stateWith([
        file({ path: 'a.txt', unstaged: 'M' }),
        file({ path: 'b.txt', unstaged: 'M' }),
        file({ path: 'c.txt', unstaged: 'M' }),
      ]),
      fresh,
    );

    await refresh();
    expect(count(calls, '/api/diff')).toBe(1);
    expect(diffQuery(calls)?.get('path')).toBe('c.txt');
    expect(tabs()).toEqual(['diff:a.txt', 'diff:b.txt', 'diff:c.txt']);
  });

  test('重取用的是新列表里的条目——oldPath 跟着变，不能拿旧条目去取', async () => {
    openPinned('diff', 'new.ts');
    diffStates.value = new Map([ready('new.ts')]);
    const calls = stubEndpoints(
      stateWith([file({ path: 'new.ts', oldPath: 'renamed-again.ts', staged: 'R' })]),
      fresh,
    );

    await refresh();
    expect(diffQuery(calls)?.get('oldPath')).toBe('renamed-again.ts');
  });

  test('活动 tab 的文件被改名了——跟着重命名走，不当成消失；预览仍是预览', async () => {
    openEditor('diff', 'old.ts');
    diffStates.value = new Map([ready('old.ts')]);
    const calls = stubEndpoints(
      stateWith([file({ path: 'new.ts', oldPath: 'old.ts', staged: 'R' })]),
      fresh,
    );

    await refresh();
    expect(diffQuery(calls)?.get('path')).toBe('new.ts');
    expect(diffQuery(calls)?.get('oldPath')).toBe('old.ts');
    expect(editors.value).toEqual([{ kind: 'diff', path: 'new.ts', pinned: false }]);
    expect(activeEditorKey.value).toBe('diff:new.ts');
    expect(diffStates.value.has('old.ts')).toBe(false);
    expect(diffStates.value.get('new.ts')).toEqual({
      status: 'ready',
      rename: { oldPath: 'old.ts' },
      options: OFF,
      payload: fresh,
    });
  });

  test('后台 tab 被改名也跟着走，但不重取', async () => {
    openPinned('diff', 'old.ts');
    openPinned('diff', 'keep.ts');
    diffStates.value = new Map([ready('old.ts'), ready('keep.ts')]);
    const calls = stubEndpoints(
      stateWith([
        file({ path: 'new.ts', oldPath: 'old.ts', staged: 'R' }),
        file({ path: 'keep.ts', unstaged: 'M' }),
      ]),
      fresh,
    );

    await refresh();
    expect(tabs()).toEqual(['diff:new.ts', 'diff:keep.ts']);
    expect(count(calls, '/api/diff')).toBe(1);
    expect(diffQuery(calls)?.get('path')).toBe('keep.ts');
    expect(diffStates.value.has('old.ts')).toBe(false);
  });

  test('改名撞上已经开着的 tab 时并入它', async () => {
    openPinned('diff', 'b.ts');
    openEditor('diff', 'a.ts');
    stubEndpoints(stateWith([file({ path: 'b.ts', oldPath: 'a.ts', staged: 'R' })]), fresh);

    await refresh();
    expect(tabs()).toEqual(['diff:b.ts']);
    expect(activeEditorKey.value).toBe('diff:b.ts');
  });

  test('活动 tab 的文件从列表里消失了——关掉它、不去取，邻居顶上并只取一次', async () => {
    openPinned('diff', 'gone.txt');
    openPinned('diff', 'other.txt');
    openPinned('diff', 'gone.txt');
    diffStates.value = new Map([ready('gone.txt'), ready('other.txt')]);
    const calls = stubEndpoints(stateWith([file({ path: 'other.txt', unstaged: 'M' })]), fresh);

    await refresh();
    expect(tabs()).toEqual(['diff:other.txt']);
    expect(activeEditorKey.value).toBe('diff:other.txt');
    expect(diffStates.value.has('gone.txt')).toBe(false);
    expect(count(calls, '/api/diff')).toBe(1);
    expect(diffQuery(calls)?.get('path')).toBe('other.txt');
  });

  test('最后一个 tab 消失后栏空了，一个 diff 都不取', async () => {
    openPinned('diff', 'gone.txt');
    diffStates.value = new Map([ready('gone.txt')]);
    const calls = stubEndpoints(stateWith([file({ path: 'other.txt', unstaged: 'M' })]), fresh);

    await refresh();
    expect(calls).toEqual(['/api/state']);
    expect(editors.value).toEqual([]);
    expect(activeEditorKey.value).toBeNull();
  });

  test('后台 tab 的文件消失了也要关掉——只看活动 tab 时它会一直挂着一份不再刷新的补丁', async () => {
    openPinned('diff', 'gone.txt');
    openPinned('diff', 'a.txt');
    diffStates.value = new Map([ready('gone.txt'), ready('a.txt')]);
    const calls = stubEndpoints(stateWith([file({ path: 'a.txt', unstaged: 'M' })]), fresh);

    await refresh();
    expect(tabs()).toEqual(['diff:a.txt']);
    expect(diffStates.value.has('gone.txt')).toBe(false);
    expect(count(calls, '/api/diff')).toBe(1);
  });

  test('file tab 不在变更列表里也留着——目录树列的是整棵仓库', async () => {
    openPinned('file', 'untouched.ts');
    fileStates.value = new Map([
      ['untouched.ts', { status: 'ready', payload: { kind: 'binary' } }],
    ]);
    stubEndpoints(stateWith([]), fresh);

    await refresh();
    expect(tabs()).toEqual(['file:untouched.ts']);
  });

  test('关掉之后，在途的那次取 diff 不许把缓存写回来', async () => {
    let releaseDiff!: () => void;
    const pending = new Promise<void>((resolve) => {
      releaseDiff = resolve;
    });
    stubEndpoints(stateWith([file({ path: 'other.txt', unstaged: 'M' })]), fresh, pending);

    openPinned('diff', 'gone.txt');
    const inFlight = loadDiff(file({ path: 'gone.txt', unstaged: 'M' }));
    expect(diffStates.value.get('gone.txt')?.status).toBe('loading');
    await refresh();
    expect(diffStates.value.has('gone.txt')).toBe(false);

    releaseDiff();
    await inFlight;
    expect(diffStates.value.has('gone.txt')).toBe(false);
  });

  test('列表取不到时不动 tab 也不取 diff——手上那份列表已经是过期的了', async () => {
    repoState.value = stateWith([file({ path: 'a.txt', oldPath: 'stale.txt', staged: 'R' })]);
    openPinned('diff', 'a.txt');
    diffStates.value = new Map([ready('a.txt')]);
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        return new Response('boom', { status: 500 });
      }),
    );

    await refresh();
    expect(calls).toEqual(['/api/state']);
    expect(loadError.value).toBe('Request failed (HTTP 500).');
    expect(tabs()).toEqual(['diff:a.txt']);
    expect(diffStates.value.get('a.txt')).toEqual({
      status: 'ready',
      rename: null,
      options: OFF,
      payload: text,
    });
  });
});

const emptyState: RepoState = {
  repoName: 'demo',
  branch: { head: 'main', detached: false, upstream: null },
  files: [],
  watch: { mode: 'native', tier: 'A' },
};

describe('refresh 对树与文件视图那一半', () => {
  const treeCalls = (calls: readonly string[]) =>
    calls.filter((url) => url.startsWith('/api/tree')).map((url) => query(url).get('path'));

  beforeEach(() => {
    resetEditors();
    treeCache.value = new Map();
    expandedDirs.value = new Set();
    repoState.value = null;
    loadError.value = null;
    activeTab.value = 'changes';
  });

  test('不看 Files 那一档时一次 `/api/tree` 都不发——看不见的面板不付钱', async () => {
    treeCache.value = new Map([[ROOT, []]]);
    const calls = stubJson(emptyState);
    await refresh();
    expect(treeCalls(calls)).toEqual([]);
  });

  test('看着 Files 时才重取，且只取「根 + 展开着的、且真的取过的」那几层', async () => {
    activeTab.value = 'files';
    treeCache.value = new Map([
      [ROOT, []],
      ['src', []],
      ['docs', []],
    ]);
    expandedDirs.value = new Set(['src']);
    const calls = stubJson(emptyState);

    await refresh();
    expect(treeCalls(calls).sort()).toEqual(['', 'src']);
  });

  test('重叠的刷新不被丢弃，且后发的那份说了算', async () => {
    stubSlowThenFast(
      { path: ROOT, entries: [{ name: 'old.ts', path: 'old.ts', kind: 'file', ignored: false }] },
      { path: ROOT, entries: [{ name: 'new.ts', path: 'new.ts', kind: 'file', ignored: false }] },
    );
    const slow = loadDir(ROOT, true);
    const fast = loadDir(ROOT, true);
    await Promise.all([slow, fast]);
    expect(treeCache.value.get(ROOT)?.map((item) => item.name)).toEqual(['new.ts']);
  });

  test('活动的是 diff tab 时不重取后台那份全文——最多 5MB 的往返，而它此刻不在屏幕上', async () => {
    openPinned('file', 'a.ts');
    openPinned('diff', 'b.ts');
    fileStates.value = new Map([
      ['a.ts', { status: 'ready', payload: { kind: 'text', content: 'old' } }],
    ]);
    const calls = stubJson({ ...emptyState, files: [file({ path: 'b.ts', unstaged: 'M' })] });

    await refresh();
    expect(calls.some((url) => url.startsWith('/api/file'))).toBe(false);
  });

  test('活动的就是那份全文时才重取——内容变了而树没变是最常见的形态', async () => {
    openPinned('file', 'a.ts');
    fileStates.value = new Map([
      ['a.ts', { status: 'ready', payload: { kind: 'text', content: 'old' } }],
    ]);
    const calls = stubJson(emptyState);

    await refresh();
    await vi.waitFor(() => expect(count(calls, '/api/file')).toBe(1));
  });

  test('活动的 diff tab 被关掉、顶上来的是 file tab 时补取那份全文，且只取一次', async () => {
    openPinned('file', 'a.ts');
    openPinned('diff', 'gone.ts');
    const calls = stubJson(emptyState);

    await refresh();
    expect(activeEditorKey.value).toBe('file:a.ts');
    await vi.waitFor(() => expect(count(calls, '/api/file')).toBe(1));
  });
});

describe('分屏（两组编辑器）的取数', () => {
  const text: DiffPayload = { kind: 'text', patch: 'old\n', full: false };
  const fresh: DiffPayload = { kind: 'text', patch: 'new\n', full: false };
  const ready = (path: string) =>
    [path, { status: 'ready', rename: null, payload: text, options: OFF }] as const;

  function stubEndpoints(files: FileEntry[]): string[] {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        const payload = url.startsWith('/api/state')
          ? {
              repoName: 'demo',
              branch: { head: 'main', detached: false, upstream: null },
              files,
              watch: { mode: 'native', tier: 'A' },
            }
          : fresh;
        return new Response(JSON.stringify(payload), { status: 200 });
      }),
    );
    return calls;
  }

  function splitAB(): [EditorGroup, EditorGroup] {
    openPinned('diff', 'a.txt');
    openPinned('diff', 'b.txt');
    diffStates.value = new Map([ready('a.txt'), ready('b.txt')]);
    const left = activeGroup.value;
    splitEditorTo(left, 'diff:b.txt', 'right');
    const right = groups.value[1];
    if (right === undefined) throw new Error('没分出来');
    return [left, right];
  }

  beforeEach(() => {
    resetEditors();
    repoState.value = null;
  });

  test('SSE 之后两组看得见的 tab 都重取——只取焦点组那个时另一组停在旧补丁上', async () => {
    const files = [file({ path: 'a.txt', unstaged: 'M' }), file({ path: 'b.txt', unstaged: 'M' })];
    stubEndpoints(files);
    splitAB();
    const calls = stubEndpoints(files);
    await refresh();
    expect(calls.filter((c) => c.startsWith('/api/diff')).sort()).toEqual([
      '/api/diff?path=a.txt',
      '/api/diff?path=b.txt',
    ]);
  });

  test('两组开着同一个 diff 时 SSE 只取一趟', async () => {
    const files = [file({ path: 'a.txt', unstaged: 'M' }), file({ path: 'b.txt', unstaged: 'M' })];
    stubEndpoints(files);
    const [left] = splitAB();
    focusEditor('diff:a.txt', left);
    openPinned('diff', 'b.txt');
    const calls = stubEndpoints(files);
    await refresh();
    expect(count(calls, '/api/diff')).toBe(1);
  });

  test('另一组还开着同键时，关掉一份不删缓存', () => {
    stubEndpoints([]);
    const [left, right] = splitAB();
    focusEditor('diff:a.txt', right);
    openPinned('diff', 'a.txt');
    closeEditor('diff:a.txt', right);
    expect(diffStates.value.has('a.txt')).toBe(true);
    closeEditor('diff:a.txt', left);
    expect(diffStates.value.has('a.txt')).toBe(false);
  });

  test('收编在两组里都关掉消失的 diff，两份都关完才忘掉缓存', async () => {
    stubEndpoints([]);
    const [left] = splitAB();
    focusEditor('diff:a.txt', left);
    openPinned('diff', 'b.txt');
    stubEndpoints([file({ path: 'a.txt', unstaged: 'M' })]);
    await refresh();
    expect(groups.value).toEqual([left]);
    expect(editors.value.map(keyOf)).toEqual(['diff:a.txt']);
    expect(diffStates.value.has('b.txt')).toBe(false);
  });

  test('拖到另一组：源组顶上来的邻居要取，拖走的若本来就看得见则不再取', () => {
    stubEndpoints([
      file({ path: 'a.txt', unstaged: 'M' }),
      file({ path: 'b.txt', unstaged: 'M' }),
      file({ path: 'c.txt', unstaged: 'M' }),
    ]);
    repoState.value = {
      repoName: 'demo',
      branch: { head: 'main', detached: false, upstream: null },
      files: [
        file({ path: 'a.txt', unstaged: 'M' }),
        file({ path: 'b.txt', unstaged: 'M' }),
        file({ path: 'c.txt', unstaged: 'M' }),
      ],
      watch: { mode: 'native', tier: 'A' },
    };
    const [left, right] = splitAB();
    focusEditor('diff:a.txt', left);
    openPinned('diff', 'c.txt');
    const calls = stubEndpoints(repoState.value.files);
    moveEditorTo(left, 'diff:c.txt', right);
    expect(calls).toEqual(['/api/diff?path=a.txt']);
    expect(activeEditorKey.value).toBe('diff:c.txt');
  });
});

describe('file tab 的改动标记', () => {
  const content: FilePayload = { kind: 'text', content: 'a\nB\nc\n' };
  const patch =
    'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n';

  function stubEndpoints(
    files: FileEntry[],
    diff: DiffPayload = { kind: 'text', patch, full: false },
  ) {
    return stubJsonBy((url) => {
      if (url.pathname === '/api/file') return { payload: content };
      if (url.pathname === '/api/diff') return { payload: diff };
      return { payload: { ...emptyState, files } };
    });
  }

  function openWith(files: FileEntry[], diff?: DiffPayload): string[] {
    repoState.value = { ...emptyState, files };
    const calls = stubEndpoints(files, diff);
    openFile('a.ts', { pinned: true });
    return calls;
  }

  beforeEach(() => {
    resetEditors();
    loadError.value = null;
    activeTab.value = 'changes';
  });

  test('文件在变更列表里时随全文一起取补丁，oldPath 跟着那一行', async () => {
    const calls = openWith([file({ path: 'a.ts', oldPath: 'a0.ts', staged: 'R' })]);
    await vi.waitFor(() =>
      expect(fileMarkStates.value.get('a.ts')).toEqual([{ kind: 'modified', line: 2, count: 1 }]),
    );
    expect(diffQuery(calls)?.get('oldPath')).toBe('a0.ts');
  });

  test('不在变更列表里的文件一趟 `/api/diff` 都不发', async () => {
    const calls = openWith([]);
    await vi.waitFor(() => expect(fileStates.value.get('a.ts')?.status).toBe('ready'));
    expect(count(calls, '/api/diff')).toBe(0);
    expect(fileMarkStates.value.has('a.ts')).toBe(false);
  });

  test.each([
    ['未跟踪（U）', file({ path: 'a.ts', kind: 'untracked', unstaged: '?' })],
    ['新建后暂存（A）', file({ path: 'a.ts', staged: 'A' })],
    ['暂存后又改过（AM）', file({ path: 'a.ts', staged: 'A', unstaged: 'M' })],
    ['intent-to-add（.A）', file({ path: 'a.ts', unstaged: 'A' })],
    ['冲突里对方新建（UA）', file({ path: 'a.ts', staged: 'U', unstaged: 'A', conflicted: true })],
    ['冲突里我方删了（DU）', file({ path: 'a.ts', staged: 'D', unstaged: 'U', conflicted: true })],
  ])('HEAD 里没有的文件不标、也不发 `/api/diff`——%s，照 VS Code', async (_, entry) => {
    const calls = openWith([entry]);
    await vi.waitFor(() => expect(fileStates.value.get('a.ts')?.status).toBe('ready'));
    expect(count(calls, '/api/diff')).toBe(0);
    expect(fileMarkStates.value.has('a.ts')).toBe(false);
  });

  test('冲突里我方新建（AA）HEAD 里有它，照常标——X 位是我方，不按字面读成「新增」', async () => {
    const calls = openWith([file({ path: 'a.ts', staged: 'A', unstaged: 'A', conflicted: true })]);
    await vi.waitFor(() => expect(fileMarkStates.value.has('a.ts')).toBe(true));
    expect(count(calls, '/api/diff')).toBe(1);
  });

  test('补丁不是文本（过大、二进制）时不画标记', async () => {
    const calls = openWith([file({ path: 'a.ts', unstaged: 'M' })], { kind: 'binary' });
    await vi.waitFor(() => expect(count(calls, '/api/diff')).toBe(1));
    await vi.waitFor(() => expect(fileStates.value.get('a.ts')?.status).toBe('ready'));
    expect(fileMarkStates.value.has('a.ts')).toBe(false);
  });

  test('SSE 之后文件已不在列表里（撤销回干净）时标记清掉', async () => {
    openWith([file({ path: 'a.ts', unstaged: 'M' })]);
    await vi.waitFor(() => expect(fileMarkStates.value.has('a.ts')).toBe(true));

    const calls = stubEndpoints([]);
    await refresh();
    expect(fileMarkStates.value.has('a.ts')).toBe(false);
    expect(count(calls, '/api/diff')).toBe(0);
  });

  test('SSE 之后仍有改动时按新列表重取', async () => {
    openWith([]);
    await vi.waitFor(() => expect(fileStates.value.get('a.ts')?.status).toBe('ready'));

    const calls = stubEndpoints([file({ path: 'a.ts', unstaged: 'M' })]);
    await refresh();
    expect(count(calls, '/api/diff')).toBe(1);
    expect(fileMarkStates.value.get('a.ts')).toEqual([{ kind: 'modified', line: 2, count: 1 }]);
  });

  test.each(['关闭', '替换'] as const)(
    '等新列表时%s最后一个全文标签，不再取回标记',
    async (action) => {
      repoState.value = emptyState;
      const calls = stubEndpoints([file({ path: 'a.ts', unstaged: 'M' })]);
      openFile('a.ts');
      const pending = refresh();
      if (action === '关闭') closeEditor('file:a.ts');
      else openFile('b.ts');
      await pending;
      expect(count(calls, '/api/diff')).toBe(0);
      expect(fileMarkStates.value.has('a.ts')).toBe(false);
    },
  );

  test('等新列表时关闭分屏中的一份，另一组仍显示该文件时只取一次标记', async () => {
    openWith([]);
    splitActiveEditor();
    const calls = stubEndpoints([file({ path: 'a.ts', unstaged: 'M' })]);
    const pending = refresh();
    closeEditor('file:a.ts');
    await pending;
    expect(count(calls, '/api/diff')).toBe(1);
    expect(fileMarkStates.value.get('a.ts')).toEqual([{ kind: 'modified', line: 2, count: 1 }]);
  });

  test('关掉 tab 时标记与全文一起忘掉', async () => {
    openWith([file({ path: 'a.ts', unstaged: 'M' })]);
    await vi.waitFor(() => expect(fileMarkStates.value.has('a.ts')).toBe(true));
    closeEditor('file:a.ts');
    expect(fileMarkStates.value.has('a.ts')).toBe(false);
  });
});
