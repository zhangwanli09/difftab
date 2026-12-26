# 前端：界面文案、页面骨架与交互

> [变更列表与共享行](changes.md) · [其他侧栏视图](sidebar.md) · [品牌标识](site.md#品牌标识)
>
> 决策依据见 [前端决策](../decisions/web.md)，验证入口见 [门禁](../gates.md)。

## 界面文案与术语

**界面文案一律英文，`<html lang>` 为 `en`。** 判据是**产品表面与文档分属两个读者**：`docs/` 与代码注释写给维护者，中文；分发形态是 npm 全局包，CLI 的 `--help`、退出提示、版本守卫报错本来就是英文。中文读者由 `README.zh-CN.md` 承接。

- 分支与进行中操作的术语跟 git 自己的用词走（`Detached HEAD` / `Rebasing`），不自造同义词——那一栏用户是拿它对照 `git status` 看的。
- **变更列表的组标题与状态字母照 VS Code Source Control 的默认**：组是 `Merge Changes` / `Staged Changes` / `Changes`，未跟踪文件混在 `Changes` 里，字母未跟踪印 `U`、冲突印 `!`。读者每天在编辑器里看的就是那一套，两边各说一种话时同一个 `U` 在两处意思相反。协议层不跟着改：`StatusCode` 仍是 git 的字母，换字只发生在徽章那一张展示映射里（`ChangeList.tsx` 的 `BADGE_LETTERS`）。
- **判据是「`dist/web/` 三个产物里的 CJK 字符数为 0」**，不是逐个文件翻源码：漏网的最可能形态是**不长在 JSX 上的那几条**（`state/store.ts` 的错误文案就这么漏过一次）。
- **后端产物用不了这个判据**：`dist/server/main.js` 刻意保留中文注释以便审计。那一侧的用户可见文案是 `sendError` 与各 `*Error` 的字面量，归 `test/unit/server/`。
- **句点只跟句子走**：标签式的短片段（`No commits yet` / `Empty` / `Loading…`）末尾不加句点，说明性的完整句子（`Binary file — contents are not compared.`）才加。判据是「它是一个标签还是一句话」，不是长短。
- **出错提示分两段：引导句（`Could not load this file`）与原因逐字各占一行，不拼成一句**——原因的来处不止一个（后端 `sendError`、浏览器的 `TypeError: Failed to fetch`、500 转发的 `ENOENT: …`），大小写与句点各成一派，接在冒号后总有一种读起来像两句话撞在一起。
- **too-large 提示的主语随视图走**：diff 视图说 `Diff too large to show (file is 3.0 MB).`，文件视图说 `File too large to show (3.0 MB).`——diff 那侧 5MB 卡的是补丁字节、`size` 却是文件体积，两边都说「File too large」时同一个文件会在 Files 档里照常显示、在 diff 里说太大。文案在 `tooLargeNotice` 里只写一次，两个视图共用。

## 页面骨架

**外壳是行向 flex：左栏一列（顶栏 → tab 行 → 错误条 → 列表区 → 状态条），右边是编辑器面板（见 [`editors.md`](editors.md)），面板自屏幕顶端满高到底。** 顶栏不横跨全屏——它归左栏。

- **顶栏里是品牌符号 + 项目名 + `Go to File` + 主题开关**。高度与右侧编辑器标签栏钉同一个值，两条底边落在同一条水平线上（有断言）。项目名是 `RepoState.repoName`，对应 VS Code 侧栏顶端的文件夹名——这一栏回答「我在看哪个项目」，产品名答不了。拿不到时退回 `difftab`（共用 `state/title.ts` 导出的 `PRODUCT_NAME`）。
- **`truncate` 必须落在装项目名的那个 `span` 上，不是顶栏本身**：顶栏是 flex 容器，`truncate` 留在容器上不起作用（子项的自动最小尺寸会把它撑开），长目录名漫过右边框或折成第二行，而 `truncate` 字样还在原地，看上去像已经处理过了。符号与开关 `shrink-0`，被裁的永远是名字。
- **分支状态放在左栏底部的状态条**（对应 VS Code 的 status bar），不与项目名挤在顶栏：挤在一行时先被裁掉的恰恰是分支名。状态条随第一份 state 一起出现，拿不到时整条不画。
- **顶栏之下是一行三个 tab（`Changes` / `Files` / `Search`）**，对应 VS Code 的 activity bar，**画成三枚靠左的图标、横排一行**——竖排要再占一列宽，而那一列是从文件名身上扣的。默认档是 `Changes`。提交历史不另占 tab，是 `Changes` 档里的一个分区（见 [`sidebar.md`](sidebar.md) 的「提交历史」）：「还没提交的」与「刚提交的」是同一个问题的两半。
  - **这一行本身不是 tablist**：`role="tablist"` 只挂在装 tab 的那个 div 上，行的右端按当前档站一枚按钮（`Changes` 下是列表 / 树切换，`Files` 下是 `Collapse all`，`Search` 下没有）。按钮写成 tablist 的孩子时读屏会把它报成又一个 tab，页面上看不出来（有断言）。
  - **通栏那条细线必须是行自己的 inset 阴影（`divider-b`），不是 `border-b`**：tab 选中的下划线要盖在它上面，`border` 画在 padding box 之外够不着，选中那一段就成了双线。这套机制与编辑器标签栏共用，全仓库只此一种。下划线用前景色而不是 `focus-border`——后者是键盘焦点的颜色，同色时两件事化成同一种蓝。
  - 行的右内边距与顶栏一致，两处的 `IconButton` 落在同一条竖线上（有断言）。
- **`Changes` 那枚图标与状态条上分支名前的是同一个 import（Lucide `GitBranch`）**，同一概念由编译器保证是同一个图形。所有 `<svg>` 走共用的 `Icon` 外壳，`size` 与 `aria-hidden` 只写一次。
- **只画图标的控件，名字只能由 `aria-label` 给**（`title` 再给一份 tooltip）；掉了它读屏里就是无名控件（有断言）。
- **切 tab 不动右侧面板（`activeEditor`）**：换的是侧栏在列什么，不是用户此刻在读什么。写成「切到 Files 就清空右侧」时页面看着正常，只是每瞄一眼目录树就丢掉正在读的 diff。
- **错误条位于左栏列表上方**，与变更列表的占位相邻。中断提示也走同一条，见 [连接与断线](#连接与断线)。
- **分支名前的分支图标在 detached 与取不到名字时照画**——它标的是「这一栏说的是 HEAD 在哪」，按情况藏掉只会让状态条左缘忽进忽出。那一行是基线对齐，图标需要单独居中，否则整个坐在文字基线上（有断言）。
- **分支名（连同图标）是一枚按钮**，点开「分支列表」（见 [`sidebar.md`](sidebar.md)）；detached 时照样可点——列表回答的是「仓库里有哪些 ref」。
- **与上游的差距排成 `<behind>↓ <ahead>↑`**，逐字照 VS Code status bar 的 `syncLabel`——这一栏是拿去与另一个窗口对照的，左右反过来时每看一眼都要在心里翻一次。**两个 0 仍都画出来**：「已同步」与「无上游」必须是两个样子（有断言）。
- **滚动的是中间那一层，不是左栏本身**：顶栏、tab 行、错误条、状态条钉在原处。`Files` 档滚的是 `<nav>` 本身；`Changes` 档滚的是两个分区各自那一层——共用一个滚动容器时历史一长就把变更列表滚出视野。左右两栏各有独立的滚动容器，SSE 刷新才能留住列表的滚动位置。**列表那层必须归零自己的自动最小尺寸**（`min-h-0` 或 `overflow-auto`），否则列表把整列撑高、状态条被挤出屏幕底部。
- **左栏宽度可拖**：`<aside>` 右边缘一条竖向把手（sash，照 VS Code），范围 200–960px、默认 320px，宽度是 `state/sidebar.ts` 的一个 signal。下限给名字留得出几个字，上限防止大屏上把 diff 面板挤到只剩行号（笔记本屏靠下面随窗口收的那道）。把手与「提交历史」那条横向分隔条是同一个组件 `Sash.tsx`。
  - **把手绝对定位叠在边框上**，不占布局宽度——做成第三个 flex 子项时它的宽度会从面板身上扣。悬停与拖动时只显出竖直居中的一小段握把，不是整条边变色。
  - **只有把手用的固定几何写内联样式，不写 Tailwind 类**：每个类都是产物里一条只服务一处的规则，内联几何值随 JS 分发。**`touch-action: none` 不能漏**：不带时触屏一按下就被认作滚动、发 `pointercancel`，拖几个像素就断。
  - **拖动走 pointer capture**：指针越过 diff 面板或离开窗口时 move 仍投递给把手。**拖动期间整页挂 `cursor: col-resize` 与 `user-select: none`**，松手（含 `lostpointercapture`）撤掉——不挂时光标一离开把手就闪回箭头、沿途 diff 文字被拖选成一片蓝。
  - **双击复位到 320px；键盘可达**：`role="separator"` + `aria-value*` + `tabIndex=0`，方向键与 Home / End 可调。
  - **上限还要随窗口收，这道交给 CSS**：内联 `max-width: min(960px, calc(100vw - 320px))` + `min-width: 200px`，窄窗口里 diff 面板不会被挤到 0；signal 存的是用户选的宽度，窗口拉回时自己回到原档，不必监听 `resize`。**代价是选的与屏幕上的可能不等**：拖动与键盘的起点读 `shownSidebarWidth()`（按式子算，不量 `offsetWidth`——signal 到 DOM 的绑定是异步的，连发方向键会读到旧值），否则窄窗口里的拖动全落在看不见的区间里。
  - **拖动时一个组件都不重渲染**：宽度以 signal 本身交给 `style`，由 `@preact/signals` 直接改 DOM；在 `App` 里读 `.value` 等于每个 pointermove 重渲整棵树。
  - **宽度刷新后保留**：记在 `localStorage`，只活到同一实例的刷新（跨不了实例，见「主题开关」）。**拖动中不写、松手写一次**——每个 pointermove 写一次是白费的同步 I/O；键盘与双击复位不经过拖动，改了即写。
  - 拖宽左栏可能让 diff 面板跨过并排阈值而换版式：**不为此做任何事**，`outputFormat` 量的本来就是面板自身的 border box；手动固定过版式就不再跟（见 [`diff-render.md`](diff-render.md) 的「版式：按面板宽度自动切，可手动固定」）。
- **右侧 `<section>` 里是一到两个编辑器组**（`EditorGroup.tsx`，分屏与两组之间那把把手见 [`editors.md`](editors.md) 的「分屏」）。**`sashDragging` 记的是哪一把（`sidebar` / `pane` / `split`）连同轴向，不只记轴向**：两把竖向把手同轴，按轴向判时拖一把、另一把的握把也跟着常亮。

## 连接与断线

- **断线态由 SSE 维护。** `error` 立即置为断线，保证后端退出后无需等待用户操作。恢复连接时 `open` 清除断线态并补取一次。切回标签页时，若已标记断线，补取仍由新连接的 `open` 负责，避免连续刷新两轮。
- **网络错误统一显示为 `Disconnected`。** `getJson` 将 `fetch` 抛出的网络错误转为各面板原因槽位使用的同一标签。
- **左栏错误条优先显示唯一一条恢复指引。** 断线时替换原有的 `loadError`，文案为 `difftab has stopped. Run difftab again in the terminal to reopen this repository.`。新实例由系统分配端口，请从终端打开新标签页。变更列表占位与历史的 `Load more` 在断线时只显示 `Disconnected`。

## Quick Open 与全局快捷键

**`⌘P` / `Ctrl+P` 或顶栏那枚 `Go to File`（Lucide `FileSearch`）弹出 Quick Open：照 VS Code，一个 quick pick，按文件名模糊匹配全仓文件，选中即以固定 tab 打开全文。** 状态在 `state/quick-open.ts`，组件是 `QuickOpen.tsx`，外壳与分支列表共用 `QuickPick.tsx`（见 [`sidebar.md`](sidebar.md)）；数据是 `/api/files`（见 [全量文件列表](files.md#全量文件列表)）。

- **每次打开取一次文件列表，不随 SSE 重取**；取到过就先用旧的、回来再换（`latestWins`），与分支列表同一套。
- **模糊匹配是子序列匹配，不分大小写**（`matchPath`）：查询的每个字符按序出现在路径里即命中。打分偏好 basename 里的命中、连续命中与段首命中，同分时短路径在前；命中下标交给行去加粗。一次最多画 200 条，规则同分支列表。
- **空输入列当前的变更文件**（`repoState.files`；工作区里已不存在的不列——它唯一能打开的是一条错误，判据同 `Open file` 的 `isAbsentFromWorktree`）。VS Code 在这里列「最近打开」，本工具最常要跳的是 agent 刚改过的那批。
- **一行 = 文件名 + 目录**，两段同住一个 `truncate` span（理由同变更列表），`title` 是完整路径。
- **选中走 `openFile` 的固定档**（照 VS Code `workbench.editor.enablePreviewFromQuickOpen` 的默认 `false`），不切侧栏档位。关闭后焦点交还给打开前那个元素。
- **全局快捷键挂在 `document` 的 `keydown` 上，只有三条**：`⌘P` / `Ctrl+P` 开 Quick Open（`preventDefault` 拦下浏览器打印），`⌘⇧F` / `Ctrl+Shift+F` 切到 `Search` 档并聚焦、全选输入框，`⌘\` / `Ctrl+\` 把活动 tab 分到另一组（`Split Editor`，见 [`editors.md`](editors.md) 的「分屏」）。**按 `event.key` 认键，不按 `event.code`**：空态与 tooltip 写的是字符，按物理键位认时非美式布局上写的与按的不是同一个键；代价是 `\` 要 `AltGr` / `Option` 才打得出的布局上按不到（带 `Alt` 的一律不认），那里仍有拖动。Mac 判 `metaKey`、其余判 `ctrlKey`——两个都认时会吃掉 macOS 输入框里 `Ctrl+P`（光标上移一行）这条系统级 Emacs 键位。按钮的 `title` 按平台写 `⌘P` 或 `Ctrl+P`。
- **快捷键连同它们的名字只有一份清单**（`SHORTCUTS`，与 `handleGlobalKey` 同住 `state/shortcuts.ts`）：按钮与侧栏 tab 的名字和 tooltip（格式只在 `withShortcut` 写一次）、Quick Open 弹窗的名字、右侧空态的快捷键列表都从它取（`Split Editor` 没有按钮，空态是它唯一露面的地方，所以照列，即便空着时按它什么都不做），改键或改名时界面上一起变（本节上面写的具体按键是文档，要手动跟）。

## 主题开关

**顶栏那个按钮是三档循环：跟随系统 → 亮 → 暗 → 跟随系统。** 默认跟随系统，即加开关之前的全部行为；显式选过的档记在 `localStorage`。为什么是三档、为什么不做多标签页同步，见 [`../decisions/web.md`](../decisions/web.md)。CSS 那侧的机制在 [`style.md`](style.md) 的「明暗切换」，本节只管状态与控件。

- **「跟随系统」是属性不存在，不是 `data-theme="system"`**：CSS 不必为它写第三条规则，`localStorage` 里也只有两个合法值。
- 接线在 `state/theme.ts`：一个模块级 signal + 一个 `effect` 接到 `document.documentElement`。**同一个 effect 顺带写 `localStorage`**——拆开就会出现「切了但没记住」，只在刷新后才看得见。
- **`localStorage` 的读与写各自 `try/catch`，收在 `state/storage.ts` 一处**（主题与把手尺寸共用）：Safari 隐私模式下取值就会抛。抛了只在内存里生效；脏值退回跟随系统。
- **进 `localStorage` 的只有两类：主题与三把把手调出的尺寸**，读写纪律相同。**但「跨会话」目前只到同一实例的刷新为止**：后端 `listen(0)` 端口随机，而 `localStorage` 按 origin（含端口）隔离，换一次启动就归零。**没有任何门禁看得见**（`theme.test.ts` 跑在同一个 happy-dom origin 里）；被排除的修法见 [`../decisions/web.md`](../decisions/web.md)。**把手尺寸因此也只保证「刷新后还在」**——那正是要它落盘的全部理由：拖好的版面不该被一次刷新打回默认。**其余页面状态——列表版式、分区折叠态、标签栏——不进 `localStorage`**：跨实例存不住，而单为刷新去记它们没人要过；要加时照把手这一份走，读写经 `storage.ts`、脏值退回缺省。
- **在 `render()` 之前接线**，但**首帧仍可能闪一下系统色**：CSP 是 `script-src 'self'`，塞不了惯用的 pre-paint 内联脚本。代价只落在选了与系统相反档的人身上、闪一帧，为它开 `unsafe-inline` 或维护脚本 hash 不划算。
- 控件只画图标，`title` 与 `aria-label` 分别是 `Follow system` / `Light` / `Dark`——三个词会跟项目名抢宽度。图标是 Lucide `Monitor` / `Sun` / `Moon`；`lucide-preact` 只进 `devDependencies`、构建期 tree-shake。

## 页面标题

**浏览器标签页标题是 `<仓库名> · difftab`。** 仓库名取自 `RepoState.repoName`（工作区根目录名，linked worktree 下正好把同一仓库的多个工作区分开）。

- **仓库名排在产品名之前**：标签被压窄时从尾部截断，产品名在前时一排标签长得一模一样。
- 取不到仓库名时退回纯 `difftab`，不画占位符。
- **仓库名是用户数据，不受「一律英文」约束**，与 CJK 门禁不冲突——它是运行时的值，不落在产物里。
- 接线是 `state/title.ts` 里一个 `effect`，不挂在组件生命周期上。`index.html` 的 `<title>difftab</title>` 是 JS 跑起来之前的兜底。
