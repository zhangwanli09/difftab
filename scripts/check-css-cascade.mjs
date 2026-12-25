#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..');
const cssPath = join(repoRoot, 'dist', 'web', 'app.css');

let css;
try {
  css = readFileSync(cssPath, 'utf8');
} catch {
  console.error(`check-css-cascade: 找不到 ${cssPath}。先跑 \`pnpm build\`。`);
  process.exit(1);
}

function scanBlocks(source) {
  const blocks = [];
  const stack = [];
  let preludeStart = 0;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];

    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\') i += 1;
        i += 1;
      }
      continue;
    }

    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 1;
      continue;
    }

    if (ch === '{') {
      const prelude = source.slice(preludeStart, i).trim();
      const block = { prelude, start: i, end: -1, ancestors: stack.map((b) => b.prelude) };
      blocks.push(block);
      stack.push(block);
      preludeStart = i + 1;
      continue;
    }

    if (ch === '}') {
      const block = stack.pop();
      if (block) block.end = i;
      preludeStart = i + 1;
      continue;
    }

    if (ch === ';') {
      preludeStart = i + 1;
    }
  }

  return blocks;
}

const blocks = scanBlocks(css);
const failures = [];
const notes = [];

const isRule = (b) => !b.prelude.startsWith('@');
const hljsRules = blocks.filter((b) => isRule(b) && /\.hljs(\b|-)/.test(b.prelude));

const inLayer = (block) => block.ancestors.some((a) => a.startsWith('@layer'));
const isDarkMedia = (a) => /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/.test(a);
const inDarkMedia = (block) => block.ancestors.some(isDarkMedia);

const textOf = (block) => {
  block.text ??= css.slice(block.start, block.end);
  return block.text;
};

const declarationsIn = (text, prefix = '--') => {
  const re = new RegExp(`(${prefix}[\\w-]+)\\s*:\\s*([^;}]*)`, 'g');
  return [...text.matchAll(re)].map((m) => [m[1], m[2]]);
};

const declaredNames = (text, prefix = '--') => declarationsIn(text, prefix).map(([name]) => name);

const varRefsIn = (text, prefix = '--') =>
  [...text.matchAll(new RegExp(`var\\(\\s*(${prefix}[\\w-]+)`, 'g'))].map((m) => m[1]);

const normalize = (text) => text.replace(/\s+/g, ' ').trim();

if (hljsRules.length === 0) {
  failures.push('产物里找不到任何 hljs 主题的规则——@import 是否没被打进 app.css?');
} else {
  const layered = hljsRules.filter(inLayer);
  if (layered.length > 0) {
    failures.push(
      `hljs 主题有 ${layered.length}/${hljsRules.length} 条规则落在 @layer 内(如 "${layered[0].prelude.slice(0, 60)}"，层链 ${layered[0].ancestors.join(' > ')})——无层胜有层的保障失效`,
    );
  } else {
    notes.push(`hljs 主题：${hljsRules.length} 条规则，全部 unlayered`);
  }
}

const defined = new Set(declaredNames(css));

for (const block of blocks) {
  const at = /^@property\s+(--[\w-]+)/.exec(block.prelude);
  if (at) defined.add(at[1]);
}

const referenced = new Set([...css.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].map((m) => m[1]));
const undefinedRefs = [...referenced].filter((name) => !defined.has(name));
if (referenced.size === 0) {
  failures.push('产物里一个不带 fallback 的 var() 引用都没有——本条断言在对着空集合通过');
} else if (undefinedRefs.length > 0) {
  failures.push(
    `${undefinedRefs.length} 个 var() 引用在产物里找不到定义：${undefinedRefs.slice(0, 5).join(', ')}${undefinedRefs.length > 5 ? ' …' : ''}——引用名写错或 @theme 变量被裁掉，该属性会静默变成 unset`,
  );
} else {
  notes.push(`var() 引用：${referenced.size} 个不带 fallback 的自定义属性，全部有定义`);
}

