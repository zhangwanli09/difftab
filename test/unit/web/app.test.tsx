import { render } from 'preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepoState } from '../../../src/server/shared/protocol';
import { App } from '../../../src/web/components/App';
import { TREE_SCOPE } from '../../../src/web/components/tree-row';
import { changeView } from '../../../src/web/state/change-tree';
import { DISCONNECTED, DISCONNECTED_NOTICE } from '../../../src/web/state/connection';
import {
  activeEditorKey,
  activeGroup,
  draggingEditor,
  editors,
  focusEditor,
  groups,
} from '../../../src/web/state/editors';
import { changesCollapsed, splitPercent } from '../../../src/web/state/sidebar';
import {
  activeTab,
  diffStates,
  fileStates,
  loadError,
  PATCH_DEFAULTS,
  repoState,
} from '../../../src/web/state/store';
import { PRODUCT_NAME } from '../../../src/web/state/title';
import { expandedDirs, ROOT, treeCache, treeErrors } from '../../../src/web/state/tree';
import {
  disconnect,
  hideHistory,
  openPinned,
  press,
  resetChangeTree,
  resetEditors,
  waitFor,
} from './helpers';

const stateWith = (repoName: string): RepoState => ({
  repoName,
  branch: { head: 'main', detached: false, upstream: null },
  files: [],
  watch: { mode: 'native', tier: 'A' },
});

let container: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  hideHistory();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  );
});

afterEach(() => {
  render(null, container);
  repoState.value = null;
  loadError.value = null;
  resetEditors();
  activeTab.value = 'changes';
  resetChangeTree();
  treeCache.value = new Map();
  treeErrors.value = new Map();
  expandedDirs.value = new Set();
  vi.unstubAllGlobals();
});

const header = () => container.querySelector('header');
const headerText = () => header()?.textContent?.trim();
const section = () => container.querySelector('section');
const group = () => section()?.firstElementChild;

function openBinaryDiff(path: string): void {
  openPinned('diff', path);
  diffStates.value = new Map([
    [path, { status: 'ready', rename: null, payload: { kind: 'binary' }, options: PATCH_DEFAULTS }],
  ]);
}

describe('左栏顶栏', () => {
  it('写的是项目名——不是产品名', () => {
    repoState.value = stateWith('my-app');
    render(<App />, container);
    expect(headerText()).toBe('my-app');
  });

  it('第一份 state 还没到时退回产品名——顶栏不空着一条边框', () => {
    render(<App />, container);
    expect(headerText()).toBe(PRODUCT_NAME);
  });

  it('根目录没有 basename 时同样退回产品名——不编一个占位名出来', () => {
    repoState.value = stateWith('');
    render(<App />, container);
    expect(headerText()).toBe(PRODUCT_NAME);
  });
});

describe('左栏错误条', () => {
  const alerts = () => [...container.querySelectorAll('[role="alert"]')];

  it('断线时只画一条，说的是进程停了、该回终端重跑', () => {
    repoState.value = stateWith('demo');
    loadError.value = DISCONNECTED;
    disconnect();
    render(<App />, container);
    expect(alerts().map((node) => node.textContent)).toEqual([DISCONNECTED_NOTICE]);
  });

  it('没断线时照旧显示 loadError', () => {
    repoState.value = stateWith('demo');
    loadError.value = 'forbidden';
    render(<App />, container);
    expect(alerts().map((node) => node.textContent)).toEqual(['forbidden']);
  });
});

describe('顶栏的形状', () => {
  it('项目名住在自己的 truncate span 里——truncate 挂在 flex 容器上是不起作用的', () => {
    repoState.value = stateWith('a-very-long-project-directory-name');
    render(<App />, container);

    const truncating = header()?.querySelector('.truncate');
    expect(truncating?.textContent).toBe('a-very-long-project-directory-name');
    expect(header()?.classList.contains('truncate')).toBe(false);
  });

  it('右端是 Go to File 与主题开关两枚按钮，各带无障碍名', () => {
    repoState.value = stateWith('my-app');
    render(<App />, container);

    const buttons = [...(header()?.querySelectorAll('button') ?? [])];
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Go to File',
      'Follow system',
    ]);
  });

  it('第一份 state 还没到时两枚按钮也在——它们不依赖仓库状态', () => {
    render(<App />, container);
    expect(header()?.querySelectorAll('button')).toHaveLength(2);
  });
});

