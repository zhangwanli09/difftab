import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChangeList, STATUS_SLOT } from '../../../src/web/components/ChangeList';
import {
  ACTION_SHELL,
  ROW_BASE,
  ROW_GROUP,
  SHELL_AFTER_BADGE,
} from '../../../src/web/components/tree-row';
import { changeView } from '../../../src/web/state/change-tree';
import { editors } from '../../../src/web/state/editors';
import {
  actionOf,
  expectEdgeAnchored,
  expectGuideUnder,
  file,
  groupOf,
  openPinned,
  resetChangeTree,
  resetEditors,
  restoreRealTimers,
  revealSlotsIn,
  spacerIn,
  stubClipboard,
  stubJson,
  waitFor,
} from './helpers';

let container: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '';
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  render(null, container);
  restoreRealTimers();
  resetEditors();
  resetChangeTree();
  vi.restoreAllMocks();
});

function normalize(node: Element | null | undefined): string {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function sectionTextOf(title: string): string {
  return normalize(
    [...container.querySelectorAll('section')].find((node) =>
      node.querySelector('h2')?.textContent?.trim().startsWith(title),
    ),
  );
}

const ROW_SELECTOR = 'button:not([aria-label])';
const rowButtons = () => [...container.querySelectorAll<HTMLButtonElement>(ROW_SELECTOR)];
const rowByTitle = (title: string) => rowButtons().find((row) => row.title === title);

describe('ChangeList 的冲突组', () => {
  it('冲突行印 `!`，XY 两位进 tooltip 而不是只挑一位', () => {
    render(
      <ChangeList
        files={[
          file({ path: 'both-modified.txt', staged: 'U', unstaged: 'U', conflicted: true }),
          file({ path: 'both-deleted.txt', staged: 'D', unstaged: 'D', conflicted: true }),
        ]}
      />,
      container,
    );
    const text = sectionTextOf('Merge Changes');
    const badgeOf = (path: string) => rowByTitle(path)?.querySelector('span[title^="Conflict"]');

    expect(text).toContain('both-modified.txt');
    expect(text).toContain('both-deleted.txt');
    expect(badgeOf('both-modified.txt')?.textContent).toBe('!');
    expect(badgeOf('both-modified.txt')?.getAttribute('title')).toBe('Conflict (UU)');
    expect(badgeOf('both-deleted.txt')?.getAttribute('title')).toBe('Conflict (DD)');
  });

  it('冲突文件不出现在已暂存 / 未暂存两组里', () => {
    render(
      <ChangeList
        files={[
          file({ path: 'conflict.txt', staged: 'U', unstaged: 'U', conflicted: true }),
          file({ path: 'normal.txt', staged: 'M' }),
        ]}
      />,
      container,
    );

    expect(sectionTextOf('Staged Changes')).not.toContain('conflict.txt');
    expect(sectionTextOf('Staged Changes')).toContain('normal.txt');
    expect(sectionTextOf('Changes')).toBe('');
  });
});

describe('ChangeList 的未跟踪文件', () => {
  it('混在 Changes 里按路径排、印 U，不另成一组', () => {
    render(
      <ChangeList
        files={[
          file({ path: 'b.ts', unstaged: 'M' }),
          file({ path: 'a.ts', kind: 'untracked', unstaged: '?' }),
        ]}
      />,
      container,
    );

    expect(container.querySelectorAll('section')).toHaveLength(1);
    expect(sectionTextOf('Changes')).toMatch(/a\.ts.*b\.ts/);
    const badge = rowByTitle('a.ts')?.querySelector('span[title="Untracked"]');
    expect(badge?.textContent).toBe('U');
    expect(badge?.className).toContain('text-git-untracked');
  });
});

describe('ChangeList 的行布局', () => {
  const rowText = () => normalize(container.querySelector(ROW_SELECTOR));

  it('工作区干净时什么都不画——不说 No changes', () => {
    render(<ChangeList files={[]} />, container);
    expect(container.textContent).toBe('');
  });

  it('文件名排在目录之前、状态位在行尾，目录不带尾部斜杠', () => {
    render(
      <ChangeList files={[file({ path: 'src/web/components/ChangeList.tsx', staged: 'M' })]} />,
      container,
    );

    expect(rowText()).toMatch(/^ChangeList\.tsx\s*src\/web\/components\s*M$/);
  });

  it('仓库根下的文件不拖一个空的路径段', () => {
    render(<ChangeList files={[file({ path: 'package.json', staged: 'M' })]} />, container);

    expect(rowText()).toMatch(/^package\.json\s*M$/);
  });

  it('文件名与目录同住一个 truncate span，而不是两个平级的 flex 子项', () => {
    render(<ChangeList files={[file({ path: 'src/web/List.tsx', staged: 'M' })]} />, container);
    const row = container.querySelector(ROW_SELECTOR);

    const dirSegment = [...(row?.querySelectorAll('span') ?? [])].find(
      (node) => normalize(node) === 'src/web',
    );
    expect(dirSegment).toBeDefined();

    const truncatingBox = dirSegment?.closest('.truncate');
    expect(normalize(truncatingBox)).toContain('List.tsx');
  });

  it('目录行与文件行都取 tree-row 那份 ROW_BASE——各写一份时切 tab 会跳', () => {
    changeView.value = 'tree';
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);
    const rows = rowButtons();
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.className).toContain(ROW_BASE);
  });

  it('分组标题钉在顶上且压在行之上：行的 group div 是 positioned，标题不带 z-index 就会被盖住', () => {
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);

    const heading = container.querySelector('section h2');
    expect(ROW_GROUP).toContain('relative');
    for (const cls of ['sticky', 'z-10']) expect(heading?.classList.contains(cls)).toBe(true);
  });
});

