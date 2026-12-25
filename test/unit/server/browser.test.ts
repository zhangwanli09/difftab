import { describe, expect, test } from 'vitest';
import { browserCommand, browserDisabled } from '../../../src/server/cli/browser.ts';

const URL_ = 'http://127.0.0.1:51234/?token=51234.abc';

describe('browserCommand', () => {
  test('三个平台各自的固定命令', () => {
    expect(browserCommand('darwin', URL_)).toEqual({ command: 'open', args: [URL_] });
    expect(browserCommand('linux', URL_)).toEqual({ command: 'xdg-open', args: [URL_] });
    expect(browserCommand('win32', URL_)).toEqual({
      command: 'cmd',
      args: ['/c', 'start', '', URL_],
    });
  });

  test('已知平台之外一律走 xdg-open，不会落到某个「什么都不做」的分支', () => {
    for (const platform of ['freebsd', 'openbsd', 'sunos', 'aix'] as const) {
      expect(browserCommand(platform, URL_).command).toBe('xdg-open');
    }
  });

  test('参数里除 URL 外没有别的东西——Windows 的三个是固定前缀，不含任何输入', () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      const { args } = browserCommand(platform, URL_);
      expect(args.filter((a) => a === URL_)).toHaveLength(1);
      expect(args.every((a) => a === URL_ || ['/c', 'start', ''].includes(a))).toBe(true);
    }
  });
});

test('CI 与冷启动测量里能关掉拉起浏览器', () => {
  expect(browserDisabled({ DIFFTAB_NO_OPEN: '1' })).toBe(true);
  expect(browserDisabled({})).toBe(false);
});
