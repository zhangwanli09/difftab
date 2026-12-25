import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchState } from '../../../src/server/shared/protocol';
import { App } from '../../../src/web/components/App';
import { WatchBadge } from '../../../src/web/components/WatchBadge';
import { loadError, repoState } from '../../../src/web/state/store';
import { hideHistory, resetEditors } from './helpers';

let container: HTMLElement;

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

const textOf = (node: Element | null): string =>
  (node?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('WatchBadge', () => {
  it('降级为轮询时标注出来', () => {
    render(<WatchBadge watch={{ mode: 'polling', tier: 'C' }} />, container);
    expect(textOf(container)).toContain('Polling');
  });

  it('原生监听时什么都不画', () => {
    render(<WatchBadge watch={{ mode: 'native', tier: 'A' }} />, container);
    expect(textOf(container)).toBe('');
  });

  it('判据是 mode 不是 tier', () => {
    render(<WatchBadge watch={{ mode: 'native', tier: 'C' } as WatchState} />, container);
    expect(textOf(container)).toBe('');

    render(<WatchBadge watch={{ mode: 'polling', tier: 'A' }} />, container);
    expect(textOf(container)).toContain('Polling');
  });
});

describe('App 的状态条', () => {
  it('降级标注真的挂在状态条上，且跟着 state 变', async () => {
    render(<App />, container);
    const footer = () => container.querySelector('footer');

    repoState.value = {
      repoName: 'demo',
      branch: { head: 'main', detached: false, upstream: null },
      files: [],
      watch: { mode: 'native', tier: 'A' },
    };
    await vi.waitFor(() => expect(textOf(footer())).toContain('main'), { interval: 5 });
    expect(textOf(footer())).not.toContain('Polling');

    repoState.value = {
      repoName: 'demo',
      branch: { head: 'main', detached: false, upstream: null },
      files: [],
      watch: { mode: 'polling', tier: 'A' },
    };
    await vi.waitFor(() => expect(textOf(footer())).toContain('Polling'), { interval: 5 });
  });
});