describe('ChangeList 的树视图', () => {
  const waitFor = (assert: () => void) => vi.waitFor(assert, { interval: 5 });

  it('目录行带 aria-expanded、默认展开，其下文件行只画名字与行尾状态位、不画目录段', () => {
    changeView.value = 'tree';
    render(
      <ChangeList files={[file({ path: 'src/web/components/ChangeList.tsx', staged: 'M' })]} />,
      container,
    );

    const dir = rowByTitle('src/web/components');
    expect(dir?.getAttribute('aria-expanded')).toBe('true');
    expect(normalize(dir)).toBe('src/web/components');
    expect(normalize(rowByTitle('src/web/components/ChangeList.tsx'))).toMatch(
      /^ChangeList\.tsx\s*M$/,
    );
  });

  it('文件行按层级缩进，与同层目录行同一个左内边距', () => {
    changeView.value = 'tree';
    render(
      <ChangeList
        files={[
          file({ path: 'src/a.ts', staged: 'M' }),
          file({ path: 'src/web/b.ts', staged: 'M' }),
        ]}
      />,
      container,
    );

    expect(rowByTitle('src')?.style.paddingLeft).toBe('12px');
    expect(rowByTitle('src/web')?.style.paddingLeft).toBe('24px');
    expect(rowByTitle('src/a.ts')?.style.paddingLeft).toBe('24px');
    expect(rowByTitle('src/web/b.ts')?.style.paddingLeft).toBe('36px');
  });

  it('子层画引导线、横坐标对准父目录展开三角的中心，根层与平铺列表不画', () => {
    changeView.value = 'tree';
    const files = [
      file({ path: 'src/a.ts', staged: 'M' }),
      file({ path: 'src/web/b.ts', staged: 'M' }),
      file({ path: 'x/c.ts', staged: 'M' }),
    ];
    render(<ChangeList files={files} />, container);

    expectGuideUnder(rowByTitle('src'));
    expectGuideUnder(rowByTitle('src/web'));
    expect(rowByTitle('src')?.closest('ul')?.className).toBe('');

    changeView.value = 'list';
    render(<ChangeList files={files} />, container);
    expect(container.querySelector(`ul[class]:not([class=""])`)).toBeNull();
  });

  it('点目录行把它底下的行折起来，再点展开', async () => {
    changeView.value = 'tree';
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);

    rowByTitle('src')?.click();
    await waitFor(() => expect(rowByTitle('src')?.getAttribute('aria-expanded')).toBe('false'));
    expect(rowByTitle('src/a.ts')).toBeUndefined();

    rowByTitle('src')?.click();
    await waitFor(() => expect(rowByTitle('src/a.ts')).toBeDefined());
  });

  it('同一目录在 Staged Changes 与 Changes 里各折各的', async () => {
    changeView.value = 'tree';
    render(
      <ChangeList files={[file({ path: 'src/a.ts', staged: 'M', unstaged: 'M' })]} />,
      container,
    );

    const dirs = rowButtons().filter((row) => row.title === 'src');
    expect(dirs).toHaveLength(2);
    dirs[0]?.click();
    await waitFor(() => expect(dirs[0]?.getAttribute('aria-expanded')).toBe('false'));
    expect(dirs[1]?.getAttribute('aria-expanded')).toBe('true');
  });

  it('组头两种版式都留着——分组是 git 语义，树只是组内的排法', () => {
    changeView.value = 'tree';
    render(
      <ChangeList
        files={[file({ path: 'src/a.ts', staged: 'M' }), file({ path: 'src/b.ts', unstaged: 'M' })]}
      />,
      container,
    );
    expect(sectionTextOf('Staged Changes')).toContain('a.ts');
    expect(sectionTextOf('Changes')).toContain('b.ts');
  });

  it('列表版式下没有目录行', () => {
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);
    expect(rowByTitle('src')).toBeUndefined();
    expect(rowButtons()).toHaveLength(1);
  });
});

