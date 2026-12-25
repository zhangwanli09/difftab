import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RepoState } from '../../../src/server/shared/protocol';
import { repoState } from '../../../src/web/state/store';
import { syncDocumentTitle, titleFor } from '../../../src/web/state/title';

const stateWith = (repoName: string): RepoState => ({
  repoName,
  branch: { head: 'main', detached: false, upstream: null },
  files: [],
  watch: { mode: 'native', tier: 'A' },
});

afterEach(() => {
  repoState.value = null;
});

describe('titleFor', () => {
  it('仓库名排在产品名之前——标签压窄时从尾部截断，认项目靠的是前半段', () => {
    expect(titleFor('my-app')).toBe('my-app · difftab');
  });

  it('空串退回纯产品名——不编一个占位名出来', () => {
    expect(titleFor('')).toBe('difftab');
  });

  it('中文目录名原样进标题——仓库名是用户数据，不受「界面文案一律英文」约束', () => {
    expect(titleFor('我的项目')).toBe('我的项目 · difftab');
  });
});

describe('syncDocumentTitle', () => {
  it('第一份状态到之前保持纯产品名，到了之后带上仓库名', () => {
    const stop = syncDocumentTitle();
    try {
      expect(document.title).toBe('difftab');

      repoState.value = stateWith('my-app');
      expect(document.title).toBe('my-app · difftab');
    } finally {
      stop();
    }
  });

  it('仓库名没变的刷新不重写标题——computed 去重，SSE 事件密集时不白写', () => {
    const stop = syncDocumentTitle();
    const setTitle = vi.spyOn(document, 'title', 'set');
    try {
      repoState.value = stateWith('my-app');
      expect(setTitle).toHaveBeenCalledTimes(1);

      repoState.value = stateWith('my-app');
      expect(setTitle).toHaveBeenCalledTimes(1);
    } finally {
      setTitle.mockRestore();
      stop();
    }
  });

  it('后续每次刷新都跟着走——SSE 的 change 会整份换掉 repoState', () => {
    const stop = syncDocumentTitle();
    try {
      repoState.value = stateWith('my-app');
      repoState.value = stateWith('another-repo');
      expect(document.title).toBe('another-repo · difftab');

      stop();
      repoState.value = stateWith('ignored');
      expect(document.title).toBe('another-repo · difftab');
    } finally {
      stop();
    }
  });
});
