import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cycleTheme, syncDocumentTheme, themePreference } from '../../../src/web/state/theme';

const STORAGE_KEY = 'difftab:theme';

let dispose: (() => void) | undefined;

function wire(): void {
  dispose = syncDocumentTheme();
}

beforeEach(() => {
  document.documentElement.removeAttribute('data-theme');
  localStorage.clear();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  themePreference.value = 'system';
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('档位循环', () => {
  it('system → light → dark → system——三档闭环，点得回「跟随系统」', () => {
    expect(themePreference.value).toBe('system');
    cycleTheme();
    expect(themePreference.value).toBe('light');
    cycleTheme();
    expect(themePreference.value).toBe('dark');
    cycleTheme();
    expect(themePreference.value).toBe('system');
  });
});

describe('落到 <html> 上', () => {
  it('跟随系统时 data-theme 属性不存在——缺省即跟随，不写 "system"', () => {
    wire();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('手动档写成 data-theme=light / dark', () => {
    wire();

    themePreference.value = 'light';
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    themePreference.value = 'dark';
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('切回跟随系统时属性被删掉，不是留一个空值', () => {
    wire();
    themePreference.value = 'dark';

    themePreference.value = 'system';
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

describe('跨会话保持', () => {
  it('手动档落盘，跟随系统则把那一项删掉', () => {
    wire();

    themePreference.value = 'dark';
    expect(localStorage.getItem(STORAGE_KEY)).toBe('dark');

    themePreference.value = 'system';
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('下次打开读回上次的选择', () => {
    localStorage.setItem(STORAGE_KEY, 'dark');
    wire();
    expect(themePreference.value).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('接线时不写存储——读回来的值没必要再写一遍', () => {
    localStorage.setItem(STORAGE_KEY, 'light');
    const setItem = vi.spyOn(localStorage, 'setItem');
    const removeItem = vi.spyOn(localStorage, 'removeItem');

    wire();

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
  });

  it('脏值退回跟随系统，而且不清掉它——这条路径对存储的唯一诉求是别把页面搞坏', () => {
    localStorage.setItem(STORAGE_KEY, 'midnight');
    wire();

    expect(themePreference.value).toBe('system');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('midnight');
  });

  it('存的是 "system" 这种旧写法同样退回跟随系统', () => {
    localStorage.setItem(STORAGE_KEY, 'system');
    wire();
    expect(themePreference.value).toBe('system');
  });
});

describe('localStorage 不可用', () => {
  it('读抛异常时退回跟随系统，而不是整页白屏', () => {
    localStorage.setItem(STORAGE_KEY, 'dark');
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    expect(() => wire()).not.toThrow();
    expect(themePreference.value).toBe('system');
  });

  it('写抛异常时属性照常落下——按钮还能用，只是刷新后不记得', () => {
    wire();
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    expect(() => {
      themePreference.value = 'dark';
    }).not.toThrow();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