describe('ChangeList 的选中态', () => {
  const SELECTED = 'bg-list-active-selection-background';

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"kind":"binary"}', { status: 200 })),
    );
  });

  it('高亮跟着活动 tab 的路径走，diff 与 file tab 都算；别的路径活动时不亮', async () => {
    render(
      <ChangeList
        files={[file({ path: 'a.ts', staged: 'M' }), file({ path: 'b.ts', staged: 'M' })]}
      />,
      container,
    );
    expect(rowByTitle('a.ts')?.className).not.toContain(SELECTED);

    openPinned('file', 'a.ts');
    await waitFor(() => expect(rowByTitle('a.ts')?.className).toContain(SELECTED));
    expect(rowByTitle('b.ts')?.className).not.toContain(SELECTED);

    openPinned('diff', 'b.ts');
    await waitFor(() => expect(rowByTitle('b.ts')?.className).toContain(SELECTED));
    expect(rowByTitle('a.ts')?.className).not.toContain(SELECTED);
  });

  it('单击开一个预览 tab，双击把它固定——且双击那一下不再取第三趟', async () => {
    render(<ChangeList files={[file({ path: 'a.ts', staged: 'M' })]} />, container);
    const row = rowByTitle('a.ts');
    row?.click();
    expect(editors.value).toEqual([{ kind: 'diff', path: 'a.ts', pinned: false }]);

    row?.click();
    row?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(editors.value).toEqual([{ kind: 'diff', path: 'a.ts', pinned: true }]);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(row?.className).toContain(SELECTED));
  });
});