const tabOf = (label: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll('[role="tab"]')].find(
    (node) => node.getAttribute('aria-label') === label,
  );
  if (!found) throw new Error(`没有画出 ${label} 这个 tab`);
  return found as HTMLButtonElement;
};

describe('侧栏那三个 tab', () => {
  it('只画图标，名字由 aria-label 给——掉了它这几个就是无名控件，而页面上看不出来', () => {
    render(<App />, container);
    const tabs = [...container.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
      'Changes',
      'Files',
      'Search',
    ]);
    expect(tabs.map((tab) => tab.textContent)).toEqual(['', '', '']);
    expect(tabs.every((tab) => tab.querySelector('svg') !== null)).toBe(true);
  });

  it('默认停在 Changes 上——工具存在的理由仍是「瞥一眼改了什么」', () => {
    render(<App />, container);
    expect(tabOf('Changes').getAttribute('aria-selected')).toBe('true');
    expect(tabOf('Files').getAttribute('aria-selected')).toBe('false');
  });

  it('列表区那一层带 text-sm/6——行高是容器的属性，不是每行各抄一遍', () => {
    repoState.value = stateWith('demo');
    render(<App />, container);
    expect(container.querySelector('nav')?.classList.contains('text-sm/6')).toBe(true);
  });

  it('列表区那一层带 TREE_SCOPE——引导线的悬停作用域', () => {
    repoState.value = stateWith('demo');
    render(<App />, container);
    expect(container.querySelector('nav')?.classList.contains(TREE_SCOPE)).toBe(true);
  });

  it('切到 Files 换的是左栏列什么', async () => {
    repoState.value = stateWith('demo');
    render(<App />, container);
    expect(container.querySelector('nav')?.textContent).toContain('History');

    tabOf('Files').click();
    await waitFor(() => expect(tabOf('Files').getAttribute('aria-selected')).toBe('true'));
    expect(container.querySelector('nav')?.textContent).toBe('Loading…');
  });

  it('**切 tab 不动右侧面板**——每瞄一眼目录树就丢掉正在读的 diff 是不能接受的', async () => {
    openBinaryDiff('src/app.ts');
    render(<App />, container);
    expect(section()?.textContent).toContain('Binary file');

    tabOf('Files').click();
    await waitFor(() => expect(tabOf('Files').getAttribute('aria-selected')).toBe('true'));
    expect(activeEditorKey.value).toBe('diff:src/app.ts');
    expect(section()?.textContent).toContain('Binary file');
  });

  it('右侧画哪一个由活动 tab 的 kind 定，与停在哪个侧栏 tab 上无关', async () => {
    openPinned('file', 'a.ts');
    fileStates.value = new Map([['a.ts', { status: 'ready', payload: { kind: 'binary' } }]]);
    render(<App />, container);
    await waitFor(() =>
      expect(section()?.textContent).toContain('Binary file — contents are not shown.'),
    );
    expect(tabOf('Changes').getAttribute('aria-selected')).toBe('true');
  });

  it('切回 Files 时把树刷一遍——不看那一档时 SSE 不重取它，回来就得补上', async () => {
    const fetchMock = vi.fn((_url: string) => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    treeCache.value = new Map([[ROOT, []]]);
    render(<App />, container);

    tabOf('Files').click();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/api/tree');
  });

  it('切到 Files 时取根那一趟与刷新那一趟不重复发', async () => {
    const fetchMock = vi.fn((_url: string) => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    treeCache.value = new Map([[ROOT, []]]);
    render(<App />, container);

    tabOf('Files').click();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/tree')),
    ).toHaveLength(1);
  });

  it('切到 Files 那一刻按活动 tab 的路径把祖先展开——树不可见时不跟随，切过来补上', async () => {
    render(<App />, container);
    openPinned('diff', 'src/web/a.ts');
    expect(expandedDirs.value.size).toBe(0);
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    expect(tabOf('Changes').getAttribute('aria-selected')).toBe('true');

    tabOf('Files').click();
    await waitFor(() => expect(expandedDirs.value).toEqual(new Set(['src', 'src/web'])));
  });

  it('状态条在两个 tab 下都留着——它说的是仓库怎么样，与左栏列什么无关', async () => {
    repoState.value = stateWith('demo');
    render(<App />, container);
    expect(container.querySelector('footer')?.textContent).toContain('main');

    tabOf('Files').click();
    await waitFor(() => expect(tabOf('Files').getAttribute('aria-selected')).toBe('true'));
    expect(container.querySelector('footer')?.textContent).toContain('main');
  });
});

