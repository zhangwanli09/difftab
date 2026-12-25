import { Marked } from 'marked';
import { getHljs, languageOf } from '../diff/hljs';
import { blobUrl } from './ImageView';

const ABSOLUTE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;
const EXTERNAL = /^(?:https?:|mailto:)/i;

const ALLOWED = new Set([
  'a',
  'abbr',
  'b',
  'blockquote',
  'br',
  'caption',
  'code',
  'dd',
  'del',
  'details',
  'div',
  'dl',
  'dt',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'input',
  'ins',
  'kbd',
  'li',
  'mark',
  'ol',
  'p',
  'picture',
  'pre',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
]);

const DROPPED = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'template',
  'noscript',
  'svg',
  'math',
  'form',
  'textarea',
  'select',
  'button',
  'source',
  'video',
  'audio',
  'link',
  'meta',
  'base',
  'title',
]);

const ATTRIBUTES = new Set([
  'align',
  'alt',
  'checked',
  'colspan',
  'height',
  'open',
  'rowspan',
  'start',
  'title',
  'type',
  'width',
]);

const CLASS_TOKEN = /^(?:hljs-[\w-]+|[a-z]+_{1,2})$/;

export function resolveRelative(from: string, target: string): string | null {
  const [pathPart = ''] = target.split(/[?#]/, 1);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    return null;
  }
  const base = decoded.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const segment of decoded.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (base.length === 0) return null;
      base.pop();
    } else base.push(segment);
  }
  return base.length === 0 ? null : base.join('/');
}

function replaceWithSpan(element: Element, className: string): HTMLSpanElement {
  const span = element.ownerDocument.createElement('span');
  span.className = className;
  span.append(...element.childNodes);
  element.replaceWith(span);
  return span;
}

function cleanLink(element: Element, href: string | null): void {
  if (href === null) return;
  if (EXTERNAL.test(href)) {
    element.setAttribute('href', href);
    element.setAttribute('target', '_blank');
    element.setAttribute('rel', 'noopener noreferrer');
  } else replaceWithSpan(element, 'md-link').title = href;
}

function cleanImage(element: Element, src: string | null, path: string): void {
  const local = src === null || ABSOLUTE.test(src) ? null : resolveRelative(path, src);
  if (local === null) {
    const alt = element.getAttribute('alt') ?? '';
    if (alt === '') element.remove();
    else replaceWithSpan(element, 'md-image-alt').textContent = alt;
    return;
  }
  element.setAttribute('src', blobUrl(local, 'new', '0'));
}

function cleanTree(parent: Node, path: string): void {
  for (const child of [...parent.childNodes]) {
    if (child.nodeType === Node.COMMENT_NODE) {
      child.remove();
      continue;
    }
    if (!(child instanceof Element)) continue;
    const tag = child.localName;
    if (DROPPED.has(tag)) {
      child.remove();
      continue;
    }
    cleanTree(child, path);
    if (!ALLOWED.has(tag)) {
      child.replaceWith(...child.childNodes);
      continue;
    }
    const href = child.getAttribute('href');
    const src = child.getAttribute('src');
    const classes = child.hasAttribute('class')
      ? (child.getAttribute('class') ?? '').split(/\s+/).filter((name) => CLASS_TOKEN.test(name))
      : [];
    for (const { name } of [...child.attributes]) {
      if (!ATTRIBUTES.has(name)) child.removeAttribute(name);
    }
    if (classes.length > 0) child.setAttribute('class', classes.join(' '));
    if (tag === 'input') {
      if (child.getAttribute('type') !== 'checkbox') child.remove();
      else child.setAttribute('disabled', '');
    } else if (tag === 'a') cleanLink(child, href);
    else if (tag === 'img') cleanImage(child, src, path);
  }
}

function sanitize(html: string, path: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  cleanTree(template.content, path);
  return template.innerHTML;
}

const marked = new Marked({
  gfm: true,
  renderer: {
    code({ text, lang }) {
      const [word = ''] = (lang ?? '').split(/\s/, 1);
      const language = word === '' ? 'plaintext' : languageOf(`x.${word}`);
      return `<pre><code>${getHljs().highlight(text, { language }).value}</code></pre>\n`;
    },
  },
});

let lastRender: { path: string; content: string; html: string } | null = null;

export function renderMarkdown(path: string, content: string): string {
  if (lastRender?.path !== path || lastRender.content !== content) {
    lastRender = { path, content, html: sanitize(marked.parse(content, { async: false }), path) };
  }
  return lastRender.html;
}

export function MarkdownView({ path, content }: { path: string; content: string }) {
  const html = renderMarkdown(path, content);
  return <article class="markdown-body" dangerouslySetInnerHTML={{ __html: html }} />;
}
