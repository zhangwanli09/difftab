# 样式层叠

> [实测环境与收录规则](README.md)。

## 边框与配色来源

- **侧栏那条 `border-r` 与最左那列行号的左边框会叠成一条 2px**（2026-08-30，当时是 diff2html 的行号格，对一张侧栏右边界附近的页面截图逐像素解出，DPR=1）：分隔线处**两列**都是 `--color-panel-border`，而补丁表格结束之后只剩一列——**同一条分隔线上粗下细**，看着像两条边框，不是某处写了 2px。所以 diff 行号槽**只画右边线、不画左边线**（`diff-gutter` 只有 `border-right`），并排两栏之间那条由右半栏自己的 `border-l` 画。
- **两份上游 hljs 主题可以无歧义地合成一份**（github / github-dark，highlight.js 11.11.1 逐条比对）：两份各 **18 条**规则，选择器串**逐条相同**、顺序也相同，差别只在色值；两侧各 18 处颜色声明，去重后是 **13 个**浅色值对 **15 个**深色值，配成 **15 组**——即 15 个 token。多出来的两个正是**浅色下与别的语义同值、深色下分叉**的那两处：`markup-heading` 浅色 `#005cc5` 与 constant 相同而深色是 `#1f6feb`（constant 为 `#79c0ff`），`markup-inserted` 浅色 `#22863a` 与 entity-tag 相同而深色是 `#aff5b4`（entity-tag 为 `#7ee787`）。**按浅色就近复用这两个会让深色悄悄错色**，而浅色下看不出任何差别。**色值后来换成了 VS Code 2026 的取值**（下一条），选择器与规则结构仍是这次合成的结果。
- **VS Code 2026 两份默认主题的取值来源**（VS Code 1.141，`extensions/theme-defaults/themes/2026-{light,dark}.json`）：两份都 `include` 了 `light_modern.json` / `dark_modern.json`，自己没写的键沿用 Modern 的值，Modern 也没写的落到 workbench 用 `registerColor` 登记的默认值（从 `out/vs/workbench/workbench.desktop.main.js` 核对）。浅色没写的几项因此是默认值：`diffEditor.insertedLineBackground` 为 `rgba(155,185,85,.2)`，`removedLineBackground` 为 `rgba(255,0,0,.2)`；深色没写 `toolbar.hoverBackground`，取默认值 `#5a5d5e50`。`tokenColors` 是 GitHub Primer 配色：深色与 highlight.js 的 github-dark 几乎逐值相同（只有 heading、list、inserted、deleted 四处不同），浅色是 Primer 新一版（keyword `#cf222e`、string `#0a3069` 等）。`markup.inserted` / `markup.deleted` 两条只有前景色没有背景色，故 `--hljs-inserted-bg` / `--hljs-deleted-bg` 保留 highlight.js 的取值。VS Code 没有 diff 行边框的键（`diffEditor.insertedTextBorder` 只在高对比主题里有值），增删行行号槽右边那条线（`--diff-edge`）因此借用词级高亮的底色。

## 构建后的 CSS