describe('tab 行右端那枚「全部折叠」', () => {
  const collapseButton = () => container.querySelector('[aria-label="Collapse all"]');
  const tabList = () => container.querySelector('[role="tablist"]');

  const openFilesTab = async () => {
    render(<App />, container);
    tabOf('Files').click();
    await waitFor(() => expect(collapseButton()).not.toBeNull());
  };

  it('只在 Files 那一档画——Changes 档下它一个动作都放不了', async () => {
    render(<App />, container);
    expect(collapseButton()).toBeNull();

    tabOf('Files').click();
    await waitFor(() => expect(collapseButton()).not.toBeNull());
  });

  it('只画图标，名字由 aria-label 给——掉了它这就是一个无名控件，而页面上看不出来', async () => {
    await openFilesTab();
    expect((collapseButton() as HTMLButtonElement).title).toBe('Collapse all');
    expect(collapseButton()?.textContent).toBe('');
    expect(collapseButton()?.querySelector('svg')).not.toBeNull();
  });

  it('站在 tab 行里，但在 tablist 之外——躺进去读屏会把它报成第三个 tab', async () => {
    await openFilesTab();
    expect(tabList()?.contains(collapseButton())).toBe(false);
    expect(tabList()?.parentElement?.contains(collapseButton())).toBe(true);
  });

  it('右内边距与顶栏同一档——两枚都是 IconButton，于是图标落在同一条竖线上', async () => {
    await openFilesTab();
    expect(header()?.className).toContain('px-3');
    expect(collapseButton()?.parentElement?.className).toContain('pr-3');
  });

  it('通栏那条线是行的 divider-b，tab 不 -mb-px——与右侧编辑器标签栏同一套压线机制', async () => {
    await openFilesTab();
    const row = collapseButton()?.parentElement;
    expect(row?.classList.contains('divider-b')).toBe(true);
    expect(row?.classList.contains('border-b')).toBe(false);
    for (const tab of tabList()?.querySelectorAll('[role="tab"]') ?? []) {
      expect(tab.classList.contains('border-b')).toBe(true);
      expect(tab.classList.contains('-mb-px')).toBe(false);
    }
  });

  it('排在滚动容器之外——塞进 nav 里按钮会跟着树滚走', async () => {
    await openFilesTab();
    expect(container.querySelector('nav')?.contains(collapseButton())).toBe(false);
  });
});

describe('tab 行右端那枚列表 / 树切换', () => {
  const viewButton = () =>
    container.querySelector('[aria-label="View as tree"], [aria-label="View as list"]');
  const tabList = () => container.querySelector('[role="tablist"]');

  it('只在 Changes 那一档画——Files 档下它一个动作都放不了', async () => {
    render(<App />, container);
    expect(viewButton()).not.toBeNull();

    tabOf('Files').click();
    await waitFor(() => expect(tabOf('Files').getAttribute('aria-selected')).toBe('true'));
    expect(viewButton()).toBeNull();
  });

  it('名字说的是目标视图：列表下是 View as tree，点一下变 View as list', async () => {
    render(<App />, container);
    expect(viewButton()?.getAttribute('aria-label')).toBe('View as tree');
    expect(viewButton()?.querySelector('svg')).not.toBeNull();

    (viewButton() as HTMLButtonElement).click();
    await waitFor(() => expect(viewButton()?.getAttribute('aria-label')).toBe('View as list'));
    expect(changeView.value).toBe('tree');
  });

  it('站在 tab 行里，但在 tablist 之外，也不在滚动容器里', () => {
    render(<App />, container);
    expect(tabList()?.contains(viewButton())).toBe(false);
    expect(tabList()?.parentElement?.contains(viewButton())).toBe(true);
    expect(container.querySelector('nav')?.contains(viewButton())).toBe(false);
  });

  it('切版式不动右侧面板，也不动选中态', async () => {
    openBinaryDiff('src/app.ts');
    render(<App />, container);
    (viewButton() as HTMLButtonElement).click();
    await waitFor(() => expect(changeView.value).toBe('tree'));
    expect(activeEditorKey.value).toBe('diff:src/app.ts');
    expect(section()?.textContent).toContain('Binary file');
  });
});

