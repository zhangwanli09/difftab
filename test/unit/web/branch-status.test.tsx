import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../src/web/components/App';
import { BranchStatus } from '../../../src/web/components/BranchStatus';
import { loadError, repoState } from '../../../src/web/state/store';
import { branch, hideHistory, resetEditors } from './helpers';

let container: HTMLElement;

const waitFor = (assert: () => void) => vi.waitFor(assert, { interval: 5 });

beforeEach(() => {
  hideHistory();
  document.body.innerHTML = '';
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  render(null, container);
  repoState.value = null;
  loadError.value = null;
  resetEditors();
});

function textOf(node: Element | null): string {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('BranchStatus', () => {
  it('无上游时展示「无上游」，而不是 0/0', () => {
    render(<BranchStatus branch={branch({ head: 'feature/no-upstream' })} />, container);
    const text = textOf(container);

    expect(text).toContain('feature/no-upstream');
    expect(text).toContain('no upstream');
    expect(text).not.toMatch(/[↑↓]/);
  });

  it('有上游时 ahead/behind 与 `git status` 的 `# branch.ab +2 -1` 一致', () => {
    render(
      <BranchStatus branch={branch({ upstream: { name: 'origin/main', ahead: 2, behind: 1 } })} />,
      container,
    );
    const text = textOf(container);

    expect(text).toContain('main');
    expect(text).toContain('2↑');
    expect(text).toContain('1↓');
    expect(text).not.toContain('no upstream');
    expect(text).toMatch(/1↓\s*2↑/);
  });

  it('有上游且已同步时展示 0↓ 0↑，两个 0 都不省', () => {
    render(
      <BranchStatus branch={branch({ upstream: { name: 'origin/main', ahead: 0, behind: 0 } })} />,
      container,
    );
    const text = textOf(container);

    expect(text).toContain('0↑');
    expect(text).toContain('0↓');
    expect(text).not.toContain('no upstream');
  });

  it('取不到分支名时给一句话，不是一段空白', () => {
    render(<BranchStatus branch={branch({ head: '' })} />, container);
    expect(textOf(container)).toContain('Unknown branch');
  });
});

describe('BranchStatus 的分支图标', () => {
  it.each([
    ['有分支名', branch()],
    ['detached', branch({ head: '(detached)', detached: true })],
    ['取不到分支名', branch({ head: '' })],
  ])('%s 时都画出图标，且不进无障碍树', (_case, state) => {
    render(<BranchStatus branch={state} />, container);
    const icon = container.querySelector('svg');

    expect(icon).not.toBe(null);
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.classList.contains('shrink-0')).toBe(true);
    expect(icon?.classList.contains('self-center')).toBe(true);
  });
});

describe('BranchStatus 的降级标注', () => {
  it('detached 时不把 git 的字面量 `(detached)` 当分支名画出去', () => {
    render(<BranchStatus branch={branch({ head: '(detached)', detached: true })} />, container);
    const text = textOf(container);

    expect(text).not.toContain('(detached)');
    expect(text).toContain('Detached HEAD');
    expect(text).not.toContain('no upstream');
    expect(text).not.toMatch(/[↑↓]/);
  });

  it('detached 但确实有 ahead/behind 时照样画出来', () => {
    render(
      <BranchStatus
        branch={branch({
          head: '(detached)',
          detached: true,
          upstream: { name: 'origin/main', ahead: 1, behind: 2 },
        })}
      />,
      container,
    );
    const text = textOf(container);
    expect(text).toContain('1↑');
    expect(text).toContain('2↓');
  });

  it.each([
    ['rebase', 'Rebasing'],
    ['merge', 'Merging'],
    ['am', 'Applying patches'],
    ['cherry-pick', 'Cherry-picking'],
    ['revert', 'Reverting'],
    ['bisect', 'Bisecting'],
  ] as const)('operation=%s 标成「%s」', (operation, label) => {
    render(<BranchStatus branch={branch({ operation })} />, container);
    expect(textOf(container)).toContain(label);
  });

  it('没有进行中的操作时一个标签都不画', () => {
    render(<BranchStatus branch={branch()} />, container);
    const text = textOf(container);
    for (const label of [
      'Rebasing',
      'Merging',
      'Applying patches',
      'Cherry-picking',
      'Reverting',
      'Bisecting',
    ]) {
      expect(text).not.toContain(label);
    }
  });

  it('rebase 停在半路时，detached 与「变基中」同时画出来', () => {
    render(
      <BranchStatus branch={branch({ head: '(detached)', detached: true, operation: 'rebase' })} />,
      container,
    );
    const text = textOf(container);
    expect(text).toContain('Detached HEAD');
    expect(text).toContain('Rebasing');
  });
});

describe('App 的状态条', () => {
  it('拿到 state 之后才画分支，且画的是 state 里的那一份', async () => {
    render(<App />, container);

    expect(container.querySelector('footer')).toBe(null);

    repoState.value = {
      repoName: 'demo',
      branch: branch({
        head: 'release/1.0',
        upstream: { name: 'origin/main', ahead: 3, behind: 0 },
      }),
      files: [],
      watch: { mode: 'native', tier: 'A' },
    };
    await waitFor(() => {
      const text = textOf(container.querySelector('footer'));
      expect(text).toContain('release/1.0');
      expect(text).toContain('3↑');
      expect(text).toContain('0↓');
    });
  });
});
