import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiffPayload } from '../../../src/server/shared/protocol';
import { DiffView } from '../../../src/web/components/DiffView';
import { activeGroup, contextOf, editors } from '../../../src/web/state/editors';
import {
  diffFormatOverride,
  SIDE_BY_SIDE_MIN_WIDTH,
  toggleDiffOutputFormat,
} from '../../../src/web/state/layout';
import {
  diffStates,
  PATCH_DEFAULTS,
  type PatchRequest,
  type RenameInfo,
  repoState,
  wordWrap,
} from '../../../src/web/state/store';
import { file, openPinned, repo, resetEditors, stubJsonBy, waitFor } from './helpers';

const patchFor = (line: string) => `diff --git a/a.ts b/a.ts
index 1111111..2222222 100644
--- a/a.ts
+++ b/a.ts
@@ -1,2 +1,2 @@
 export const keep = true;
-const old = 1;
+${line}
`;

let container: HTMLElement;

const ready = (
  path: string,
  payload: DiffPayload,
  rename: RenameInfo | null = null,
  options: PatchRequest = PATCH_DEFAULTS,
) => {
  diffStates.value = new Map(diffStates.value).set(path, {
    status: 'ready',
    rename,
    payload,
    options,
  });
};

const show = (path: string) => render(<DiffView path={path} />, container);

const scroller = () => container.querySelector('.overflow-auto');
const payloadNode = () => scroller()?.lastElementChild ?? null;

beforeEach(() => {
  document.body.innerHTML = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  diffStates.value = new Map();
  activeGroup.value.width.value = SIDE_BY_SIDE_MIN_WIDTH;
  diffFormatOverride.value = null;
});

afterEach(() => {
  render(null, container);
  wordWrap.value = false;
  diffStates.value = new Map();
  activeGroup.value.width.value = SIDE_BY_SIDE_MIN_WIDTH;
  diffFormatOverride.value = null;
});