describe('CHANGES 分区标题上那枚 Open Changes', () => {
  const openButton = () => container.querySelector('[aria-label="Open Changes"]');
  const paneTitle = () => openButton()?.parentElement;

  it('站在 CHANGES 标题行里，是标题按钮的兄弟；不在 tab 行里', () => {
    render(<App />, container);
    expect(paneTitle()?.tagName).toBe('H2');
    expect(paneTitle()?.textContent).toContain('Changes');
    expect(openButton()?.previousElementSibling?.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('[role="tablist"]')?.parentElement?.contains(openButton())).toBe(
      false,
    );
    expect(paneTitle()?.className).toContain('pr-3');
  });

  it('点它不折叠分区；分区折起时照画', async () => {
    repoState.value = stateWith('demo');
    render(<App />, container);
    (openButton() as HTMLButtonElement).click();
    await waitFor(() => expect(activeEditorKey.value).toBe('changes:'));
    expect(changesCollapsed.value).toBe(false);

    ((openButton() as Element).previousElementSibling as HTMLButtonElement).click();
    await waitFor(() => expect(changesCollapsed.value).toBe(true));
    expect(openButton()).not.toBeNull();
  });

  it('工作区干净时照画，点开是一个说 No changes 的 Changes tab', async () => {
    repoState.value = stateWith('demo');
    render(<App />, container);
    (openButton() as HTMLButtonElement).click();
    await waitFor(() => expect(section()?.textContent).toContain('No changes'));
    expect(section()?.querySelector('[role="tab"]')?.textContent).toBe('Changes');
  });
});

describe('右侧面板', () => {
  const tabStrip = () => section()?.querySelector('[role="tablist"]');
  const tabBar = () => tabStrip()?.parentElement;
  const scroller = () => section()?.querySelector('.overflow-auto');

  it('栏里没有 tab 时画快捷键列表，居中', async () => {
    render(<App />, container);
    await waitFor(() => expect(section()?.textContent).toContain('Go to File'));
    expect(section()?.textContent).toContain('Search');
    expect(section()?.textContent).toContain('Split Editor');
    expect(section()?.querySelectorAll('kbd')).toHaveLength(7);
    for (const dd of section()?.querySelectorAll('dd') ?? []) {
      expect(dd.getAttribute('aria-hidden')).toBe('true');
    }

    const box = group()?.firstElementChild;
    for (const cls of ['flex-1', 'overflow-auto']) {
      expect(box?.classList.contains(cls)).toBe(true);
    }
    expect(box?.classList.contains('justify-center')).toBe(false);
    expect(box?.firstElementChild?.classList.contains('m-auto')).toBe(true);
    expect(tabStrip()).toBeNull();
  });

  it('有 tab 时标签栏排在面板顶上、滚动层之外——面板仍是一列 flex', async () => {
    openBinaryDiff('src/app.ts');
    render(<App />, container);
    await waitFor(() => expect(section()?.textContent).toContain('Binary file'));

    expect(group()?.classList.contains('flex-col')).toBe(true);
    expect(tabBar()?.parentElement).toBe(group());
    expect(tabBar()?.nextElementSibling?.contains(scroller() ?? null)).toBe(true);
    expect(tabStrip()?.textContent).toContain('app.ts');
    expect(section()?.textContent).not.toContain('Go to File');
  });

  it('标签栏与左栏顶栏钉同一个高度——漂开时不报错，只是两条底边看着不齐', async () => {
    openBinaryDiff('src/app.ts');
    render(<App />, container);
    await waitFor(() => expect(tabStrip()).not.toBeNull());

    const heightOf = (el: Element | null | undefined) => el?.className.match(/\bh-\d+\b/)?.[0];
    expect(heightOf(header())).toBeDefined();
    expect(heightOf(tabBar())).toBe(heightOf(header()));
  });

  it('切到同种的另一个 tab 时滚动容器换新的——不然 B 会从 A 的滚动偏移量打开', async () => {
    openBinaryDiff('src/a.ts');
    openPinned('diff', 'src/b.ts');
    diffStates.value = new Map(diffStates.value).set('src/b.ts', {
      status: 'ready',
      rename: null,
      options: PATCH_DEFAULTS,
      payload: { kind: 'binary' },
    });
    focusEditor('diff:src/a.ts');
    render(<App />, container);
    await waitFor(() => expect(scroller()).not.toBeNull());
    const before = scroller();

    focusEditor('diff:src/b.ts');
    await waitFor(() => expect(scroller()).not.toBe(before));

    const after = scroller();
    diffStates.value = new Map(diffStates.value).set('src/b.ts', {
      status: 'ready',
      rename: null,
      options: PATCH_DEFAULTS,
      payload: { kind: 'too-large', size: 0, reason: 'size' },
    });
    await waitFor(() => expect(section()?.textContent).toContain('Diff too large'));
    expect(scroller()).toBe(after);
  });

  it('关掉最后一个 tab 之后右侧回到空态', async () => {
    openBinaryDiff('src/app.ts');
    render(<App />, container);
    await waitFor(() => expect(section()?.textContent).toContain('Binary file'));

    container.querySelector<HTMLButtonElement>('section button[aria-label="Close"]')?.click();
    await waitFor(() => expect(section()?.textContent).toContain('Go to File'));
    expect(editors.value).toEqual([]);
  });
});