describe('ChangeList 的 Open file 行内动作', () => {
  const openButtons = () => [
    ...container.querySelectorAll<HTMLButtonElement>('button[aria-label="Open file"]'),
  ];
  const openButtonOf = (path: string) => actionOf(rowByTitle(path), 'Open file');

  it('按钮是行按钮的兄弟、同住一个 group div，不套在行按钮里；group 不是 <li>', () => {
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);
    const row = rowByTitle('src/a.ts');
    const button = openButtonOf('src/a.ts');

    expect(button?.title).toBe('Open file');
    expect(row?.contains(button ?? null)).toBe(false);
    expect(groupOf(row)?.classList.contains('group')).toBe(true);
    expect(groupOf(row)?.tagName).toBe('DIV');
    expect(row?.closest('li')?.classList.contains('group')).toBe(false);
  });

  it('点它开一个**固定**的 file tab 并取全文，不顶掉现有预览、也不顺带开 diff tab', async () => {
    const calls = stubJson({ kind: 'text', content: '' });
    render(
      <ChangeList
        files={[file({ path: 'src/a.ts', staged: 'M' }), file({ path: 'src/b.ts', staged: 'M' })]}
      />,
      container,
    );
    rowByTitle('src/b.ts')?.click();

    openButtonOf('src/a.ts')?.click();
    expect(editors.value).toEqual([
      { kind: 'diff', path: 'src/b.ts', pinned: false },
      { kind: 'file', path: 'src/a.ts', pinned: true },
    ]);
    await waitFor(() => expect(calls).toContain('/api/file?path=src%2Fa.ts'));
  });

  it('占位与按钮外壳共用同一对显隐变体，悬停底色在 group div 上而不在行按钮上', () => {
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);
    const row = rowByTitle('src/a.ts');
    const shell = openButtonOf('src/a.ts')?.parentElement;
    const spacer = spacerIn(row);

    for (const node of [shell, spacer]) {
      expect(node).toBeDefined();
      for (const cls of [
        'hidden',
        'group-hover:flex',
        'group-has-focus-visible:flex',
        'pointer-coarse:flex',
      ]) {
        expect(node?.classList.contains(cls)).toBe(true);
      }
    }
    expect(groupOf(row)?.className).toBe(ROW_GROUP);
    expect(ROW_GROUP).toContain('hover:bg-list-hover-background');
    expect(row?.className).not.toContain('bg-list-hover-background');
  });

  it('外壳把每一枚按钮静止淡到与状态字母同一档，悬停 / 键盘焦点逐枚恢复；按钮自己不带淡化', () => {
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);
    const shell = openButtonOf('src/a.ts')?.parentElement;

    expect(shell?.className).toBe(`${ACTION_SHELL} ${SHELL_AFTER_BADGE}`);
    const dim = /(?:^|\s)opacity-\d+/;
    expect(ACTION_SHELL).toMatch(/\[&>\*\]:opacity-75/);
    expect(STATUS_SLOT.match(dim)?.[0].trim()).toBe('opacity-75');
    expect(ACTION_SHELL).toContain('[&>*:hover]:opacity-100');
    expect(ACTION_SHELL).toContain('[&>*:focus-visible]:opacity-100');
    expect(ACTION_SHELL).not.toMatch(/(?:^|\s)hover:opacity/);
    for (const button of [
      actionOf(rowByTitle('src/a.ts'), 'Copy path'),
      openButtonOf('src/a.ts'),
    ]) {
      expect(button?.className).not.toContain('opacity-');
    }
  });

  it('工作区里已不存在的文件不画；冲突里只有 DD 算不存在', () => {
    render(
      <ChangeList
        files={[
          file({ path: 'wt-deleted.ts', unstaged: 'D' }),
          file({ path: 'rm.ts', staged: 'D' }),
          file({ path: 'added-then-deleted.ts', staged: 'A', unstaged: 'D' }),
          file({ path: 'both-deleted.ts', staged: 'D', unstaged: 'D', conflicted: true }),
          file({ path: 'deleted-by-them.ts', staged: 'U', unstaged: 'D', conflicted: true }),
          file({ path: 'deleted-by-us.ts', staged: 'D', unstaged: 'U', conflicted: true }),
          file({ path: 'modified.ts', unstaged: 'M' }),
          file({ path: 'renamed.ts', staged: 'R', oldPath: 'old.ts' }),
          file({ path: 'new.ts', kind: 'untracked', unstaged: '?' }),
        ]}
      />,
      container,
    );

    for (const path of ['wt-deleted.ts', 'rm.ts', 'added-then-deleted.ts', 'both-deleted.ts']) {
      expect(openButtonOf(path), path).toBeNull();
    }
    for (const path of [
      'deleted-by-them.ts',
      'deleted-by-us.ts',
      'modified.ts',
      'renamed.ts',
      'new.ts',
    ]) {
      expect(openButtonOf(path), path).not.toBeNull();
    }
  });

  it('树视图下的文件行同样有这枚按钮，目录行没有', () => {
    changeView.value = 'tree';
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);

    expect(openButtonOf('src/a.ts')).not.toBeNull();
    expect(openButtons()).toHaveLength(1);
  });
});