describe('DiffView', () => {
  it('自动换行时并排两侧各自连续，逐行保留高亮，关闭后恢复横滚', async () => {
    const line = `const next = "${'x'.repeat(300)}";`;
    ready('a.ts', { kind: 'text', patch: patchFor(line), full: false });
    show('a.ts');
    wordWrap.value = true;
    const insertion = () => container.querySelector('[data-line="insert"] [data-code]');
    await waitFor(() => expect(insertion()?.textContent).toBe(line));
    const code = () =>
      [...container.querySelectorAll('[data-code]')].map((node) => node.textContent);
    const context = 'export const keep = true;';
    expect(code()).toEqual([context, 'const old = 1;', context, line]);
    expect(container.querySelector('[data-diff-side="old"] del')).not.toBeNull();
    expect(container.querySelector('[data-diff-side="new"] ins')).not.toBeNull();
    expect(insertion()?.closest('.wrap-anywhere')).not.toBeNull();

    toggleDiffOutputFormat(activeGroup.value.format);
    await waitFor(() => expect(code()).toEqual([context, 'const old = 1;', line]));
    expect(insertion()?.querySelector('ins')).not.toBeNull();
    expect(insertion()?.textContent).toBe(line);
    wordWrap.value = false;
    await waitFor(() => expect(container.querySelector('.overflow-x-auto')).not.toBeNull());
  });

  it('缓存里还没有这个路径时画一行加载中，不渲染空的 diff 容器', async () => {
    show('a.ts');
    await waitFor(() => expect(container.textContent).toContain('Loading…'));
    expect(container.querySelector('[data-diff-layout]')).toBeNull();
    expect(scroller()?.textContent).toContain('Loading…');
  });

  it('text / untracked-text 都画成 diff', async () => {
    for (const { path, marker, payload } of [
      {
        path: 'tracked.ts',
        marker: 'const tracked',
        payload: { kind: 'text', patch: patchFor('const tracked = 2;'), full: false },
      },
      {
        path: 'untracked.ts',
        marker: 'const untracked',
        payload: { kind: 'untracked-text', patch: patchFor('const untracked = 3;') },
      },
    ] satisfies { path: string; marker: string; payload: DiffPayload }[]) {
      ready(path, payload);
      show(path);

      await waitFor(() => {
        expect(container.textContent).toContain(marker);
        expect(container.querySelector('[data-diff-layout]')).not.toBeNull();
        expect(container.querySelector('[class*="hljs-"]')).not.toBeNull();
      });
    }
  });

  it('视图只有滚动那一层，不再画路径横杠——「在看哪个文件」由标签栏答', async () => {
    ready('a.ts', { kind: 'text', patch: patchFor('const x = 1;'), full: false });
    show('a.ts');
    await waitFor(() => expect(container.querySelector('[data-diff-layout]')).not.toBeNull());

    expect(container.querySelector('h2')).toBeNull();
    expect(container.firstElementChild).toBe(scroller());
    expect(scroller()?.className).toBe('min-h-0 flex-1 overflow-auto');
  });

  it.each([
    ['side-by-side', 1400],
    ['line-by-line', 700],
  ] as const)('%s：行号表在横向滚动区之外，两张表逐行同高', async (_, width) => {
    activeGroup.value.width.value = width;
    ready('a.ts', { kind: 'text', patch: patchFor('const x = 1;'), full: false });
    show('a.ts');
    await waitFor(() => expect(container.querySelector('[data-diff-layout]')).not.toBeNull());

    const scroller = '[class*="overflow-x-"]';
    const gutters = [...container.querySelectorAll('.diff-gutter')];
    const codes = [...container.querySelectorAll('.diff-code')];
    expect(container.querySelectorAll(`[data-diff-layout] ${scroller}`)).toHaveLength(
      width === 1400 ? 2 : 1,
    );
    expect(gutters.length).toBeGreaterThan(0);
    expect(gutters).toHaveLength(codes.length);
    for (const gutter of gutters) expect(gutter.closest(scroller)).toBeNull();
    for (const code of codes) expect(code.closest(scroller)).not.toBeNull();
    for (const cell of [...gutters, ...codes]) expect(cell.classList.contains('h-5')).toBe(true);
  });

  it('行号的位数写在 --diff-digits 上，五位数的槽跟着撑宽', async () => {
    ready('big.ts', {
      kind: 'text',
      patch:
        'diff --git a/big.ts b/big.ts\n--- a/big.ts\n+++ b/big.ts\n@@ -12345 +12345 @@\n-a\n+b\n',
      full: false,
    });
    show('big.ts');
    await waitFor(() => expect(container.querySelector('[data-diff-layout]')).not.toBeNull());

    const host = container.querySelector('[data-diff-layout]')?.parentElement;
    expect(host?.style.getPropertyValue('--diff-digits')).toBe('5');
    const gutter = container.querySelector('tr[data-line] > td');
    expect(gutter?.className).toContain('var(--diff-digits');
    expect(gutter?.className).toContain('whitespace-nowrap');
  });

  it('没有 hunk（只改了权限位）：一句提示，不画空表', async () => {
    ready('run.sh', {
      kind: 'text',
      patch: 'diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n',
      full: false,
    });
    show('run.sh');
    await waitFor(() => expect(container.textContent).toContain('File without changes.'));

    expect(container.querySelector('table')).toBeNull();
  });

  it('并排两侧横向联动——滚一侧，另一侧跟到同一个 scrollLeft', async () => {
    activeGroup.value.width.value = 1400;
    ready('a.ts', { kind: 'text', patch: patchFor('const x = 1;'), full: false });
    show('a.ts');
    await waitFor(() => expect(container.querySelectorAll('[data-diff-side]')).toHaveLength(2));

    const sides = [...container.querySelectorAll('[data-diff-side]')].map(
      (table) => table.parentElement as HTMLElement,
    );
    for (const [index, from] of sides.entries()) {
      const scrollLeft = 40 * (index + 1);
      from.scrollLeft = scrollLeft;
      from.dispatchEvent(new Event('scroll'));

      expect(sides.map((side) => side.scrollLeft)).toEqual([scrollLeft, scrollLeft]);
    }
  });

  it('binary 只提示，不画 diff', async () => {
    ready('logo.bin', { kind: 'binary' });
    show('logo.bin');
    await waitFor(() => expect(container.textContent).toContain('Binary file'));

    expect(container.querySelector('[data-diff-layout]')).toBeNull();
  });

  it('too-large 的两个触发口给出不同的话，小文件不会被说成 MB', async () => {
    ready('huge.log', { kind: 'too-large', size: 6 * 1024 * 1024, reason: 'size' });
    show('huge.log');
    await waitFor(() => expect(container.textContent).toContain('Diff too large'));
    const bySize = container.textContent ?? '';

    ready('many-lines.txt', { kind: 'too-large', size: 100 * 1024, reason: 'lines' });
    show('many-lines.txt');
    await waitFor(() => expect(container.textContent).toContain('Too many lines'));
    const byLines = container.textContent ?? '';

    expect(bySize).toContain('6.0 MB');
    expect(byLines).toContain('100 KB');
    expect(byLines).not.toContain('MB');
  });

  it('重命名条目只标注旧路径，不印相似度（照 VS Code）', async () => {
    ready('src/new name.ts', { kind: 'text', patch: patchFor('const x = 1;'), full: false }, {
      oldPath: 'src/old name.ts',
    } satisfies RenameInfo);
    show('src/new name.ts');

    await waitFor(() => expect(container.textContent).toContain('Renamed from'));
    expect(container.textContent).toContain('src/old name.ts');
    expect(container.textContent).not.toContain('similar');
  });

  it('没有补丁头的那几路也标注：binary 时标注丢了，页面上就再没有地方提过它是重命名', async () => {
    ready('b.ts', { kind: 'binary' }, { oldPath: 'a.ts' });
    show('b.ts');
    await waitFor(() => expect(container.textContent).toContain('Renamed from'));
    expect(container.textContent).toContain('Binary file');
  });

  it('普通文件不出现重命名标注——判据是 rename 而不是路径长得像', async () => {
    ready('a.ts', { kind: 'text', patch: patchFor('const x = 1;'), full: false });
    show('a.ts');
    await waitFor(() => expect(container.textContent).toContain('const x'));
    expect(container.textContent).not.toContain('Renamed');
  });

  it('体积取不到时（已删除的文件）不把 0 说成 1 KB——两个 reason 都是', async () => {
    ready('gone.txt', { kind: 'too-large', size: 0, reason: 'lines' });
    show('gone.txt');
    await waitFor(() => expect(container.textContent).toContain('Too many lines'));
    expect(container.textContent).not.toContain('KB');

    ready('also-gone.txt', { kind: 'too-large', size: 0, reason: 'size' });
    show('also-gone.txt');
    await waitFor(() => expect(container.textContent).toContain('Diff too large'));
    expect(container.textContent).not.toContain('KB');
    expect(container.textContent).not.toContain('MB');
  });

  it('同一个文件换补丁：容器留在原地，不卸载重挂', async () => {
    ready('a.ts', { kind: 'text', patch: patchFor('const first = 1;'), full: false });
    show('a.ts');
    await waitFor(() => expect(container.textContent).toContain('const first'));
    const before = payloadNode();

    ready('a.ts', { kind: 'text', patch: patchFor('const second = 2;'), full: false });
    await waitFor(() => expect(container.textContent).toContain('const second'));

    expect(payloadNode()).toBe(before);
    expect(container.textContent).not.toContain('const first');
    expect(container.querySelectorAll('table')).toHaveLength(4);
  });

  it('面板变窄变宽：版式跟着换，容器仍留在原地', async () => {
    activeGroup.value.width.value = 700;
    ready('a.ts', { kind: 'text', patch: patchFor('const first = 1;'), full: false });
    show('a.ts');
    await waitFor(() => expect(container.querySelectorAll('table')).toHaveLength(2));
    const before = payloadNode();
    expect(container.querySelectorAll('[data-diff-side]')).toHaveLength(0);

    activeGroup.value.width.value = 1400;
    await waitFor(() => expect(container.querySelectorAll('[data-diff-side]')).toHaveLength(2));

    expect(payloadNode()).toBe(before);
    expect(container.textContent).toContain('const first');
  });

  it('手动切版式：就地重画成另一种，容器仍留在原地', async () => {
    activeGroup.value.width.value = 1400;
    ready('a.ts', { kind: 'text', patch: patchFor('const first = 1;'), full: false });
    show('a.ts');
    await waitFor(() => expect(container.querySelectorAll('[data-diff-side]')).toHaveLength(2));
    const before = payloadNode();

    toggleDiffOutputFormat(activeGroup.value.format);
    await waitFor(() => expect(container.querySelectorAll('table')).toHaveLength(2));
    expect(container.querySelectorAll('[data-diff-side]')).toHaveLength(0);
    expect(payloadNode()).toBe(before);
  });
});

