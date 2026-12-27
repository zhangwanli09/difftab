import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FilePayload } from '../../../src/server/shared/protocol';
import { FileView } from '../../../src/web/components/FileView';
import { renderMarkdown, resolveRelative } from '../../../src/web/components/MarkdownView';
import { activeEditor, editors, openEditor, setReveal } from '../../../src/web/state/editors';
import { markdownPreview } from '../../../src/web/state/store';
import { resetEditors, setFileState, stubJson, waitFor } from './helpers';

function dom(markdown: string, path = 'docs/guide.md'): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderMarkdown(path, markdown);
  return host;
}

describe('renderMarkdown', () => {
  it('GFM：标题、表格、删除线、任务列表（勾选框只读）', () => {
    const host = dom(
      '# Title\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n~~gone~~\n\n- [x] done\n- [ ] todo\n',
    );
    expect(host.querySelector('h1')?.textContent).toBe('Title');
    expect(host.querySelectorAll('td')).toHaveLength(2);
    expect(host.querySelector('del')?.textContent).toBe('gone');
    const boxes = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([
      [true, true],
      [false, true],
    ]);
  });

  it('原始 HTML 放行白名单子集：居中的标题、徽章照画，align / width 留下', () => {
    const host = dom(
      '<h1 align="center"><img src="assets/mark.svg" width="40" alt=""> difftab</h1>\n\n<p align="center"><a href="https://npmjs.com"><img src="https://img.shields.io/x" alt="npm"></a></p>\n',
      'README.md',
    );
    const heading = host.querySelector('h1');
    expect(heading?.getAttribute('align')).toBe('center');
    expect(heading?.querySelector('img')?.getAttribute('src')).toBe(
      '/api/blob?path=assets%2Fmark.svg&side=new&v=0',
    );
    expect(heading?.querySelector('img')?.getAttribute('width')).toBe('40');
    const badge = host.querySelector('p[align="center"] a');
    expect(badge?.getAttribute('href')).toBe('https://npmjs.com');
    expect(badge?.querySelector('img')).toBeNull();
    expect(badge?.querySelector('.md-image-alt')?.textContent).toBe('npm');
  });

  it('危险的标签连内容删掉，事件属性、style、任意 class 一律不留', () => {
    const host = dom(
      '<script>alert(1)</script>\n\n<div class="fixed inset-0 hljs-keyword" style="color:red" onclick="x()">kept <iframe src="https://x.test"></iframe><font color="red">font</font></div>\n\ntext <img src="a.png" onerror="alert(1)" srcset="https://x.test/a.png"> <input type="text" value="x">\n',
    );
    expect(host.querySelector('script, iframe, font')).toBeNull();
    expect(host.textContent).not.toContain('alert(1)');
    const div = host.querySelector('div');
    expect(div?.getAttribute('class')).toBe('hljs-keyword');
    expect(div?.hasAttribute('style')).toBe(false);
    expect(div?.hasAttribute('onclick')).toBe(false);
    expect(div?.textContent).toBe('kept font');
    const img = host.querySelector('img');
    expect(img?.hasAttribute('onerror')).toBe(false);
    expect(img?.hasAttribute('srcset')).toBe(false);
    expect(host.querySelector('input')).toBeNull();
  });

  it('<picture> 的 <source> 删掉，退回里面那张 <img>', () => {
    const host = dom(
      '<picture><source media="(prefers-color-scheme: dark)" srcset="https://x.test/dark.png"><img src="shot.png" alt="shot"></picture>\n',
    );
    expect(host.querySelector('source')).toBeNull();
    expect(host.querySelector('picture img')?.getAttribute('src')).toBe(
      '/api/blob?path=docs%2Fshot.png&side=new&v=0',
    );
  });

  it('链接：外链新开标签页带 rel；纯锚点和危险协议不可点击', () => {
    const host = dom(
      '[ext](https://example.com) [mail](mailto:a@b.c) [top](#title) [bad](javascript:alert(1))\n',
    );
    const anchors = [...host.querySelectorAll('a')];
    expect(anchors.map((a) => a.getAttribute('href'))).toEqual([
      'https://example.com',
      'mailto:a@b.c',
    ]);
    expect(anchors[0]?.getAttribute('target')).toBe('_blank');
    expect(anchors[0]?.getAttribute('rel')).toBe('noopener noreferrer');
    expect([...host.querySelectorAll('.md-link')].map((span) => span.textContent)).toEqual([
      'top',
      'bad',
    ]);
  });

  it('明确指向目录的链接只显示文本，路径中间的相对目录仍可用于文件跳转', () => {
    const host = dom(
      '[设计](design/) [当前](.) [上级](..) [子目录](design/.) [返回](design/..) [编码](design%2F?x#y) [文件](./design/../guide.md)',
      'docs/sub/README.md',
    );
    expect([...host.querySelectorAll('.md-link')].map((span) => span.textContent)).toEqual([
      '设计',
      '当前',
      '上级',
      '子目录',
      '返回',
      '编码',
    ]);
    expect(host.querySelectorAll('a')).toHaveLength(1);
    expect(host.querySelector('a')?.getAttribute('data-file')).toBe('docs/sub/guide.md');
  });

  it('原始 HTML 只按 href 解析文件，不能伪造目标或绕过路径检查', () => {
    const host = dom(
      '<a href="/src/a.ts" data-file="fake">src</a> <a href="../../x">out</a> <a href="//example.com">ext</a> <a href="?q">query</a> <a href="%E0">bad</a> <a href="file:///x" data-file="fake">file</a>',
    );
    expect(
      [...host.querySelectorAll('[data-file]')].map((a) => a.getAttribute('data-file')),
    ).toEqual(['src/a.ts']);
    expect(host.querySelectorAll('a')).toHaveLength(1);
  });

  it('图片：相对路径按 md 所在目录解析成 /api/blob，外链与越过仓库根的画成 alt 文本', () => {
    const host = dom(
      '![shot](../assets/a.png) ![root](/logo.svg) ![far](https://x.test/a.png) ![out](../../a.png) ![data](data:image/png;base64,AA)\n',
    );
    const sources = [...host.querySelectorAll('img')].map((img) => img.getAttribute('src'));
    expect(sources).toEqual([
      '/api/blob?path=assets%2Fa.png&side=new&v=0',
      '/api/blob?path=logo.svg&side=new&v=0',
    ]);
    expect([...host.querySelectorAll('.md-image-alt')].map((span) => span.textContent)).toEqual([
      'far',
      'out',
      'data',
    ]);
  });

  it('代码块按围栏语言高亮，认不出的语言转义后原样显示', () => {
    const host = dom('```ts\nconst x = 1;\n```\n\n```nope\n<b>hi</b>\n```\n');
    const [ts, unknown] = [...host.querySelectorAll('pre code')];
    expect(ts?.querySelector('.hljs-keyword')?.textContent).toBe('const');
    expect(unknown?.querySelector('b')).toBeNull();
    expect(unknown?.textContent).toBe('<b>hi</b>');
  });
  it('围栏信息串只取第一个词认语言；hljs 的修饰记号（class_ 之类）随 token 色留下', () => {
    const host = dom('```ts title="a.ts"\nclass Foo {}\n```\n');
    expect(host.querySelector('pre code .hljs-keyword')?.textContent).toBe('class');
    expect(host.querySelector('pre code .hljs-title')?.getAttribute('class')).toBe(
      'hljs-title class_',
    );
  });

  it('没有 alt 的外链图直接拿掉，不留空框', () => {
    const host = dom('<p><img src="https://x.test/a.png" alt=""> text</p>\n');
    expect(host.querySelector('img, .md-image-alt')).toBeNull();
    expect(host.textContent?.trim()).toBe('text');
  });
});

