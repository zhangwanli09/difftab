import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getHljs } from '../../../src/web/diff/hljs';
import { type DiffLine, prepareDiff } from '../../../src/web/diff/render';
import { MAX_WORD_DIFF_LENGTH, unifiedLines } from '../../../src/web/diff/rows';

const TS_PATCH = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 export function greet(name: string): string {
-  return 'hi ' + name;
+  const prefix = \`hello \`;
+  return prefix + name;
 }
`;

const RENAME_PATCH = `diff --git a/src/kept.txt b/src/kept-renamed.txt
similarity index 88%
rename from src/kept.txt
rename to src/kept-renamed.txt
index af8a489..3d3aa51 100644
--- a/src/kept.txt
+++ b/src/kept-renamed.txt
@@ -1,3 +1,3 @@
 line 0
-line 3
+line three, edited
 line 4
`;

const LICENSE_PATCH = `diff --git a/LICENSE b/LICENSE
index 1111111..2222222 100644
--- a/LICENSE
+++ b/LICENSE
@@ -1,2 +1,2 @@
 MIT License
-Copyright (c) 2025
+Copyright (c) 2026
`;

const VUE_PATCH = `diff --git a/src/App.vue b/src/App.vue
index 1111111..2222222 100644
--- a/src/App.vue
+++ b/src/App.vue
@@ -1,12 +1,12 @@
 <script setup lang="ts">
 import { ref } from 'vue'
-const msg = ref('hi')
+const msg = ref('hello')
 </script>
 
 <template>
   <p class="card">{{ msg }}</p>
 </template>
 
 <style scoped>
 .card { color: red; }
 </style>
`;

const ENV_PATCH = `diff --git a/.env b/.env
index 1111111..2222222 100644
--- a/.env
+++ b/.env
@@ -1,3 +1,3 @@
 # local overrides
 API_URL=http://localhost:3000
-DEBUG=false
+DEBUG=true
`;

const PYI_PATCH = `diff --git a/stubs/api.pyi b/stubs/api.pyi
index 1111111..2222222 100644
--- a/stubs/api.pyi
+++ b/stubs/api.pyi
@@ -1,3 +1,3 @@
 from typing import Any
 
-def get(url: str) -> Any: ...
+def get(url: str, timeout: float) -> Any: ...
`;

let host: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
});

const OPTIONS = { ignoreWhitespace: false, full: false } as const;

const hunksOf = (path: string, patch: string) =>
  prepareDiff(path, patch, OPTIONS).flatMap((block) => (block.kind === 'lines' ? [block] : []));

const allLines = (path: string, patch: string): DiffLine[] =>
  hunksOf(path, patch).flatMap((hunk) => unifiedLines(hunk.groups));

const paint = (path: string, patch: string) => {
  host.innerHTML = allLines(path, patch)
    .map((line) => `<span class="hljs ${line.language ?? ''}">${line.html}</span>`)
    .join('\n');
};

const hljsSpanCount = () => host.querySelectorAll('[class*="hljs-"]').length;

