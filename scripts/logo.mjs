#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MARK } from '../src/web/brand/geometry.mjs';

const repoRoot = resolve(import.meta.dirname, '..');

function tokenColors() {
  const css = readFileSync(join(repoRoot, 'src', 'web', 'styles', 'app.css'), 'utf8');
  const pair = (name) => {
    const m = css.match(
      new RegExp(`--color-${name}:\\s*light-dark\\((#[0-9a-f]{6}),\\s*(#[0-9a-f]{6})\\)`),
    );
    if (!m) throw new Error(`app.css 里找不到 --color-${name} 的 light-dark() 声明`);
    return { light: m[1], dark: m[2] };
  };
  const fg = pair('editor-foreground');
  return {
    light: fg.light,
    dark: fg.dark,
    darkBg: pair('editor-background').dark,
    darkMuted: pair('description-foreground').dark,
  };
}
const COLORS = tokenColors();

const XMLNS = 'xmlns="http://www.w3.org/2000/svg"';

const darkStyle = `<style>@media(prefers-color-scheme:dark){svg{color:${COLORS.dark}}}</style>`;

const markShapes = () =>
  MARK.map(
    ([tag, attrs]) =>
      `<${tag} ${Object.entries(attrs)
        .map(([k, v]) => `${k}="${v}"`)
        .join(' ')}/>`,
  ).join('');

export function markSvg({ standalone = true } = {}) {
  const head = standalone ? 'width="96" height="96" ' : '';
  return `<svg ${XMLNS} viewBox="0 0 24 24" ${head}color="${COLORS.light}">${standalone ? '<title>difftab</title>' : ''}${darkStyle}${markShapes()}</svg>`;
}
export const faviconSvg = () => markSvg({ standalone: false });

export const siteMarkSvg = () =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${markShapes()}</svg>`;

export const svgDataUri = (svg) =>
  `data:image/svg+xml,${svg.replace(/"/g, "'").replace(/[<>#%{}]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

export function socialSvg() {
  const FONT = "ui-sans-serif, -apple-system, 'Segoe UI', 'Noto Sans', sans-serif";
  const markL = Math.min(...MARK.map(([, a]) => Number(a.x))),
    markR = Math.max(...MARK.map(([, a]) => Number(a.x) + Number(a.width)));
  const scale = 8,
    markW = (markR - markL) * scale,
    gap = 40,
    nameW = 390,
    x0 = (1280 - (markW + gap + nameW)) / 2,
    y0 = 180;
  return (
    `<svg ${XMLNS} viewBox="0 0 1280 640" width="1280" height="640">` +
    '<title>difftab — See what your AI coding agent changed, in one tab</title>' +
    `<rect width="1280" height="640" fill="${COLORS.darkBg}"/>` +
    `<g transform="translate(${x0 - markL * scale} ${y0}) scale(${scale})" color="${COLORS.dark}">${markShapes()}</g>` +
    `<text x="${x0 + markW + gap}" y="${y0 + 142}" fill="${COLORS.dark}" font-family="${FONT}" font-weight="700" font-size="132" letter-spacing="-4">difftab</text>` +
    `<text x="640" y="470" text-anchor="middle" fill="${COLORS.darkMuted}" font-family="${FONT}" font-size="30">See what your AI coding agent changed — in one browser tab.</text>` +
    '</svg>\n'
  );
}

function findChrome() {
  const candidates = [
    process.env.CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

function screenshot(chrome, url, out, w, h) {
  const r = spawnSync(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--default-background-color=00000000',
      `--window-size=${w},${h}`,
      `--screenshot=${out}`,
      url,
    ],
    { encoding: 'utf8' },
  );
  if (r.status !== 0 || !existsSync(out))
    throw new Error(`Chrome 截图失败（exit ${r.status}）：${r.stderr}`);
}

function faviconPngUri(chrome) {
  const tmp = mkdtempSync(join(tmpdir(), 'difftab-favicon-'));
  try {
    const page = join(tmp, 'favicon.html');
    const svg32 = `<svg ${XMLNS} viewBox="0 0 24 24" width="32" height="32" color="#808080">${markShapes()}</svg>`;
    writeFileSync(
      page,
      `<!doctype html><meta charset="utf-8"><body style="margin:0;background:transparent">${svg32}`,
    );
    const png = join(tmp, 'favicon.png');
    screenshot(chrome, pathToFileURL(page).href, png, 32, 32);
    return `data:image/png;base64,${readFileSync(png).toString('base64')}`;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  const assets = join(repoRoot, 'assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, 'mark.svg'), `${markSvg()}\n`);
  writeFileSync(join(assets, 'social-preview.svg'), socialSvg());
  console.log('logo: 已写 assets/mark.svg、social-preview.svg');

  const pages = new Map();
  const splice = (rel, name, lines) => {
    const html = pages.get(rel) ?? readFileSync(join(repoRoot, rel), 'utf8');
    pages.set(rel, spliceBlock(html, rel, name, lines));
  };

  splice('site/index.html', 'mark', [siteMarkSvg()]);

  const chrome = findChrome();
  if (chrome) {
    screenshot(
      chrome,
      pathToFileURL(join(assets, 'social-preview.svg')).href,
      join(assets, 'social-preview.png'),
      1280,
      640,
    );
    console.log('logo: 已渲 assets/social-preview.png');

    const links = [
      `<link rel="icon" href="${faviconPngUri(chrome)}" sizes="32x32" />`,
      `<link rel="icon" href="${svgDataUri(faviconSvg())}" type="image/svg+xml" />`,
    ];
    for (const rel of ['src/web/index.html', 'site/index.html']) splice(rel, 'favicon', links);
  } else {
    console.log(
      'logo: 没找到 Chrome，跳过 social-preview.png 与 favicon PNG（CHROME=<path> 可指定）',
    );
  }

  for (const [rel, html] of pages) {
    writeFileSync(join(repoRoot, rel), html);
    console.log(`logo: 已回写 ${rel}`);
  }
}

function spliceBlock(html, rel, name, lines) {
  const start = `<!-- ${name}: generated by scripts/logo.mjs -->`,
    end = `<!-- /${name} -->`;
  const a = html.indexOf(start),
    b = html.indexOf(end);
  if (a === -1 || b < a) throw new Error(`${rel} 里找不到 ${name} 标记`);
  const indent = html.slice(html.lastIndexOf('\n', a) + 1, a);
  const body = lines.map((line) => `${indent}${line}\n`).join('');
  return `${html.slice(0, a)}${start}\n${body}${indent}${end}${html.slice(b + end.length)}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
