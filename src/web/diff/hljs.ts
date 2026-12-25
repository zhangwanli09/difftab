import { getLanguage as upstreamExtensionLanguage } from 'diff2html/lib-esm/ui/js/highlight.js-helpers.js';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import plaintext from 'highlight.js/lib/languages/plaintext';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const LANGUAGES = {
  bash,
  c,
  cpp,
  csharp,
  css,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  markdown,
  php,
  plaintext,
  python,
  ruby,
  rust,
  scss,
  sql,
  swift,
  typescript,
  xml,
  yaml,
} as const;

let registered = false;

export function getHljs(): typeof hljs {
  if (!registered) {
    for (const [name, definition] of Object.entries(LANGUAGES)) {
      hljs.registerLanguage(name, definition);
    }
    hljs.configure({ ignoreUnescapedHTML: true });
    registered = true;
  }
  return hljs;
}

export const REGISTERED_LANGUAGES = Object.keys(LANGUAGES);

const SFC_EXTENSIONS = new Set(['vue', 'svelte', 'astro']);

export const EXTRA_ALIASES: Record<string, string> = {
  ...Object.fromEntries([...SFC_EXTENSIONS].map((ext) => [ext, 'xml'])),
  conf: 'ini',
  editorconfig: 'ini',
  env: 'ini',
  htm: 'xml',
  properties: 'ini',
  xaml: 'xml',
};

const DOTENV_FILE = /^\.env(\.[^.]+)?$/;

function registeredLanguage(name: unknown): string | null {
  return typeof name === 'string' && getHljs().getLanguage(name) ? name : null;
}

function extensionOf(path: string): string {
  const base = basenameOf(path);
  const dot = base.lastIndexOf('.');
  return dot === -1 ? '' : base.slice(dot + 1).toLowerCase();
}

function basenameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function languageOf(path: string): string {
  if (DOTENV_FILE.test(basenameOf(path))) return 'ini';
  const ext = extensionOf(path);
  const own = registeredLanguage(EXTRA_ALIASES[ext] ?? ext);
  if (own !== null) return own;
  return registeredLanguage(upstreamExtensionLanguage(ext)) ?? 'plaintext';
}

const BLOCK_OPEN = /^\s*<(script|style|template)\b([^>]*)>/;
const BLOCK_CLOSE = /^\s*<\/(script|style|template)\s*>/;
const BLOCK_LANG = /\blang\s*=\s*["']([\w-]+)["']/;

const BLOCK_DEFAULT: Record<string, string> = {
  script: 'javascript',
  style: 'css',
  template: 'xml',
};

function blockLanguage(tag: string, attributes: string): string {
  const lang = BLOCK_LANG.exec(attributes)?.[1];
  const fallback = BLOCK_DEFAULT[tag] ?? 'xml';
  const resolved = lang === undefined ? 'plaintext' : languageOf(`x.${lang}`);
  return resolved === 'plaintext' ? fallback : resolved;
}

export function createLineLanguage(path: string): (lineText: string) => string {
  const base = languageOf(path);
  if (!SFC_EXTENSIONS.has(extensionOf(path))) return () => base;

  let current = base;
  return (lineText) => {
    const close = BLOCK_CLOSE.exec(lineText);
    if (close) {
      current = base;
      return base;
    }
    const open = BLOCK_OPEN.exec(lineText);
    if (open) {
      const tag = open[1] ?? '';
      current = lineText.includes(`</${tag}`) ? base : blockLanguage(tag, open[2] ?? '');
      return base;
    }
    return current;
  };
}
