import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry, TreeEntry } from '../../../src/server/shared/protocol';
import { FileTree } from '../../../src/web/components/FileTree';
import {
  INDENT_GUIDE,
  REVEAL,
  ROW_BASE,
  ROW_GROUP,
  TREE_SCOPE,
} from '../../../src/web/components/tree-row';
import { activeEditorKey, editors } from '../../../src/web/state/editors';
import { setIn } from '../../../src/web/state/immutable';
import { repoState } from '../../../src/web/state/store';
import {
  collapseAll,
  expandedDirs,
  ROOT,
  toggleDir,
  treeCache,
  treeErrors,
} from '../../../src/web/state/tree';
import {
  actionOf,
  expectEdgeAnchored,
  expectGuideUnder,
  expectPlaceholderRow,
  file,
  groupOf,
  openPinned,
  resetEditors,
  spacerIn,
  stubClipboard,
  stubJsonBy,
  waitFor,
} from './helpers';

const entry = (partial: Partial<TreeEntry> & { name: string }): TreeEntry => ({
  path: partial.name,
  kind: 'file',
  ignored: false,
  ...partial,
});

let container: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  treeCache.value = new Map();
  treeErrors.value = new Map();
  expandedDirs.value = new Set();
  resetEditors();
  repoState.value = null;
  vi.stubGlobal('fetch', vi.fn());
  render(<FileTree />, container);
});

