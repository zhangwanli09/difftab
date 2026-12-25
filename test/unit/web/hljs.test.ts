import { getLanguage as upstreamExtensionLanguage } from 'diff2html/lib-esm/ui/js/highlight.js-helpers.js';
import { describe, expect, it } from 'vitest';
import {
  createLineLanguage,
  EXTRA_ALIASES,
  getHljs,
  languageOf,
  REGISTERED_LANGUAGES,
} from '../../../src/web/diff/hljs';

const EXPECTED = [
  'bash',
  'c',
  'cpp',
  'csharp',
  'css',
  'go',
  'ini',
  'java',
  'javascript',
  'json',
  'kotlin',
  'markdown',
  'php',
  'plaintext',
  'python',
  'ruby',
  'rust',
  'scss',
  'sql',
  'swift',
  'typescript',
  'xml',
  'yaml',
];

describe('hljs 语言装配', () => {
  it('注册结果与清单逐字相等——多一个少一个都失败', () => {
    const actual = getHljs().listLanguages().slice().sort();
    expect(actual).toEqual(EXPECTED.slice().sort());
    expect(REGISTERED_LANGUAGES.slice().sort()).toEqual(actual);
  });

  it('plaintext 兜底可用——这是清单外语言不炸整个视图的前提', () => {
    const hljs = getHljs();
    expect(hljs.getLanguage('plaintext')).toBeDefined();
    expect(() =>
      hljs.highlight('LICENSE has no extension', { language: 'plaintext' }),
    ).not.toThrow();
  });

  it('别名随主模块生效，不需要也不存在单独的模块', () => {
    const hljs = getHljs();
    for (const alias of ['jsx', 'tsx', 'toml', 'html']) {
      expect(hljs.getLanguage(alias), `别名 ${alias} 未生效`).toBeDefined();
    }
  });
});

describe('languageOf', () => {
  it('补漏表的值全都在注册清单里', () => {
    const targets = Object.values(EXTRA_ALIASES);
    expect(targets.length).toBeGreaterThan(0);
    for (const language of targets) {
      expect(REGISTERED_LANGUAGES, `${language} 不在注册清单里`).toContain(language);
    }
  });

  it('补漏表里没有第三道已经判得对的条目', () => {
    for (const [ext, ours] of Object.entries(EXTRA_ALIASES)) {
      const upstream = upstreamExtensionLanguage(ext);
      const third = getHljs().getLanguage(upstream) ? upstream : 'plaintext';
      expect(third, `${ext} 交给第三道就够了，不该进补漏表`).not.toBe(ours);
    }
  });

  it.each([
    ['src/App.vue', 'xml'],
    ['Widget.svelte', 'xml'],
    ['pages/index.astro', 'xml'],
    ['.env', 'ini'],
    ['.env.local', 'ini'],
    ['apps/web/.env.production', 'ini'],
    ['gradle.properties', 'ini'],
  ])('%s → %s', (path, language) => {
    expect(languageOf(path)).toBe(language);
  });

  it.each([
    ['src/a.ts', 'ts'],
    ['src/a.tsx', 'tsx'],
    ['scripts/x.mjs', 'mjs'],
    ['Cargo.toml', 'toml'],
    ['.github/workflows/ci.yml', 'yml'],
  ])('%s → %s（模块自带别名，不进补漏表）', (path, alias) => {
    expect(languageOf(path)).toBe(alias);
    expect(getHljs().getLanguage(alias)).toBeDefined();
    expect(EXTRA_ALIASES).not.toHaveProperty(alias);
  });

  it.each([
    ['types.pyi', 'python'],
    ['data.jsonl', 'json'],
    ['tasks.rake', 'ruby'],
    ['schema.mysql', 'sql'],
    ['legacy.es6', 'javascript'],
  ])('%s → %s（上游那张 languagesToExt 兜底）', (path, language) => {
    expect(languageOf(path)).toBe(language);
  });

  it('两边都认的扩展名按我们的判：gradle.properties → ini 而不是 plaintext', () => {
    expect(languageOf('gradle.properties')).toBe('ini');
  });

  it.each(['lua', 'dockerfile', 'r'])(
    '.%s → plaintext（上游认得，但那个模块我们没注册）',
    (ext) => {
      expect(upstreamExtensionLanguage(ext)).not.toBe('plaintext');
      expect(getHljs().getLanguage(upstreamExtensionLanguage(ext))).toBeUndefined();
      expect(languageOf(`file.${ext}`)).toBe('plaintext');
    },
  );

  it.each(['LICENSE', 'notes.unknown-ext', 'a/b/Dockerfile'])('%s → plaintext 兜底', (path) => {
    expect(languageOf(path)).toBe('plaintext');
  });

  it.each(['a.constructor', 'a.toString', 'a.hasOwnProperty', 'a.__proto__'])(
    '%s 不抛，退回 plaintext（表撞上 Object.prototype 的键）',
    (path) => {
      expect(() => languageOf(path)).not.toThrow();
      expect(languageOf(path)).toBe('plaintext');
    },
  );

  it('.env 那条规则只多认一段，且那一段不含点', () => {
    expect(languageOf('.env.d.ts')).toBe('ts');
    expect(languageOf('.env.local')).toBe('ini');
    expect(languageOf('.env')).toBe('ini');
  });
});

