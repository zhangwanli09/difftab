import { describe, expect, test } from 'vitest';
import { createIsIgnored, isIgnored } from '../../../src/server/watch/ignore.ts';

describe('isIgnored 是逐段匹配', () => {
  test('嵌套路径命中——basename 模式正是在这里失效的', () => {
    expect(isIgnored('node_modules/.bin/foo')).toBe(true);
    expect(isIgnored('node_modules/pkg/lib/index.js')).toBe(true);
    expect(isIgnored('packages/web/node_modules/pkg/index.js')).toBe(true);
    expect(isIgnored('node_modules')).toBe(true);
  });

  test('清单里的其余几个同样逐段生效', () => {
    for (const path of ['dist/main.js', 'a/b/target/debug/x', '.next/cache/y', 'web/build/z']) {
      expect(isIgnored(path)).toBe(true);
    }
    expect(isIgnored('.git/objects/ab/cdef')).toBe(true);
  });

  test('反斜杠路径同样切开——Windows 的原生 watcher 给的就是它', () => {
    expect(isIgnored('node_modules\\pkg\\index.js')).toBe(true);
    expect(isIgnored('packages\\web\\node_modules\\x')).toBe(true);
  });

  test('只匹配整段，不匹配前缀——否则会误伤用户自己的文件', () => {
    expect(isIgnored('src/node_modules_shim.ts')).toBe(false);
    expect(isIgnored('src/distribute.ts')).toBe(false);
    expect(isIgnored('my-build/x.ts')).toBe(false);
    expect(isIgnored('src/a.ts')).toBe(false);
    expect(isIgnored('README.md')).toBe(false);
  });
});

describe('大小写按平台归一', () => {
  test('macOS / Windows 归一，对齐 ignore 内部的 nocase', () => {
    for (const platform of ['darwin', 'win32']) {
      expect(createIsIgnored(platform)('Node_Modules/pkg/x.js')).toBe(true);
      expect(createIsIgnored(platform)('DIST/main.js')).toBe(true);
    }
  });

  test('Linux 原样比较——那里 Node_Modules 是另一个目录', () => {
    expect(createIsIgnored('linux')('Node_Modules/pkg/x.js')).toBe(false);
    expect(createIsIgnored('linux')('node_modules/pkg/x.js')).toBe(true);
  });
});