describe('ChangeList 的 Copy path 行内动作', () => {
  const copyButtons = () => [
    ...container.querySelectorAll<HTMLButtonElement>('button[aria-label="Copy path"]'),
  ];
  const copyButtonOf = (path: string) => actionOf(rowByTitle(path), 'Copy path');
  const openButtonOf = (path: string) => actionOf(rowByTitle(path), 'Open file');

  it('与 Open file 同住一个外壳、排在它左边；占位两枚宽', () => {
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);
    const copy = copyButtonOf('src/a.ts');
    const open = openButtonOf('src/a.ts');

    expect(copy?.title).toBe('Copy path');
    expect(copy?.parentElement).toBe(open?.parentElement);
    expect(copy?.nextElementSibling).toBe(open);
    expect(spacerIn(rowByTitle('src/a.ts'))?.classList.contains('w-10')).toBe(true);
  });

  it('已删除的行照画，此时只有它一枚、占位一枚宽', () => {
    render(<ChangeList files={[file({ path: 'rm.ts', staged: 'D' })]} />, container);

    expect(copyButtonOf('rm.ts')).not.toBeNull();
    expect(openButtonOf('rm.ts')).toBeNull();
    expect(spacerIn(rowByTitle('rm.ts'))?.classList.contains('w-5')).toBe(true);
  });

  it('点它把仓库相对路径写进剪贴板，不开 tab；图标短暂换成 Copied 再复原', async () => {
    vi.useFakeTimers();
    const writeText = stubClipboard();
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);

    copyButtonOf('src/a.ts')?.click();
    expect(writeText).toHaveBeenCalledWith('src/a.ts');
    expect(editors.value).toEqual([]);
    await vi.advanceTimersByTimeAsync(0);
    const button = actionOf(rowByTitle('src/a.ts'), 'Copied');
    expect(button?.getAttribute('aria-label')).toBe('Copied');
    expect(button?.getAttribute('title')).toBe('Copied');

    await vi.advanceTimersByTimeAsync(1500);
    expect(button?.getAttribute('aria-label')).toBe('Copy path');
  });

  it('写失败时静默，不换成 Copied', async () => {
    vi.useFakeTimers();
    stubClipboard(new Error('denied'));
    render(<ChangeList files={[file({ path: 'src/a.ts', staged: 'M' })]} />, container);

    copyButtonOf('src/a.ts')?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(copyButtonOf('src/a.ts')).not.toBeNull();
  });

  it('树视图下文件行与目录行都有；目录行复制合并节点的链尾路径，且它的 group 不含子层', () => {
    changeView.value = 'tree';
    const writeText = stubClipboard();
    render(<ChangeList files={[file({ path: 'src/web/a.ts', staged: 'M' })]} />, container);
    const dirRow = rowByTitle('src/web');

    expect(copyButtonOf('src/web/a.ts')).not.toBeNull();
    expect(copyButtons()).toHaveLength(2);
    expect(groupOf(dirRow)?.contains(rowByTitle('src/web/a.ts') ?? null)).toBe(false);
    expect(groupOf(dirRow)?.className).toBe(ROW_GROUP);
    expectEdgeAnchored(dirRow);
    expect(revealSlotsIn(rowByTitle('src/web/a.ts'))).toHaveLength(1);

    copyButtonOf('src/web')?.click();
    expect(writeText).toHaveBeenCalledWith('src/web');
    expect(editors.value).toEqual([]);
  });
});

describe('ChangeList 的文件名', () => {
  const nameBoxOf = (path: string) => rowByTitle(path)?.querySelector('span.truncate');

  it('名字不染色；徽章按本组那一位上色：同一个 RM 条目在两组各是 R 色与 M 色', () => {
    render(
      <ChangeList
        files={[
          file({ path: 'src/new.ts', staged: 'R', unstaged: 'M', oldPath: 'src/old.ts' }),
          file({ path: 'added.ts', kind: 'untracked', unstaged: '?' }),
        ]}
      />,
      container,
    );

    const rows = rowButtons().filter((row) => row.title === 'src/new.ts');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('span[title="Renamed"]')?.className).toContain(
      'text-git-renamed',
    );
    expect(rows[1]?.querySelector('span[title="Modified"]')?.className).toContain(
      'text-git-modified',
    );
    for (const row of rowButtons()) {
      expect(row.querySelector('span.truncate')?.className).not.toContain('text-git-');
    }
  });

  it('两组都不画重命名来源', () => {
    render(
      <ChangeList
        files={[file({ path: 'src/new.ts', staged: 'R', unstaged: 'M', oldPath: 'src/old.ts' })]}
      />,
      container,
    );

    for (const row of rowButtons()) {
      expect(row.textContent).not.toContain('←');
      expect(row.textContent).not.toContain('old.ts');
    }
  });

  it('D 只给名字加删除线，目录段不带；其余状态不加', () => {
    render(
      <ChangeList
        files={[
          file({ path: 'src/gone.ts', staged: 'D' }),
          file({ path: 'src/kept.ts', unstaged: 'M' }),
        ]}
      />,
      container,
    );

    const gone = nameBoxOf('src/gone.ts');
    expect(gone?.className).not.toContain('line-through');
    expect(gone?.querySelector('.line-through')?.textContent).toBe('gone.ts');
    expect(nameBoxOf('src/kept.ts')?.querySelector('.line-through')).toBeNull();
  });
});