describe('createLineLanguage', () => {
  const SFC_LINES = [
    ['<script setup lang="ts">', 'xml'],
    ["import { ref } from 'vue'", 'ts'],
    ['const n = ref(0)', 'ts'],
    ['</script>', 'xml'],
    ['', 'xml'],
    ['<template>', 'xml'],
    ['  <div :class="c">{{ n }}</div>', 'xml'],
    ['</template>', 'xml'],
    ['<style scoped>', 'xml'],
    ['.card { color: red; }', 'css'],
    ['</style>', 'xml'],
  ] as const;

  it('.vue：按区块换语言，标签行自己仍是 xml', () => {
    const languageAt = createLineLanguage('src/App.vue');
    for (const [text, language] of SFC_LINES) {
      expect(languageAt(text), `「${text}」判错了`).toBe(language);
    }
  });

  it('lang 属性走同一条 languageOf；判不出来时退回区块默认值而不是 plaintext', () => {
    const ts = createLineLanguage('a.vue');
    ts('<script lang="ts">');
    expect(ts('const x = 1')).toBe('ts');

    const scss = createLineLanguage('a.vue');
    scss('<style lang="scss">');
    expect(scss('.a { .b { color: red } }')).toBe('scss');

    const pug = createLineLanguage('a.vue');
    pug('<template lang="pug">');
    expect(pug('div.card')).toBe('xml');

    const js = createLineLanguage('a.vue');
    js('<script setup>');
    expect(js('const x = 1')).toBe('javascript');
  });

  it('一行开闭的区块不进入那个区块——外置块写法之后不能整份变 JS', () => {
    const languageAt = createLineLanguage('a.vue');
    expect(languageAt('<script src="./App.js"></script>')).toBe('xml');
    expect(languageAt('<div>x</div>')).toBe('xml');

    expect(languageAt('<style scoped>.a { color: red }</style>')).toBe('xml');
    expect(languageAt('<p>y</p>')).toBe('xml');

    languageAt('<script setup>');
    expect(languageAt('const x = 1')).toBe('javascript');
  });

  it('看不见起始标签的 hunk 保守停在 base——猜错语言比没颜色更糟', () => {
    const languageAt = createLineLanguage('a.vue');
    expect(languageAt('  const x = 1')).toBe('xml');
    expect(languageAt('  return x')).toBe('xml');
  });

  it.each(['a.vue', 'a.svelte', 'a.astro'])('%s 启用区块状态机', (path) => {
    const languageAt = createLineLanguage(path);
    expect(languageAt('<template>')).toBe('xml');
    languageAt('<style>');
    expect(languageAt('.a { color: red }')).toBe('css');
  });

  it('xaml 同样映射到 xml，但不进状态机——它不是三段式组件', () => {
    expect(languageOf('Window.xaml')).toBe('xml');
    const languageAt = createLineLanguage('Window.xaml');
    languageAt('<style>');
    expect(languageAt('.a { color: red }')).toBe('xml');
  });

  it('非 SFC 的文件从头到尾一个语言——不为它跑状态机', () => {
    const languageAt = createLineLanguage('src/a.ts');
    for (const text of ['const a = 1', '<script setup>', 'const b = 2']) {
      expect(languageAt(text)).toBe('ts');
    }
  });
});