describe('prepareDiff', () => {
  it('给代码上色', () => {
    paint('src/a.ts', TS_PATCH);

    expect(host.textContent).toContain('greet');
    expect(hljsSpanCount()).toBeGreaterThan(3);
  });

  it('高亮只做一遍——没有一模一样的 span 套一层', () => {
    paint('src/a.ts', TS_PATCH);
    expect(hljsSpanCount()).toBeGreaterThan(3);

    expect(/<span([^>]*)><span\1>/.exec(host.innerHTML)).toBeNull();

    expect(host.textContent?.match(/const prefix/g) ?? []).toHaveLength(1);
  });

  it('无扩展名文件走 plaintext 兜底，不抛异常也不空白', () => {
    expect(() => paint('LICENSE', LICENSE_PATCH)).not.toThrow();
    expect(host.textContent).toContain('MIT License');
  });

  it.each([
    ['xml', '.hljs-name', 'template'],
    ['ts', '.hljs-keyword', 'script'],
    ['css', '.hljs-attribute', 'style'],
  ])('.vue 的 %s 段落到 %s（区块：%s）', (language, token) => {
    paint('src/App.vue', VUE_PATCH);

    expect(host.querySelectorAll(`.hljs.${language}`).length).toBeGreaterThan(0);
    expect(host.querySelectorAll(token).length).toBeGreaterThan(0);
  });

  it.each(['.env', '.env.local', 'apps/web/.env.production'])('%s 走 ini', (path) => {
    paint(path, ENV_PATCH);

    expect(host.querySelectorAll('.hljs.ini').length).toBeGreaterThan(0);
    expect(host.querySelectorAll('.hljs-attr').length).toBeGreaterThan(0);
    expect(host.querySelectorAll('.hljs-comment').length).toBeGreaterThan(0);
  });

  it('.pyi 走 python——语言判据的第三道（上游那张 languagesToExt）也在这条路上', () => {
    paint('stubs/api.pyi', PYI_PATCH);

    expect(host.querySelectorAll('.hljs.python').length).toBeGreaterThan(0);
    expect(host.querySelectorAll('.hljs-keyword').length).toBeGreaterThan(0);
  });

  it('重命名的补丁是一份 hunk，正文照常（不退化成全新增）', () => {
    const hunks = hunksOf('src/kept-renamed.txt', RENAME_PATCH);

    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.groups.filter((g) => g.kind === 'context')).toHaveLength(2);
    paint('src/kept-renamed.txt', RENAME_PATCH);
    expect(host.textContent).toContain('line three, edited');
  });

  it('配上对的一删一增带词级标记，多出来的那行不带', () => {
    const [hunk] = hunksOf('src/a.ts', TS_PATCH);
    const change = hunk?.groups.find((g) => g.kind === 'change');
    if (change?.kind !== 'change') throw new Error('补丁里应当有一组改动');

    expect(change.deleted).toHaveLength(1);
    expect(change.inserted).toHaveLength(2);
    expect(change.deleted[0]?.html).toMatch(/<del\b/);
    expect(change.inserted[0]?.html).toMatch(/<ins\b/);
    expect(change.inserted[1]?.html).not.toMatch(/<ins\b/);
    const plain = (html = '') => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'");
    expect(plain(change.deleted[0]?.html)).toBe("  return 'hi ' + name;");
  });

  it('超长的一对不算词级差异，只有整行底色', () => {
    const long = 'x'.repeat(MAX_WORD_DIFF_LENGTH + 1);
    const patch = `--- a/a.txt
+++ b/a.txt
@@ -1 +1 @@
-${long}
+${long}y
`;
    const [line] = allLines('a.txt', patch);

    expect(line?.kind).toBe('delete');
    expect(line?.html).not.toMatch(/<del\b/);
  });
});

describe('折着的行不上色', () => {
  it('整份上下文里折起来的那几段，读到 html 之前一次 hljs 都不跑', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `const v${i + 1} = ${i + 1};`);
    const body = lines.map((line, i) => (i === 19 ? `-${line}\n+${line} // edited` : ` ${line}`));
    const patch = `--- a/a.ts\n+++ b/a.ts\n@@ -1,40 +1,40 @@\n${body.join('\n')}\n`;
    const highlight = vi.spyOn(getHljs(), 'highlight');
    try {
      const blocks = prepareDiff('a.ts', patch, { ignoreWhitespace: false, full: true });
      const gaps = blocks.flatMap((block) => (block.kind === 'gap' ? [block] : []));
      expect(gaps.map((gap) => gap.lines.length)).toEqual([16, 17]);
      expect(highlight).not.toHaveBeenCalled();

      for (const block of blocks) {
        if (block.kind === 'lines') for (const line of unifiedLines(block.groups)) void line.html;
      }
      expect(highlight).toHaveBeenCalledTimes(8);
      void gaps[0]?.lines[0]?.html;
      expect(highlight).toHaveBeenCalledTimes(9);
    } finally {
      highlight.mockRestore();
    }
  });
});