afterEach(() => {
  render(null, container);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function nameOf(text: string): HTMLSpanElement {
  const found = [...container.querySelectorAll<HTMLSpanElement>('button .truncate')].find(
    (span) => span.textContent === text,
  );
  if (!found) throw new Error(`没有画出名为 ${text} 的行`);
  return found;
}

function rowOf(text: string): HTMLButtonElement {
  const row = nameOf(text).closest('button');
  if (!row) throw new Error(`${text} 那一段不在任何一行里`);
  return row;
}

const badgeOf = (text: string) => rowOf(text).querySelector<HTMLSpanElement>('.ml-auto');

function withFiles(files: FileEntry[]) {
  repoState.value = {
    repoName: 'demo',
    branch: { head: 'main', detached: false, upstream: null },
    watch: { mode: 'native', tier: 'A' },
    files,
  };
}

describe('FileTree', () => {
  it('还没取到那一层时说 Loading…，取不到时把原因写在这一层里', async () => {
    expect(container.textContent).toContain('Loading…');

    treeErrors.value = new Map([[ROOT, 'Request failed (HTTP 500).']]);
    await waitFor(() => expect(container.textContent).toContain('Request failed (HTTP 500).'));
  });

  it('层内占位按文件行的骨架画：行首等宽占位、单行截断、全文进 title', async () => {
    const message = 'Request failed (HTTP 500).';
    treeErrors.value = new Map([[ROOT, message]]);
    await waitFor(() => expect(container.textContent).toContain(message));
    expectPlaceholderRow(container, message);
  });

  it('手上已经有这一层时，刷新失败不把它换成一行红字', async () => {
    treeCache.value = new Map([[ROOT, [entry({ name: 'a.ts' })]]]);
    await waitFor(() => expect(container.textContent).toContain('a.ts'));

    treeErrors.value = new Map([[ROOT, 'Request failed (HTTP 500).']]);
    await waitFor(() => expect(container.textContent).toContain('a.ts'));
    expect(container.textContent).not.toContain('Request failed');
  });

  it('被忽略的行灰显，可见的不灰', async () => {
    treeCache.value = new Map([
      [
        ROOT,
        [
          entry({ name: 'node_modules', kind: 'directory', ignored: true }),
          entry({ name: 'README.md' }),
        ],
      ],
    ]);
    await waitFor(() => expect(container.textContent).toContain('README.md'));

    expect(rowOf('node_modules').className).toContain('opacity-60');
    expect(rowOf('README.md').className).not.toContain('opacity-60');
  });

  it('状态染色取自变更列表那张表，且冲突优先', async () => {
    treeCache.value = new Map([
      [ROOT, [entry({ name: 'a.ts' }), entry({ name: 'b.ts' }), entry({ name: 'c.ts' })]],
    ]);
    withFiles([
      file({ path: 'a.ts', unstaged: 'M' }),
      file({ path: 'b.ts', staged: 'D', unstaged: 'D', conflicted: true }),
    ]);
    await waitFor(() => expect(container.textContent).toContain('c.ts'));

    expect(nameOf('a.ts').className).toContain('text-git-modified');
    expect(nameOf('b.ts').className).toContain('text-git-conflicting');
    expect(nameOf('c.ts').className).toBe('min-w-0 truncate');
  });

  it('文件行行尾印状态字母，没改动的不印', async () => {
    treeCache.value = new Map([[ROOT, [entry({ name: 'a.ts' }), entry({ name: 'c.ts' })]]]);
    withFiles([file({ path: 'a.ts', unstaged: 'M' })]);
    await waitFor(() => expect(badgeOf('a.ts')).not.toBeNull());

    const badge = badgeOf('a.ts');
    expect(badge?.textContent).toBe('M');
    expect(badge?.className).toContain('text-git-modified');
    expect(badge?.title).toBe('Modified');
    expect(badgeOf('c.ts')).toBeNull();
  });

  it('未跟踪印 U、冲突印 !', async () => {
    treeCache.value = new Map([[ROOT, [entry({ name: 'new.ts' }), entry({ name: 'both.ts' })]]]);
    withFiles([
      file({ path: 'new.ts', kind: 'untracked', unstaged: '?' }),
      file({ path: 'both.ts', staged: 'U', unstaged: 'U', conflicted: true }),
    ]);
    await waitFor(() => expect(badgeOf('new.ts')).not.toBeNull());

    expect(badgeOf('new.ts')?.textContent).toBe('U');
    expect(badgeOf('new.ts')?.title).toBe('Untracked');
    expect(badgeOf('both.ts')?.textContent).toBe('!');
    expect(badgeOf('both.ts')?.title).toBe('Conflict');
  });

  it('目录行按后代归并出颜色、行尾印圆点不印字母，冲突优先', async () => {
    treeCache.value = new Map([
      [
        ROOT,
        [
          entry({ name: 'src', kind: 'directory' }),
          entry({ name: 'lib', kind: 'directory' }),
          entry({ name: 'docs', kind: 'directory' }),
        ],
      ],
    ]);
    withFiles([
      file({ path: 'src/a.ts', unstaged: 'M' }),
      file({ path: 'src/deep/b.ts', staged: 'D', unstaged: 'D', conflicted: true }),
      file({ path: 'lib/new.ts', kind: 'untracked', unstaged: '?' }),
    ]);
    await waitFor(() => expect(badgeOf('src')).not.toBeNull());

    const dot = badgeOf('src');
    expect(nameOf('src').className).toContain('text-git-conflicting');
    expect(dot?.className).toContain('text-git-conflicting');
    expect(dot?.textContent).toBe('');
    expect(dot?.getAttribute('aria-label')).toBe('Contains changes');

    expect(nameOf('lib').className).toContain('text-git-untracked');
    expect(badgeOf('lib')?.className).toContain('text-git-untracked');

    expect(nameOf('docs').className).toBe('min-w-0 truncate');
    expect(badgeOf('docs')).toBeNull();
  });

  it('submodule 那一行按自己的路径取状态——它是目录，但改动不在后代上', async () => {
    treeCache.value = new Map([[ROOT, [entry({ name: 'vendor', kind: 'directory' })]]]);
    withFiles([file({ path: 'vendor', unstaged: 'M' })]);
    await waitFor(() => expect(badgeOf('vendor')).not.toBeNull());

    expect(nameOf('vendor').className).toContain('text-git-modified');
    expect(badgeOf('vendor')?.className).toContain('text-git-modified');
    expect(badgeOf('vendor')?.textContent).toBe('');
  });

  it('目录底下同时有 R 与 M 时颜色不随条目顺序变', async () => {
    treeCache.value = new Map([[ROOT, [entry({ name: 'src', kind: 'directory' })]]]);
    withFiles([
      file({ path: 'src/a.ts', staged: 'R', oldPath: 'src/z.ts' }),
      file({ path: 'src/b.ts', unstaged: 'M' }),
    ]);
    await waitFor(() => expect(badgeOf('src')).not.toBeNull());

    expect(badgeOf('src')?.className).toContain('text-git-modified');
  });

  it('展开的目录才画下一层，收起的不画', async () => {
    treeCache.value = new Map([
      [ROOT, [entry({ name: 'src', kind: 'directory' })]],
      ['src', [entry({ name: 'app.ts', path: 'src/app.ts' })]],
    ]);
    await waitFor(() => expect(container.textContent).toContain('src'));
    expect(container.textContent).not.toContain('app.ts');
    expect(rowOf('src').getAttribute('aria-expanded')).toBe('false');

    expandedDirs.value = new Set(['src']);
    await waitFor(() => expect(container.textContent).toContain('app.ts'));
    expect(rowOf('src').getAttribute('aria-expanded')).toBe('true');
  });

  it('再展开一个取过的目录会重取——收起期间它不在刷新范围里，缓存可能已经陈旧了', async () => {
    const fetchMock = vi.mocked(fetch);
    treeCache.value = new Map([
      [ROOT, [entry({ name: 'src', kind: 'directory' })]],
      ['src', [entry({ name: 'app.ts', path: 'src/app.ts' })]],
    ]);
    await waitFor(() => expect(container.textContent).toContain('src'));

    rowOf('src').click();
    await waitFor(() => expect(container.textContent).toContain('app.ts'));
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('path=src');
  });

  it('选中的文件高亮，判据是活动 tab 的路径——变更列表那侧点开的 diff tab 活动时也亮', async () => {
    treeCache.value = new Map([[ROOT, [entry({ name: 'a.ts' }), entry({ name: 'b.ts' })]]]);
    await waitFor(() => expect(container.textContent).toContain('a.ts'));
    expect(rowOf('a.ts').className).not.toContain('bg-list-active-selection-background');

    openPinned('diff', 'a.ts');
    await waitFor(() =>
      expect(rowOf('a.ts').className).toContain('bg-list-active-selection-background'),
    );
    expect(rowOf('b.ts').className).not.toContain('bg-list-active-selection-background');

    openPinned('file', 'b.ts');
    await waitFor(() =>
      expect(rowOf('b.ts').className).toContain('bg-list-active-selection-background'),
    );
    expect(rowOf('a.ts').className).not.toContain('bg-list-active-selection-background');
  });

  it('单击开一个预览 tab，双击把它固定；目录行双击什么都不开', async () => {
    treeCache.value = new Map([
      [ROOT, [entry({ name: 'src', kind: 'directory' }), entry({ name: 'a.ts' })]],
    ]);
    await waitFor(() => expect(container.textContent).toContain('a.ts'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"kind":"binary"}', { status: 200 })),
    );

    rowOf('a.ts').click();
    expect(editors.value).toEqual([{ kind: 'file', path: 'a.ts', pinned: false }]);
    rowOf('a.ts').click();
    rowOf('a.ts').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(editors.value).toEqual([{ kind: 'file', path: 'a.ts', pinned: true }]);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);

    rowOf('src').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(editors.value).toHaveLength(1);
  });

  it('整行挂完整路径——名字会被 320px 裁掉，路径在树上找不回来', async () => {
    treeCache.value = new Map([
      ['src', [entry({ name: 'app.ts', path: 'src/app.ts' })]],
      [ROOT, [entry({ name: 'src', kind: 'directory' })]],
    ]);
    expandedDirs.value = new Set(['src']);
    await waitFor(() => expect(container.textContent).toContain('app.ts'));
    expect(rowOf('app.ts').title).toBe('src/app.ts');
  });

  it('文件那一侧画等宽占位——少了它文件名会比同层的目录名往左挪一截', async () => {
    treeCache.value = new Map([
      [ROOT, [entry({ name: 'src', kind: 'directory' }), entry({ name: 'a.ts' })]],
    ]);
    await waitFor(() => expect(container.textContent).toContain('a.ts'));
    expect(rowOf('src').querySelector('svg')).not.toBeNull();
    expect(rowOf('a.ts').querySelector('svg')).toBeNull();
    expect(rowOf('a.ts').querySelector('span')?.className).toContain('w-3');
    expect(rowOf('a.ts').children[1]).toBe(nameOf('a.ts'));
  });

  it('行取 tree-row 那份 ROW_BASE——各写一份时切 tab 会跳', async () => {
    treeCache.value = new Map([[ROOT, [entry({ name: 'a.ts' })]]]);
    await waitFor(() => expect(container.textContent).toContain('a.ts'));
    expect(rowOf('a.ts').className).toContain(ROW_BASE);
  });
});

describe('缩进引导线', () => {
  it('展开的目录底下那层画线，对准它的三角中心；占位那一层也画；根层不画', async () => {
    treeCache.value = new Map([
      [ROOT, [entry({ name: 'src', kind: 'directory' })]],
      [
        'src',
        [
          entry({ name: 'web', path: 'src/web', kind: 'directory' }),
          entry({ name: 'a.ts', path: 'src/a.ts' }),
        ],
      ],
    ]);
    expandedDirs.value = new Set(['src', 'src/web']);
    await waitFor(() => expect(container.textContent).toContain('Loading…'));

    expect(rowOf('src').closest('ul')?.className).toBe('');
    expectGuideUnder(rowOf('src'));
    expectGuideUnder(rowOf('web'));
  });

  it('悬停才显形、触屏常显；线画在 ::after 上、不吃点击', () => {
    expect(ROW_GROUP.split(' ')).not.toContain(TREE_SCOPE);
    for (const cls of [
      'after:opacity-0',
      'group-hover/tree:after:opacity-100',
      'pointer-coarse:after:opacity-100',
      'after:pointer-events-none',
    ]) {
      expect(INDENT_GUIDE.split(' ')).toContain(cls);
    }
    expect(INDENT_GUIDE).toContain('after:left-[var(--guide-x,0)]');
    expect(INDENT_GUIDE).not.toMatch(/\bz-/);
  });
});

describe('FileTree 的 Copy path 行内动作', () => {
  const copyButtonOf = (text: string) => actionOf(rowOf(text), 'Copy path');

  it('文件行与目录行都有；group 是行按钮的父 div 而不是 <li>，目录行的 group 不含子层', async () => {
    treeCache.value = new Map([
      [ROOT, [entry({ name: 'src', kind: 'directory' }), entry({ name: 'a.ts' })]],
      ['src', [entry({ name: 'app.ts', path: 'src/app.ts' })]],
    ]);
    expandedDirs.value = new Set(['src']);
    await waitFor(() => expect(container.textContent).toContain('app.ts'));

    for (const text of ['a.ts', 'src']) {
      const button = copyButtonOf(text);
      expect(button?.title, text).toBe('Copy path');
      expect(rowOf(text).contains(button)).toBe(false);
      expect(groupOf(rowOf(text))).toBe(rowOf(text).parentElement);
      expect(groupOf(rowOf(text))?.className).toBe(ROW_GROUP);
      expect(rowOf(text).closest('li')?.classList.contains('group')).toBe(false);
      expect(rowOf(text).className).not.toContain('bg-list-hover-background');
    }
    expect(groupOf(rowOf('src'))?.contains(rowOf('app.ts'))).toBe(false);
  });

  it('占位与按钮外壳共用同一对显隐变体，占位一枚宽', async () => {
    treeCache.value = new Map([[ROOT, [entry({ name: 'a.ts' })]]]);
    await waitFor(() => expect(container.textContent).toContain('a.ts'));
    const shell = copyButtonOf('a.ts')?.parentElement;
    const spacer = spacerIn(rowOf('a.ts'));

    for (const node of [shell, spacer]) {
      expect(node?.className).toContain(REVEAL);
    }
    expect(spacer?.classList.contains('w-5')).toBe(true);
    expectEdgeAnchored(rowOf('a.ts'));
  });

  it('点它把仓库相对路径写进剪贴板，不开 tab 也不折叠目录', async () => {
    const writeText = stubClipboard();
    treeCache.value = new Map([
      [ROOT, [entry({ name: 'src', kind: 'directory' })]],
      ['src', [entry({ name: 'app.ts', path: 'src/app.ts' })]],
    ]);
    expandedDirs.value = new Set(['src']);
    await waitFor(() => expect(container.textContent).toContain('app.ts'));

    copyButtonOf('app.ts')?.click();
    expect(writeText).toHaveBeenCalledWith('src/app.ts');
    copyButtonOf('src')?.click();
    expect(writeText).toHaveBeenCalledWith('src');
    expect(editors.value).toEqual([]);
    expect(expandedDirs.value.has('src')).toBe(true);
  });
});

describe('collapseAll()', () => {
  const twoLevelsOpen = () => {
    treeCache.value = new Map([
      [ROOT, [entry({ name: 'src', kind: 'directory' })]],
      ['src', [entry({ name: 'web', kind: 'directory', path: 'src/web' })]],
      ['src/web', [entry({ name: 'App.tsx', path: 'src/web/App.tsx' })]],
    ]);
    expandedDirs.value = new Set(['src', 'src/web']);
  };

  it('一下把展开着的那几层全收起来，树回到只剩根那一层', async () => {
    twoLevelsOpen();
    await waitFor(() => expect(container.textContent).toContain('App.tsx'));

    collapseAll();
    await waitFor(() => expect(container.textContent).not.toContain('App.tsx'));
    expect(container.textContent).not.toContain('web');
    expect(container.textContent).toContain('src');
    expect(expandedDirs.value.size).toBe(0);
  });

  it('不清 treeCache——再展开时不该又空一拍', async () => {
    twoLevelsOpen();
    await waitFor(() => expect(container.textContent).toContain('App.tsx'));

    collapseAll();
    await waitFor(() => expect(container.textContent).not.toContain('App.tsx'));
    expect(treeCache.value.get('src')).toHaveLength(1);

    expandedDirs.value = new Set(['src']);
    await waitFor(() => expect(container.textContent).toContain('web'));
    expect(container.textContent).not.toContain('Loading…');
  });

  it('不动右侧选中态——折的是左栏在列什么，不是用户此刻在读什么', async () => {
    twoLevelsOpen();
    openPinned('file', 'src/web/App.tsx');
    await waitFor(() => expect(container.textContent).toContain('App.tsx'));

    collapseAll();
    await waitFor(() => expect(container.textContent).not.toContain('App.tsx'));
    expect(activeEditorKey.value).toBe('file:src/web/App.tsx');
  });
});

describe('跟随活动 tab', () => {
  const stubTree = (levels: Record<string, TreeEntry[] | null> = {}) => {
    const paths: string[] = [];
    stubJsonBy((url) => {
      const path = url.searchParams.get('path') ?? '';
      paths.push(path);
      return levels[path] === null
        ? { payload: { error: 'not-found', message: 'not found' }, status: 404 }
        : { payload: { path, entries: levels[path] ?? [] } };
    });
    return paths;
  };

  it('活动 tab 一变就把每一级祖先展开，各取一层；换到别的路径只补新的祖先', async () => {
    const paths = stubTree();
    openPinned('diff', 'src/web/a.ts');
    await waitFor(() => expect(expandedDirs.value).toEqual(new Set(['src', 'src/web'])));
    expect(paths).toEqual(['src', 'src/web']);

    openPinned('file', 'lib/x.ts');
    await waitFor(() => expect(expandedDirs.value).toEqual(new Set(['src', 'src/web', 'lib'])));
    expect(paths).toEqual(['src', 'src/web', 'lib']);
  });

  it('已经展开的祖先不重取——它本就在刷新范围里', async () => {
    const paths = stubTree();
    expandedDirs.value = new Set(['src']);
    openPinned('diff', 'src/web/a.ts');
    await waitFor(() => expect(expandedDirs.value.has('src/web')).toBe(true));
    expect(paths).toEqual(['src/web']);
  });

  it('根目录下的文件不引出请求', async () => {
    const paths = stubTree();
    openPinned('diff', 'README.md');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(expandedDirs.value.size).toBe(0);
    expect(paths).toEqual([]);
  });

  it('祖先目录已经不存在（整个目录被删）时展开态退回去，不留一个看不见的展开态', async () => {
    stubTree({ 'src/old': null });
    openPinned('diff', 'src/old/gone.ts');
    await waitFor(() => expect(expandedDirs.value).toEqual(new Set(['src'])));
    expect(treeErrors.value.has('src/old')).toBe(false);
  });

  it('用户手动收起与全部折叠都不会被顶回去——effect 只订阅活动 tab，不订阅展开态', async () => {
    stubTree();
    openPinned('diff', 'src/web/a.ts');
    await waitFor(() => expect(expandedDirs.value.has('src/web')).toBe(true));

    toggleDir('src/web');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(expandedDirs.value.has('src/web')).toBe(false);

    collapseAll();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(expandedDirs.value.size).toBe(0);
  });

  it('那一行挂上后滚进视野；刷新不重滚', async () => {
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    const paths = stubTree({
      src: [entry({ name: 'web', kind: 'directory', path: 'src/web' })],
      'src/web': [entry({ name: 'a.ts', path: 'src/web/a.ts' })],
    });
    openPinned('diff', 'src/web/a.ts');
    await waitFor(() => expect(paths).toEqual(['src', 'src/web']));
    expect(scrolled).not.toHaveBeenCalled();

    treeCache.value = setIn(treeCache.value, ROOT, [entry({ name: 'src', kind: 'directory' })]);
    await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
    expect(scrolled.mock.instances[0]).toBe(rowOf('a.ts'));
    expect(scrolled.mock.calls[0]?.[0]).toMatchObject({ block: 'nearest' });

    treeCache.value = setIn(treeCache.value, 'src/web', [
      entry({ name: 'a.ts', path: 'src/web/a.ts' }),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });
});