describe('resolveRelative', () => {
  it('按所在目录解析，`/` 开头按仓库根，query 与片段丢掉、百分号解码', () => {
    expect(resolveRelative('docs/a.md', 'img/x.png')).toBe('docs/img/x.png');
    expect(resolveRelative('docs/a.md', './../x.png?raw=1#top')).toBe('x.png');
    expect(resolveRelative('docs/a.md', '/x%20y.png')).toBe('x y.png');
    expect(resolveRelative('a.md', '../x.png')).toBeNull();
    expect(resolveRelative('a.md', '%E0')).toBeNull();
  });
});

describe('FileView 的 markdown 渲染档', () => {
  const MD: FilePayload = { kind: 'text', content: '# Title\n', markdown: true };
  let container: HTMLElement;
  const show = (path: string, payload: FilePayload) => {
    setFileState(path, { status: 'ready', payload });
    render(<FileView path={path} />, container);
  };
  const article = () => container.querySelector('article.markdown-body');

  beforeEach(() => {
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.appendChild(container);
    resetEditors();
  });

  afterEach(() => {
    render(null, container);
    vi.unstubAllGlobals();
  });

  it('开关默认关：按源码画；开着时换成渲染档，且不套 w-max', async () => {
    show('README.md', MD);
    await waitFor(() => expect(container.textContent).toContain('# Title'));
    expect(article()).toBeNull();

    markdownPreview.value = true;
    show('README.md', MD);
    await waitFor(() => expect(article()?.querySelector('h1')?.textContent).toBe('Title'));
    expect(container.querySelector('.w-max')).toBeNull();
  });

  it('点击链接内的代码固定打开目标文件，保留原预览且阻止浏览器导航', async () => {
    const calls = stubJson({ kind: 'text', content: 'ok' });
    markdownPreview.value = true;
    openEditor('file', 'docs/a.md', false);
    show('docs/a.md', { ...MD, content: '[`read`](../src/a%20b.ts?raw=1#part)' });
    await waitFor(() => expect(article()?.querySelector('a code')).toBeTruthy());
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    article()?.querySelector('a code')?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(editors.value.map((e) => e.path)).toEqual(['docs/a.md', 'src/a b.ts']);
    expect(activeEditor.value).toMatchObject({ kind: 'file', path: 'src/a b.ts', pinned: true });
    expect(calls).toEqual(['/api/file?path=src%2Fa+b.ts']);
  });

  it('不带 markdown 字段的文本开关开着也按源码画——前端不判扩展名', async () => {
    markdownPreview.value = true;
    show('README.md', { kind: 'text', content: '# Title\n' });
    await waitFor(() => expect(container.textContent).toContain('# Title'));
    expect(article()).toBeNull();
  });

  it('挂着跳行请求的那个文件按源码画', async () => {
    markdownPreview.value = true;
    setReveal('README.md', 1);
    show('README.md', MD);
    await waitFor(() => expect(container.querySelector('[data-reveal-line="1"]')).not.toBeNull());
    expect(article()).toBeNull();
  });
});
