import { afterEach, expect, it, vi } from 'vitest';

async function reload() {
  vi.resetModules();
  return import('../../../src/web/state/store');
}

afterEach(() => {
  localStorage.clear();
});

it('刷新后分别恢复自动换行和隐藏空白差异，关闭后也能记住', async () => {
  let store = await reload();
  store.toggleWordWrap();
  store.toggleIgnoreWhitespace();

  store = await reload();
  expect(store.wordWrap.value).toBe(true);
  expect(store.ignoreWhitespace.value).toBe(true);
  store.toggleWordWrap();

  store = await reload();
  expect(store.wordWrap.value).toBe(false);
  expect(store.ignoreWhitespace.value).toBe(true);
  store.toggleIgnoreWhitespace();

  store = await reload();
  expect(store.ignoreWhitespace.value).toBe(false);
});

it('无效的开关值按默认关闭处理', async () => {
  localStorage.setItem('difftab:word-wrap', 'invalid');
  localStorage.setItem('difftab:ignore-whitespace', 'invalid');
  const store = await reload();
  expect(store.wordWrap.value).toBe(false);
  expect(store.ignoreWhitespace.value).toBe(false);
});