describe('分屏', () => {
  const DRAG_HANDLERS = ['ondragstart', 'ondragend', 'ondragover', 'ondragleave', 'ondrop'];
  beforeAll(() => {
    for (const name of DRAG_HANDLERS) {
      if (!(name in HTMLElement.prototype))
        Object.defineProperty(HTMLElement.prototype, name, {
          value: null,
          writable: true,
          configurable: true,
        });
    }
  });
  const tablists = () => [...(section()?.querySelectorAll('[role="tablist"]') ?? [])];
  const tabButton = (name: string, root: Element | null | undefined = section()) =>
    [...(root?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])].find((tab) =>
      tab.textContent?.includes(name),
    );
  const bodyOf = (index: number) => tablists()[index]?.parentElement?.nextElementSibling;
  const drag = (type: string, target: Element | null | undefined, clientX = 10) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX });
    target?.dispatchEvent(event);
    return event;
  };

  function openTwo(): void {
    openBinaryDiff('src/a.ts');
    openPinned('diff', 'src/b.ts');
    diffStates.value = new Map(diffStates.value).set('src/b.ts', {
      status: 'ready',
      rename: null,
      options: PATCH_DEFAULTS,
      payload: { kind: 'binary' },
    });
  }

  afterEach(() => {
    splitPercent.value = 50;
  });

  it('把 tab 拖到正文右半边：先画遮罩，放下即分出右组，中间多一把把手', async () => {
    openTwo();
    render(<App />, container);
    await waitFor(() => expect(tabButton('b.ts')).toBeDefined());

    drag('dragstart', tabButton('b.ts'));
    expect(draggingEditor.value?.key).toBe('diff:src/b.ts');
    const over = drag('dragover', bodyOf(0));
    expect(over.defaultPrevented).toBe(true);
    await waitFor(() => expect(container.querySelector('[data-drop-zone="right"]')).not.toBeNull());

    drag('drop', bodyOf(0));
    await waitFor(() => expect(tablists()).toHaveLength(2));
    expect(groups.value).toHaveLength(2);
    expect(tablists()[1]?.textContent).toContain('b.ts');
    expect(tablists()[0]?.textContent).not.toContain('b.ts');
    expect(container.querySelector('[aria-label="Resize editor groups"]')).not.toBeNull();
    expect(container.querySelector('[data-drop-zone]')).toBeNull();
  });

  it('拖到正文左半边：放下即分出左组，原来那组退到右边', async () => {
    openTwo();
    render(<App />, container);
    await waitFor(() => expect(tabButton('b.ts')).toBeDefined());
    const original = groups.value[0];

    drag('dragstart', tabButton('b.ts'));
    expect(drag('dragover', bodyOf(0), -10).defaultPrevented).toBe(true);
    await waitFor(() => expect(container.querySelector('[data-drop-zone="left"]')).not.toBeNull());

    drag('drop', bodyOf(0), -10);
    await waitFor(() => expect(tablists()).toHaveLength(2));
    expect(groups.value[1]).toBe(original);
    expect(activeGroup.value).toBe(groups.value[0]);
    expect(tablists()[0]?.textContent).toContain('b.ts');
    expect(tablists()[1]?.textContent).not.toContain('b.ts');
    expect(container.querySelector('[data-drop-zone]')).toBeNull();
  });

  it('正文中间不收：拖出来反悔、在本组松手时什么都不发生', async () => {
    openTwo();
    render(<App />, container);
    await waitFor(() => expect(tabButton('b.ts')).toBeDefined());
    drag('dragstart', tabButton('b.ts'));
    expect(drag('dragover', bodyOf(0), 0).defaultPrevented).toBe(false);
    drag('drop', bodyOf(0), 0);
    expect(groups.value).toHaveLength(1);
    expect(container.querySelector('[data-drop-zone]')).toBeNull();
  });

  it('只有一个 tab 时左右两边都不收', async () => {
    openBinaryDiff('src/a.ts');
    render(<App />, container);
    await waitFor(() => expect(tabButton('a.ts')).toBeDefined());
    drag('dragstart', tabButton('a.ts'));
    expect(drag('dragover', bodyOf(0)).defaultPrevented).toBe(false);
    expect(drag('dragover', bodyOf(0), -10).defaultPrevented).toBe(false);
  });

  it('拖回另一组的标签栏：移过去，源组空了即合并、把手消失', async () => {
    openTwo();
    render(<App />, container);
    await waitFor(() => expect(tabButton('b.ts')).toBeDefined());
    drag('dragstart', tabButton('b.ts'));
    drag('dragover', bodyOf(0));
    drag('drop', bodyOf(0));
    await waitFor(() => expect(tablists()).toHaveLength(2));

    drag('dragstart', tabButton('b.ts'));
    drag('dragover', tabButton('a.ts'), 0);
    drag('drop', tabButton('a.ts'), 0);
    await waitFor(() => expect(tablists()).toHaveLength(1));
    expect(editors.value.map((e) => e.path)).toEqual(['src/b.ts', 'src/a.ts']);
    expect(container.querySelector('[aria-label="Resize editor groups"]')).toBeNull();
  });

  it('点到哪一组，哪一组就是焦点组；非焦点组的活动 tab 用次要前景色', async () => {
    openTwo();
    render(<App />, container);
    await waitFor(() => expect(tabButton('b.ts')).toBeDefined());
    drag('dragstart', tabButton('b.ts'));
    drag('dragover', bodyOf(0));
    drag('drop', bodyOf(0));
    await waitFor(() => expect(tablists()).toHaveLength(2));
    expect(activeEditorKey.value).toBe('diff:src/b.ts');

    bodyOf(0)?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(activeGroup.value).toBe(groups.value[0]);
    expect(activeEditorKey.value).toBe('diff:src/a.ts');
    await waitFor(() =>
      expect(
        tabButton('b.ts')?.parentElement?.classList.contains('text-description-foreground'),
      ).toBe(true),
    );
    expect(tabButton('a.ts')?.parentElement?.classList.contains('text-editor-foreground')).toBe(
      true,
    );
  });

  it('⌘\\ 分屏后 DOM 焦点跟到新组的活动 tab：只改焦点组时，下一次 Tab 落在源组里就把它换回去', async () => {
    openBinaryDiff('src/a.ts');
    render(<App />, container);
    await waitFor(() => expect(tabButton('a.ts')).toBeDefined());
    tabButton('a.ts')?.focus();

    press({ key: '\\', metaKey: true }, true);
    await waitFor(() => expect(tablists()).toHaveLength(2));
    const right = tablists()[1]?.querySelector('[role="tab"]');
    await waitFor(() => expect(document.activeElement).toBe(right));
  });

  it('已有两组时 ⌘\\ 的 DOM 焦点落在刚开进另一组的那个 tab，不是它原先的活动 tab', async () => {
    openTwo();
    render(<App />, container);
    await waitFor(() => expect(tabButton('b.ts')).toBeDefined());
    press({ key: '\\', metaKey: true }, true);
    await waitFor(() => expect(tablists()).toHaveLength(2));

    focusEditor('diff:src/a.ts', groups.value[0]);
    press({ key: '\\', metaKey: true }, true);
    await waitFor(() => expect(tablists()[1]?.textContent).toContain('a.ts'));
    await waitFor(() => expect(document.activeElement).toBe(tabButton('a.ts', tablists()[1])));
  });
});