for (const [label, re] of [
  ['`.sticky{position:sticky}`', /(^|[\s,}])\.sticky\s*\{[^}]*position\s*:\s*sticky/],
  ['`.diff-gutter`', /(^|[\s,}])\.diff-gutter\s*\{[^}]*background-image/],
  ['`.diff-code`', /(^|[\s,}])\.diff-code\s*\{[^}]*background-color/],
]) {
  if (re.test(css)) {
    notes.push(`行号槽与 diff 底色：${label} 在产物里`);
  } else {
    failures.push(
      `产物里没有 ${label}——文件视图的行号横滚时跟着正文滚走，或增删行没了底色，页面不报错`,
    );
  }
}

const ruleBlocks = blocks.filter(isRule);
const normalizeSelector = (prelude) => normalize(prelude).replace(/["']/g, '');
const schemeValueOf = (block) => {
  const m = /color-scheme\s*:\s*([^;}]+)/.exec(textOf(block));
  return m ? normalize(m[1]) : null;
};

const THEME_ATTR = 'data-theme';
const EXPECTED_SCHEMES = [
  [':root', 'light dark', '缺省档：跟随系统'],
  [`:root[${THEME_ATTR}=light]`, 'light', '手动亮档'],
  [`:root[${THEME_ATTR}=dark]`, 'dark', '手动暗档'],
];

for (const [selector, expected, label] of EXPECTED_SCHEMES) {
  const matched = ruleBlocks.filter(
    (b) => normalizeSelector(b.prelude) === selector && schemeValueOf(b) !== null,
  );
  if (matched.length === 0) {
    failures.push(
      `产物里没有 \`${selector} { color-scheme }\`(${label})——明暗开关的机制少了一条，按钮照常切档而页面一动不动`,
    );
    continue;
  }
  const layered = matched.filter(inLayer);
  const wrong = matched.filter((b) => schemeValueOf(b) !== expected);
  if (layered.length > 0) {
    failures.push(
      `${selector} 的 color-scheme 规则落在 @layer 内(层链 ${layered[0].ancestors.join(' > ')})——会被无层样式压过，开关静默失效`,
    );
  } else if (wrong.length > 0) {
    failures.push(
      `${selector} 的 color-scheme 是 "${schemeValueOf(wrong[0])}"，应为 "${expected}"(${label})——值错了同样是"点了没反应"，而选择器还在原地`,
    );
  } else {
    notes.push(`明暗开关：${selector} → color-scheme: ${expected}(${label})`);
  }
}

const jsPath = join(repoRoot, 'dist', 'web', 'app.js');
let js = '';
try {
  js = readFileSync(jsPath, 'utf8');
} catch {
  failures.push(`找不到 ${jsPath}——先跑 \`pnpm build\`（本条要拿它与 CSS 里的属性名对照）`);
}
if (js && !js.includes(THEME_ATTR)) {
  failures.push(
    `CSS 按 [${THEME_ATTR}] 选择，而 dist/web/app.js 里找不到这个属性名——两侧漂开了，按钮照常切档而页面一动不动`,
  );
} else if (js) {
  notes.push(`开关接缝：JS 与 CSS 两侧用的都是 ${THEME_ATTR}`);
}

const DARK_MEDIA_EXEMPT = [(block) => declaredNames(textOf(block), '--lightningcss-').length > 0];
const darkRules = ruleBlocks.filter(inDarkMedia);
const ourDarkRules = darkRules.filter((b) => !DARK_MEDIA_EXEMPT.some((exempt) => exempt(b)));
if (darkRules.length === 0) {
  failures.push(
    '产物里一条 (prefers-color-scheme: dark) 规则都没有——light-dark() 的降级开关没被打进来，本条与下面几条都在对着空集合通过',
  );
} else if (ourDarkRules.length > 0) {
  failures.push(
    `${ourDarkRules.length}/${darkRules.length} 条 (prefers-color-scheme: dark) 里的规则不属于已知例外(如 "${normalize(ourDarkRules[0].prelude).slice(0, 60)}")——明暗一律由 :root 的 color-scheme 决定，写进媒体查询的那条手动档翻不动它`,
  );
} else {
  notes.push(`深色媒体条件：${darkRules.length} 条规则全部属于 Lightning CSS 的降级开关`);
}

const THEMED_PREFIX = '--(?:color|hljs)-';
const themedDecls = [];
for (const block of ruleBlocks) {
  const dark = inDarkMedia(block);
  for (const [name, value] of declarationsIn(textOf(block), THEMED_PREFIX)) {
    themedDecls.push({ name, value, dark });
  }
}

const themedDark = new Set();
const themedOutside = new Set();
for (const { name, dark } of themedDecls) (dark ? themedDark : themedOutside).add(name);
const strayDark = [...themedDark];

if (themedOutside.size === 0) {
  failures.push(
    '产物里一个 --color-* / --hljs-* 都没有——app.css 的 @theme 或 hljs-theme.css 没被打进来，本条与深色断言都在对着空集合通过',
  );
} else if (strayDark.length > 0) {
  failures.push(
    `${strayDark.length} 个 token 被声明在 (prefers-color-scheme: dark) 里：${strayDark.slice(0, 6).join(', ')}${strayDark.length > 6 ? ' …' : ''}——深浅两套取值一律写成 light-dark()，写回媒体查询的那个手动档翻不动它`,
  );
} else {
  notes.push(`主题 token：${themedOutside.size} 个，没有一个被声明在深色媒体条件里`);
}

const DUAL_VALUE = /light-dark\(|--lightningcss-light\b[\s\S]*--lightningcss-dark\b/;
const hljsDecls = themedDecls.filter((d) => d.name.startsWith('--hljs-'));
const singleValued = hljsDecls.filter((d) => !DUAL_VALUE.test(d.value)).map((d) => d.name);
if (hljsDecls.length === 0) {
  failures.push('产物里一个 --hljs-* 定义都没有——hljs-theme.css 没被打进来，语法高亮会整片没颜色');
} else if (singleValued.length > 0) {
  failures.push(
    `${singleValued.length}/${hljsDecls.length} 个 --hljs-* 只有单值：${singleValued.slice(0, 6).join(', ')}${singleValued.length > 6 ? ' …' : ''}——它在另一档下不翻，而当前这一档看着完全正常`,
  );
} else {
  notes.push(`hljs token:${hljsDecls.length} 个，全部是 light-dark() 双值`);
}

const dual = themedDecls.filter((d) => DUAL_VALUE.test(d.value));
const dualNames = new Set(dual.map((d) => d.name));
notes.push(
  `VS Code token:${dual.filter((d) => d.name.startsWith('--color-')).length} 个深浅双值（其余为深浅共用同一取值）`,
);

const mixedRefs = new Set([...css.matchAll(/color-mix\([^;{}]*/g)].flatMap((m) => varRefsIn(m[0])));
const mixed = [...dualNames].filter((name) => mixedRefs.has(name));
if (mixed.length > 0) {
  failures.push(
    `${mixed.length} 个深浅双值 token 出现在 color-mix() 里：${mixed.join(', ')}——多半是给它带了不透明度修饰符（如 bg-x/50），那条声明会在解析期整条作废、属性静默变 unset`,
  );
} else {
  notes.push(`不透明度修饰符：${dualNames.size} 个双值 token 没有一个被塞进 color-mix()`);
}

const HARDCODED_COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|color-mix)\(/;
const hardcoded = hljsRules.filter((b) => HARDCODED_COLOR.test(textOf(b)));
if (hljsRules.length > 0) {
  if (hardcoded.length > 0) {
    failures.push(
      `${hardcoded.length}/${hljsRules.length} 条 hljs 规则里有硬编码颜色(如 "${normalize(hardcoded[0].prelude).slice(0, 60)}")——深浅切换发生在 token 层，写死的那条在另一档下静默停在错的颜色上`,
    );
  } else {
    notes.push(`hljs 规则：${hljsRules.length} 条，颜色全部走 var()`);
  }

  const hljsUsed = new Set(hljsRules.flatMap((b) => varRefsIn(textOf(b), '--hljs-')));
  const unused = [...new Set(hljsDecls.map((d) => d.name))].filter((n) => !hljsUsed.has(n));
  if (unused.length > 0) {
    failures.push(
      `${unused.length} 个 --hljs-* 定义了却没有任何 hljs 规则引用：${unused.join(', ')}——多半是抄漏了它对应的那条规则，那一类词在页面上没有颜色`,
    );
  } else {
    notes.push(`hljs token:${hljsUsed.size} 个被规则引用，没有孤儿定义`);
  }
}

for (const note of notes) console.log(`PASS  ${note}`);
for (const failure of failures) console.error(`FAIL  ${failure}`);

if (failures.length > 0) {
  process.exit(1);
}