describe('没改的行：折起与展开', () => {
  const patch20 = (full: boolean) => {
    const lines = Array.from({ length: 20 }, (_, i) => i + 1);
    const changed = (n: number) => n === 5 || n === 13;
    const body = (from: number, to: number) =>
      lines
        .slice(from - 1, to)
        .flatMap((n) => (changed(n) ? [`-${n}`, `+${n}!`] : [` ${n}`]))
        .join('\n');
    const head =
      'diff --git a/f.txt b/f.txt\nindex 1111111..2222222 100644\n--- a/f.txt\n+++ b/f.txt\n';
    return full
      ? `${head}@@ -1,20 +1,20 @@\n${body(1, 20)}\n`
      : `${head}@@ -2,7 +2,7 @@\n${body(2, 8)}\n@@ -10,7 +10,7 @@\n${body(10, 16)}\n`;
  };
  const gapRows = () => [...container.querySelectorAll('tr[data-line="hunk"] > .diff-code')];
  const gapTexts = () => gapRows().map((row) => row.textContent?.trim());
  const gapButtons = () => [
    ...container.querySelectorAll<HTMLButtonElement>('tr[data-line="hunk"] button'),
  ];
  const codeTexts = () =>
    [...container.querySelectorAll('[data-code]')].map((code) => code.textContent);

  let calls: string[];
  let fullResponse: DiffPayload;

  beforeEach(() => {
    resetEditors();
    repoState.value = repo({ files: [file({ path: 'f.txt', unstaged: 'M' })] });
    openPinned('diff', 'f.txt');
    fullResponse = { kind: 'text', patch: patch20(true), full: true };
    calls = stubJsonBy((url) => ({
      payload:
        url.searchParams.get('fullContext') === '1'
          ? fullResponse
          : { kind: 'text', patch: patch20(false), full: false },
    }));
  });

  afterEach(() => {
    resetEditors();
    repoState.value = null;
    vi.unstubAllGlobals();
  });

  it('不画 `@@` 那一行：hunk 之前、之间折成 N hidden lines，末尾数不出来的写 Show remaining lines', async () => {
    activeGroup.value.width.value = 700;
    ready('f.txt', { kind: 'text', patch: patch20(false), full: false });
    show('f.txt');
    await waitFor(() => expect(gapRows()).toHaveLength(3));
    expect(gapTexts()).toEqual(['1 hidden line', '1 hidden line', 'Show remaining lines']);
    expect(container.textContent).not.toContain('@@');
    expect(gapButtons()).toHaveLength(3);
  });

  it('3 行上下文时点开一段：去要整份上下文，回来后只展开点的那一段', async () => {
    activeGroup.value.width.value = 700;
    ready('f.txt', { kind: 'text', patch: patch20(false), full: false });
    show('f.txt');
    await waitFor(() => expect(gapButtons()).toHaveLength(3));

    gapButtons()[1]?.click();
    expect(contextOf(editors.value[0] as (typeof editors.value)[number])).toBe('full');
    await waitFor(() => expect(calls.some((url) => url.includes('fullContext=1'))).toBe(true));
    await waitFor(() => expect(gapTexts()).toEqual(['1 hidden line', '4 hidden lines']));
    expect(codeTexts()).toContain('9');
    expect(codeTexts()).not.toContain('1');
  });

  it('点过、整份上下文还没回来时那一行是 Loading…，不可再点', async () => {
    activeGroup.value.width.value = 700;
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    ready('f.txt', { kind: 'text', patch: patch20(false), full: false });
    show('f.txt');
    await waitFor(() => expect(gapButtons()).toHaveLength(3));

    gapButtons()[0]?.click();
    await waitFor(() => expect(gapTexts()[0]).toBe('Loading…'));
    expect(gapButtons()).toHaveLength(2);
  });

  it('整份上下文过不了闸：tab 记成 unavailable，所有折叠行只是文本', async () => {
    activeGroup.value.width.value = 700;
    fullResponse = { kind: 'text', patch: patch20(false), full: false };
    ready('f.txt', { kind: 'text', patch: patch20(false), full: false });
    show('f.txt');
    await waitFor(() => expect(gapButtons()).toHaveLength(3));

    gapButtons()[0]?.click();
    await waitFor(() =>
      expect(contextOf(editors.value[0] as (typeof editors.value)[number])).toBe('unavailable'),
    );
    await waitFor(() => expect(gapButtons()).toHaveLength(0));
    expect(gapTexts()).toEqual([
      '1 hidden line · too large to expand',
      '1 hidden line · too large to expand',
      'Remaining lines · too large to expand',
    ]);
  });

  it('已经是整份上下文时点开是即时的，不再发请求', async () => {
    activeGroup.value.width.value = 700;
    ready('f.txt', { kind: 'text', patch: patch20(true), full: true });
    show('f.txt');
    await waitFor(() =>
      expect(gapTexts()).toEqual(['1 hidden line', '1 hidden line', '4 hidden lines']),
    );

    gapButtons()[2]?.click();
    await waitFor(() => expect(gapRows()).toHaveLength(2));
    expect(codeTexts()).toEqual(expect.arrayContaining(['17', '18', '19', '20']));
    expect(calls).toHaveLength(0);
  });

  it('切了忽略空白：记着的展开一律作废——同一个旧侧行号在 `-w` 下可能是另一段', async () => {
    activeGroup.value.width.value = 700;
    ready('f.txt', { kind: 'text', patch: patch20(true), full: true });
    show('f.txt');
    await waitFor(() => expect(gapButtons()).toHaveLength(3));
    gapButtons()[1]?.click();
    await waitFor(() => expect(gapRows()).toHaveLength(2));

    ready('f.txt', { kind: 'text', patch: patch20(true), full: true }, null, {
      ignoreWhitespace: true,
      fullContext: true,
    });
    await waitFor(() => expect(gapRows()).toHaveLength(3));
    expect(codeTexts()).not.toContain('9');
  });

  it('那一行已不在变更列表里（两次刷新之间）：点了不改档、不发请求，也不停在 Loading…', async () => {
    activeGroup.value.width.value = 700;
    repoState.value = repo({ files: [] });
    ready('f.txt', { kind: 'text', patch: patch20(false), full: false });
    show('f.txt');
    await waitFor(() => expect(gapButtons()).toHaveLength(3));

    gapButtons()[0]?.click();
    expect(contextOf(editors.value[0] as (typeof editors.value)[number])).toBe('hunks');
    await waitFor(() => expect(gapTexts()[0]).toBe('1 hidden line'));
    expect(calls).toHaveLength(0);
  });

  it('要整份上下文却回来 too-large：同样记成 unavailable——留在 full 就是每个 SSE 白撞两次闸', async () => {
    fullResponse = { kind: 'too-large', size: 6_000_000, reason: 'size' };
    ready('f.txt', { kind: 'text', patch: patch20(false), full: false });
    show('f.txt');
    await waitFor(() => expect(gapButtons()).toHaveLength(3));

    gapButtons()[0]?.click();
    await waitFor(() =>
      expect(contextOf(editors.value[0] as (typeof editors.value)[number])).toBe('unavailable'),
    );
  });

  it('并排时折叠行两侧各占一行，文案与按钮只在旧侧', async () => {
    activeGroup.value.width.value = 1400;
    ready('f.txt', { kind: 'text', patch: patch20(false), full: false });
    show('f.txt');
    await waitFor(() => expect(container.querySelectorAll('[data-diff-side]')).toHaveLength(2));
    const [left, right] = [...container.querySelectorAll('[data-diff-side]')];
    expect(left?.querySelectorAll('tr[data-line="hunk"] button')).toHaveLength(3);
    expect(right?.querySelectorAll('tr[data-line="hunk"]')).toHaveLength(3);
    expect(right?.querySelectorAll('tr[data-line="hunk"] button')).toHaveLength(0);
  });

  it('忽略空白取回来的补丁没有 hunk：说 Only whitespace changes.；关着取的照旧', async () => {
    const empty: DiffPayload = { kind: 'text', patch: '', full: false };
    ready('f.txt', empty, null, { ignoreWhitespace: true, fullContext: false });
    show('f.txt');
    await waitFor(() => expect(container.textContent).toContain('Only whitespace changes.'));

    ready('f.txt', empty);
    await waitFor(() => expect(container.textContent).toContain('File without changes.'));
  });

  it('忽略空白时只改了权限位：git 仍给文件头，说 File without changes. 而不是空白', async () => {
    const modeOnly: DiffPayload = {
      kind: 'text',
      patch: 'diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n',
      full: false,
    };
    ready('run.sh', modeOnly, null, { ignoreWhitespace: true, fullContext: false });
    show('run.sh');
    await waitFor(() => expect(container.textContent).toContain('File without changes.'));
    expect(container.textContent).not.toContain('Only whitespace changes.');
  });
});