- **Lightning CSS 会把 `light-dark()` 降级掉，且它逐选择器跟踪 `color-scheme`**（Tailwind 4.3.3 + Vite 8.2.1 构建实测）：产物里搜不到 `light-dark(` 字面量，值被改写成 space-toggle 变量对 `var(--lightningcss-light,浅)var(--lightningcss-dark,深)`；同时它为**每一条**带 `color-scheme` 的规则补出对应的开关声明——源码里写 `:root{color-scheme:light dark}` + `:root[data-theme="light"]{color-scheme:light}` + `:root[data-theme="dark"]{color-scheme:dark}`，产物得到 `:root{--lightningcss-light:initial;--lightningcss-dark: ;…}`、`@media (prefers-color-scheme:dark){:root{…翻…}}` 与两条 `[data-theme]` 规则各自带一份开关。**手动档因此在不支持 `light-dark()` 的浏览器上照样生效**，`[data-theme]` 的 (0,2,0) 也稳压媒体查询里那条 (0,1,0)。代价有两处：一是双值 token 的值成了一段 token 流而非合法 `<color>`，套上 Tailwind 的不透明度修饰符（`bg-x/50` → `color-mix()`）会整条声明作废、属性静默变 unset；二是**体积**——那些 token 流比原来的字面量长得多，整套改造后 `dist/web/app.css` 从 30,072 B 增至 30,994 B（**+922 B**），即「少引一份 hljs 主题」省下的没抵住降级的开销。**这笔开销几乎只在明文上**：34 条双值声明共 2,947 B，比原生 `light-dark()` 写法多 1,495 B 明文，而 gzip 只多 **59 B**（5,989 vs 5,930——`var(--lightningcss-light,` 重复 38 次，压得极好）。故「提高 `build.cssTarget` 换回原生 `light-dark()`」不划算：后端不压缩响应，拿回的 1.5 KB 明文就是浏览器少收的全部字节，而页面走本机回环、这点字节无感，代价却是放弃 Chrome<123 / Safari<17.5。
- **`@theme` 里没人引用的 token 会被裁掉；`static` 写在块上只保住本块，写在 `@import` 上才吐出整份默认主题**（Tailwind 4.3.3 + Vite 8 构建实测）：在 `@theme` 里放三个探针 token，只被 `var()` 从我们自己的 CSS 引用的那个**出现在产物里**，谁都没引用的那个**被裁掉**；`@theme` 的产出落在 **`@layer theme`** 内（故写在 `vscode-theme.css` 里的 unlayered 深色覆写天然压得住浅色取值）。**`static` 有两个位置，作用范围差一个量级**（2026-10-08 复测）：写在我们这块上（`@theme static {…}`）只让**本块**的 token 免于裁剪——现有 token 全有引用，产物一个字节不变，再塞一个没人引用的探针也只多 25 B；把 Tailwind 默认主题整份吐出来的是 **`@import "tailwindcss" theme(static)`**，产物里的自定义属性声明从 218 条涨到 899 条（`--font-serif`、`--shadow-2xl` 之类全部现身），`app.css` 明文 39,559 → 64,330 B、gzip 7,649 → 15,936 B，一条就越过 CSS 那道 10 KB 的 gzip 门禁。

## 历史徽标

- **VS Code Source Control Graph 的 ref 徽标怎么上色**（VS Code 1.142，`out/vs/workbench/workbench.desktop.main.js` 的 `_renderBadges` / `_renderBadge`）：git 扩展交出来的 ref 本身不带颜色，只有当前分支、上游与 base 三种角色被配上 `scmGraph.historyItemRefColor`（`#59a4f9`）/ `historyItemRemoteRefColor`（`#b180d7`）/ `historyItemBaseRefColor`（`#EA5C00`）。第一枚带色的印名字；其余按颜色、再按图标分组，**每组一枚、只画图标，多于一条时印条数**；不带色的那一组只在 `scm.graph.badges: all` 时画，底色 `scmGraph.historyItemHoverDefaultLabelBackground`，默认值即 `badge.background`。**2026 两份主题把 `badge.background` 写成实心蓝**（浅 `#0069CC` / 深 `#307E9F`，Modern 那两份还是灰的 `#CCCCCC` / `#616161`），与当前分支那枚同色相。故中性那几枚不照抄：图标 `description-foreground`、底色借 `list-hover-background`。

## 被排除的做法

| 做法 | 排除原因 |
|---|---|
| 直接 import 上游两份 hljs 主题（无论平铺还是给深色那份加媒体条件） | 平铺时后引入者无条件覆盖前者、浅色直接失效；加媒体条件能修好这一半，但**媒体条件切不出手动档**——顶栏开关切到 Light 时代码高亮仍是深色那套 |
| 在构建期给上游 hljs 主题的选择器批量加作用域前缀 | 这是让上游 CSS 跟着 `data-theme` 走的唯一办法，也正是当初否掉手动开关的那个理由：为一份配色引一套构建期机器。合成我们自己那份主题是同一效果的零机器版本 |
| 深色取值写成 `@media (prefers-color-scheme: dark)` + `:root[data-theme="dark"]` 两个块 | 媒体查询切不出手动档、属性选择器切不出跟随系统，两者都要就得在两个块里逐字重复同一批声明；改一处漏一处不报错，症状只是某一个颜色在某一档下不翻。`light-dark()` 把两半合成一条声明 |
| 为消除首帧闪烁在 `index.html` 里放 pre-paint 内联脚本 | CSP 是 `script-src 'self'`，要么开 `'unsafe-inline'`、要么维护一份脚本 hash。代价侧只是**显式选过档且与系统相反**的人看到一帧底色 |
| 用 Tailwind 的 `dark:` 变体 / `@custom-variant dark` 做明暗 | 这是 Tailwind v4 最主流的答案，但比 `light-dark()` **更浅**：分叉点从 token 挪到每一个使用点，每个元素都要再写一遍；而且它只作用于我们自己写的类名，**对 hljs 渲染出的那片 DOM 完全无效**（每行正文是一段 `innerHTML`）——而那片恰恰是页面主体 |
