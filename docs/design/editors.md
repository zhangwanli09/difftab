# 编辑器标签页与分屏

[编辑器状态](../../src/web/state/editors.ts)管理一到两个组。每组维护有序标签列表和活动键，正文类型由活动项派生。参见[正文视图](views.md)、[补丁渲染](diff-render.md)与[决策](../decisions/editors.md)。

## 编辑器标签页

多工作区的路径和提交哈希在前端按[工作区标识](../../src/web/state/workspaces.ts)区分，展示、复制和请求时还原原值。全局总览与各工作区总览分别有独立的标签键，共享同一工作区的可见段缓存。以下列出单工作区的键。键只做比较，不反解析。同键在每组最多一份。只有工作区单文件标签提供 `worktreePathOf`，用于左栏高亮、文件树定位和标签染色。

| 种类与键 | 标签与入口 | 收到 SSE 后 |
|---|---|---|
| `diff:<path>` | 变更列表，文件名 | 所有组按路径核对，消失则关闭，改名则跟随。重取可见补丁 |
| `file:<path>` | Files、Open file、Quick Open、搜索、Markdown 预览中的文件链接，文件名 | 重取可见全文。文件被删则显示错误，保留标签 |
| `commit:<sha>:<path>` | History 中的文件，文件名与短哈希 | 已加载提交保持不变。合并提交在正文说明与第一父比较 |
| `commit-changes:<sha>` | 提交行的 Open Changes，短哈希与打开时带入的主题 | 复用提交详情，缺失或失败时可重试。`path` 存 sha |
| `changes:` | Changes 分区的 Open Changes，标题 `Changes` | 清除消失的段，按可见性重取。空列表显示 `No changes`，保留标签。`path` 为空串 |

### 预览与固定

- 单击已有标签只切换。新预览原位替换本组唯一的 `pinned === false` 标签，没有预览则追加。双击只调用幂等的 `pinEditor`，避免重复请求或取消固定。
- `Open file`、Quick Open 和 Markdown 文件链接直接固定已有标签或追加固定标签，保留原预览。多文件视图单击打开预览，双击标签固定。
- 关闭活动标签先选右邻，再选左邻。切侧栏、切列表版式或折叠目录都保留当前编辑器。切换活动文件时，[Files](sidebar.md#文件浏览器) 展开定位。标签不写入本地存储。

### SSE 刷新与缓存

1. [refresh](../../src/web/state/store.ts) 在取状态前先重取各组可见全文。`visibleEditors` 按键去重。
2. 对所有工作区 diff 先匹配 `path`，再匹配 `oldPath`。A 改名为 B 后又新建 A 时优先保留 A。改名保留固定态并更新活动键，目标已打开时保留目标位置，固定态取或。移除用 `removeEditor`，避免 `closeEditor` 提前重取邻居。
3. `forget` 同时删缓存和作废在途请求（`latestWins`）。另一组仍打开同键时保留缓存。多文件视图按段管理，见[整次提交](views.md#整次提交视图)与[工作区改动](views.md#工作区改动视图)。
4. 新状态到达并核对完标签后，重取两组当前可见项。本轮已请求全文的文件只按新列表取改动标记。若等待期间最后一份全文标签已关闭或被替换，跳过该文件。后台标签激活时再检查。保留已有正文直到新请求完成，避免表格卸载丢失展开状态。

路径缓存只为每个键最新的在途请求保留票据。请求成功、失败或缓存清除时释放票据。关闭后立即重开同一路径，旧请求也不能写回结果或释放新请求的票据。

提交补丁按请求选项复用。`loading` 记录请求档位，`ready` 记录实际返回档位，重取中用 `pending` 标记目标。档位相同且已有结果或正在加载时跳过，避免连续事件让慢请求一直失效。失败后可重试。

### 上下文

`diff` 与 `commit` 标签各记一档，同键跨组同步。改名和合并同键时取下表靠后的档位。关闭最后一份或预览被替换后重置。多文件视图按段独立记录。

| 档位 | 转移条件 |
|---|---|
| `hunks` | 初始取三行上下文。首次展开请求整份，工作区条目已消失时不发请求也不改档 |
| `full` | 后续请求带 `fullContext=1`。实际结果以 `text.full` 为准 |
| `unavailable` | 整份请求返回 `full: false` 或 `too-large` 后禁用展开，后续只取三行。文件缩小后需关闭重开 |

## 分屏（编辑器组）

**右侧面板最多两组编辑器，左右并排**（照 VS Code 的 editor group，封顶两组、不做上下与网格）。状态是 `groups`（长度 1 或 2）+ 焦点组 `activeGroup`；每组一个 `EditorGroup`：自己的 tab 列表、活动键、量出来的宽度。`editors` / `activeEditorKey` / `activeEditor` / `activeEditorPath` 是**焦点组**的只读派生。

- **入口是拖动与一条快捷键**：把 tab 拖到另一组的正文或标签栏，或在只有一组时拖到正文贴左 / 右边的那 1/3（在那一边分出新组，遮罩盖那半边；分到左边时原来那组退到右边，按组 `id` 挂载、不重挂）。**正文中间那 1/3 不收**（照 VS Code）：拖出 tab 后反悔、在本组正文上松手时什么都不该发生；键盘上 `⌘\` / `Ctrl+\` 见下一条。拖动走 HTML5 drag and drop，**拖的是哪个 tab 记在 `draggingEditor` 这个 signal 上，不从 `dataTransfer` 里读**：`dataTransfer` 只在 `drop` 时可读、`dragover` 时读不到内容，而判投放区恰恰在 `dragover`；`dataTransfer` 上只写一份占位（Firefox 不写不起拖）。投放区画一层 `pointer-events: none` 的遮罩，颜色 `editor-group-drop-background`。
- **快捷键是复制，不是移动**（`splitActiveEditor`，照 VS Code `workbench.action.splitEditor`）：焦点组的活动 tab 在另一组再开一份并固定，焦点跟过去，源组不动。**DOM 焦点也要跟过去**（`groupFocusRequest`，目标组渲染完之后聚焦它的活动 tab；signal effect 的通知排在渲染之后，新开的 tab 已经在 DOM 里）：只改焦点组时键盘焦点还留在源组，下一次 Tab 落在源组里，`focusin` 就把焦点组换了回去，之后 Quick Open 与左栏的点击又开回源组。只有一组时先分出右组，已有两组时就开在另一组，**不分第三组**。所以**只有一个 tab 的组也能分**——源组那份留着，不会移空。另一组已开着同键时只切过去，同拖动。按住不放的自动重复与 Quick Open 开着时不认（前者让焦点在两组间来回跳，后者在浮层底下换掉焦点组、选中的文件开到另一组），但照样 `preventDefault`。不另发请求：源组那份正在屏幕上、缓存两组共用，新开的这份拿到的就是最新的。HTML5 drag and drop 对键盘不可达，没有这条时只用键盘的人打不开第二组，两组之间那把「键盘可达」的把手也就无从谈起。
- **只有一个 tab 的组不能再拖出新组**：分出去等于原地不动，左右两半的投放区都不亮。**同一组内拖动不排序**，标签栏只接受来自另一组的 tab，插到指针落在的那个 tab 之前或之后。
- **拖过去即固定**（照 VS Code）：拖动是明确意图，留成预览会被下一次单击顶掉。目标组已开着同键时只切过去，不并排两个同键 tab；上下文档取靠后的那档。
- **组空即合并**：拖走、关掉、或被 SSE 收编掉最后一个 tab 时这一组消失，焦点落到剩下那组；只剩一组时空着就画空态。**两组时永远没有空组**——空组只会是一块不能做任何事的白地。
- **焦点组**：组的根元素 `pointerdown` / `focusin` 时成为焦点组。左栏的单击、双击、`Open file`、Quick Open、搜索命中、History 一律开在焦点组；左栏的高亮与 `Files` 树的定位跟焦点组的活动 tab 走。**非焦点组的活动 tab 文字用次要前景色**：否则看不出左栏此刻跟的是哪一组。动作区的按钮作用于**所在那一组**的活动 tab，不读焦点组——点下去之前焦点不一定已经过来。
- **同一个 tab 可以两组各开一份**：两份共用同一格缓存（缓存按路径 / 键存，不按组）。所以**关掉一份、或作为预览被顶掉时，另一组还开着同键就不 `forget`**（判据 `isOpenAnywhere`）：否则另一组那份的缓存被删、在途请求被作废，它退回 `Loading…`、再也不取。**上下文档跨组同步**：`setEditorContext` 改写所有组里同键的那一项，新开同键 tab 与逐组改名并入之后对齐到靠后的那档（`syncContext`）；各持一档时两组的请求会轮流改写同一格缓存。
- **两组之间的把手调左组占的百分比**（`splitPercent`，20–80，默认 50，一位小数），以 signal 本身交给 `style`、拖动时不重渲染，与左栏、History 那两把同一个 `Sash.tsx`；双击复位、方向键可调、刷新后保留（同左栏宽度，见 [`web.md`](web.md)）。**把手挂在 `App` 里两组之间一个零宽的 `relative` 槽里，不挂进左组**：挂进去时左组「被点到即成为焦点组」那条会把拖把手也算进去，焦点组跟着跳。
- **两组的视图各自卸载重挂**、各自滚动；跳行请求（`revealRequest`）不分组，两组开着同一个文件时两边都跳——不为此分组。

## 标签栏与视图

**标签栏是面板唯一的 chrome，排在滚动区域之外。** 面板是一列 flex：`EditorTabs` 占第一行，底下 `Panel` 那一层（`min-h-0 flex-1 overflow-auto`）才滚。不再有路径横杠或面包屑——「在看哪个文件」由活动 tab 回答，完整路径挂在 tab 的 `title` 上。

- **一个 tab = 种类图标 + 文件名 +（同名时的）目录 + 关闭按钮**（commit-changes 是图标 + 短哈希 + 主题，见上文）。图标按 `kind`（`FileDiff` / `FileCode` / `GitCommitHorizontal` / `GitCompare`，同一张 `KIND_ICON`；changes 与 commit-changes 同一枚，它们是同一种多文件视图，tab 上的字已经分得开），是同一路径两个 tab 之间唯一的视觉差别。文件名与目录**同住一个 `truncate` span**，理由同变更列表。预览 tab 的名字 `italic`，那个 span **常驻 `pr-0.5`**：斜体末字形的墨迹伸出它的 advance 宽度，而 `truncate` 的 `overflow: hidden` 按 padding 盒裁，零右 padding 时末字母被削掉一角；常驻而不是随 `italic` 加减，是为了双击固定时 tab 宽度不跳。
  - **目录只在栏里有同名文件时才画，且只画最短可区分后缀**（照 VS Code `labelFormat: default`）：常显时每个 tab 都宽出一截，栏里多数时候并没有要区分的东西。判据是「栏里有**不同路径**的 tab 文件名相同」——同一路径的 diff / file / commit tab 不算，它们之间靠图标与短哈希区分，目录一模一样、画了也分不开。段数 = 1 + 与其余每个同名路径的公共尾段数的最大值，截到全长；没取全时前面写 `…/`，根目录下的文件没有目录段、画空（`packages/{foo,bar}/src/index.ts` → `…/foo/src` 与 `…/bar/src`）。**取尾段而不是整段目录**：能区分的那段常在中间，整段画出来会被 `max-w-64` 从右端裁掉，剩下的两个 tab 还是一个样。完整路径照旧在 `title` 上。表在 `EditorTabs` 按整栏算一次再逐个下发——单个 tab 看不见邻居，关掉一个同名 tab 时另一个的目录要跟着消失。
  - **文件名按 git 状态染色**（照 VS Code `workbench.editor.decorations.colors`），查的是文件树那一张 `codeByPath`、颜色是同一张 `CODE_COLORS`：同一个文件在树上与 tab 上必须是同一个颜色，自己再按 `FileEntry` 推一遍会在冲突、暂存加改动这些归并上漂开。只染名字，目录与短哈希自带次要色。**commit tab 不染**：它是一份历史补丁，工作区此刻的状态说的不是它——与「commit tab 活动时 `activeEditorPath` 为 `null`」同一条判据，两处都调 `worktreePathOf`，不各写一遍 `kind === 'commit'`——多一种显示非工作区内容的 tab 时只改了一处，症状是 tab 染着工作区的色、左栏却不亮。**每个 `Tab` 用 `useComputed` 取自己那一格**（同文件树的行）：`codeByPath` 每个 SSE 都换一份，直接读时每次刷新整栏重画。这里包 prop 不会停在上一个（见[视图外壳](views.md#视图外壳)）：`Tab` 按 `keyOf` 挂载，路径与种类都在键里，改名即重挂。
  - **关闭按钮只在活动 tab 上常显，其余悬停或键盘焦点在 tab 内时才露出**（照 VS Code）。**用透明度藏而不是不渲染**：位置留着，悬停时 tab 宽度不跳。键盘那半条是 `group-focus-within`（不是行内动作那种 `has-focus-visible`）：活动 tab 本来就常亮着 ×，鼠标点过后焦点留在 tab 内也不会多钉住什么。`IconButton` 的悬停底色是半透明叠加的 `toolbar-hover-background`，否则在非活动 tab 的悬停底色上看不出反应。
- **关闭按钮是 tab 按钮的兄弟，不是孩子**：套在里面时 tab 不是按钮，得手写 `tabIndex` / Enter / Space、另开手型光标规则、每个处理器加「来自 × 的事件不处理」守卫（不守时快速双击 × 会把滑到指针底下的邻居静默固定住），且 `role="tab"` 的子元素在无障碍树里只当文本、读屏看不见 ×。并排之后这些一起消失。中键（`auxclick` 且 `button === 1`）也关闭。`role="tablist"` 带 `aria-label="Open editors"`。
- **栏是两层：外层管高度、底色与通栏分隔线，里面的 `role="tablist"` 只装 tab、管横向滚动，右端的编辑器动作区是 tablist 的兄弟**——与侧栏那行 tab 同一种切法。动作按钮躺进 tablist 时读屏把它报成又一个 tab，且会随 tab 一起横向滚出视野。动作区 `shrink-0`，tab 再多也钉在右端。
- **选中态是 tab 自己的 `border-b`，通栏分隔线是外层的 `divider-b`（inset 阴影）——与侧栏那行 tab 同一套机制**。**这一栏是这套机制存在的理由**：tablist 是滚动容器，按 padding box 裁内容，「`border-b` + tab `-mb-px`」的教科书写法伸进 border 带的那 1px 会被裁掉——下划线看不见，还留下 1px 纵向可滚溢出，「始终显示滚动条」的系统设置下就是一条常驻滚动条。tablist 被 flex 拉满外层高度，tab 的 `border-b` 于是落在外层阴影那 1px 上、画在它上面。活动 tab 带 `bg-editor-background`，与正文连成一片。
- **栏与左栏顶栏同高**（有断言）。**tablist 横向滚动、每个 tab `shrink-0`、滚动条隐藏（`scrollbar-none`）**：画出滚动条时栏会被撑高、与顶栏错开。**活动 tab 要自己滚进视野**（`scrollIntoView`，`inline: 'nearest'`）：否则溢出后新开的 tab 在屏幕外，正文换了而栏上看不出变化。**动作区的按钮数变了也再滚一次**（有断言），判据是数按钮的那一个 computed（每组一份的 `actionCount`），不是「画不画」——在 `text` 与 `untracked-text` 两种补丁之间切时，版式按钮一直在，忽略空白那一枚却会进出：新开的全文 tab 先以 `loading` 激活、滚到 tablist 末端，正文就绪后复制按钮才挤进来，tablist 窄一截而 `scrollLeft` 不动，活动 tab 的右端连同 × 就被裁掉。拖窄侧栏或窗口同样会让 tablist 变窄，那一路不跟——要接 `ResizeObserver`，眼下不做。
- **切 tab 是卸载重挂，滚动位置不保留**：一份 diff 的 DOM 动辄数万行，N 个 tab 常驻挂载等于 N 份 DOM，`outputFormat` 一变每份都要重排。**卸载重挂靠 `EditorGroupView` 给视图按 tab 键 `key`**：只换 `path` prop 时 `Panel` 连同 `scrollTop` 留着，B 从 A 的偏移量打开，而换视图种类时又从顶部开始——两种切法必须一个样子。视图里不再另给 `Payload` 一份 `key`。
- **右侧空态只在栏里一个 tab 都没有时画**（`PanelEmptyState`），照 VS Code 的空编辑区列**一列全局快捷键**（`Go to File` / `Search` / `Split Editor`，前两条的名字与顶栏按钮、侧栏 tab 同一份），不再说「点左边一个文件」——左栏就在旁边，这句不带信息。**不画 VS Code 列表上方那枚大号 logo 水印**：试过，放在这个面板里看着突兀。
  - **不说「工作区干净」**：左栏 `Changes` 档空着已经答了「为什么没得看」，右侧再说一遍只是重复。
  - **快捷键列表与全局快捷键同一份清单**（`state/shortcuts.ts` 的 `SHORTCUTS`），只展示、不可点——前两条的入口在顶栏与侧栏 tab 上已经有了，`Split Editor` 有拖动。**布局照 VS Code**：一行一条、名字靠左、按键靠右；宽度随内容、两列只隔一小段（定宽时名字与按键离得太远，看着不像一行）；按键各一个 `<kbd>`，配色取 VS Code 的 `keybindingLabel.*`，按平台写 `⌘` 或 `Ctrl`。**按键那一列 `aria-hidden`**，读屏只念名字：一串 `⇧⌘F` 念出来是「shift symbol, place of interest sign」，与按钮 tooltip 里快捷键不进无障碍名同一条理由。
  - **空态居中**，`flex-1` 撑满面板是居中成立的前提（有断言）。**居中用里层 `m-auto` + 外层 `overflow-auto`，不用 `justify-center`**：面板比这一块矮时后者往上下两头溢出，顶上那截滚不到；auto margin 放不下时归零，从顶上排起、照常能滚（有断言）。
  - **其余提示（loading / error / binary / too-large / symlink）仍是 `Notice` 贴左上**：它们说的是「这个文件怎么了」，居中反而像整个面板坏了。

### 动作区

按钮按所在组的活动标签和正文状态显示。图标与顺序见 [EditorTabs](../../src/web/components/EditorTabs.tsx)。开关全页共享。同一实例内刷新后，[本地存储](web.md#主题开关)分别恢复 `Word Wrap` 和 `Hide whitespace changes` 的状态，版式与预览恢复默认。

| 正文 | 从左到右 | 条件 |
|---|---|---|
| 全文文本就绪 | Word Wrap、Copy file contents、Preview | 换行默认关，预览时隐藏。复制始终使用缓存原文，按钮按标签键重置反馈，复用[行内复制](changes.md#行内动作copy-path-与-open-file) |
| 单文件补丁就绪 | Word Wrap、Hide whitespace changes、版式、Preview | `text` 支持前三项，`untracked-text` 支持换行和版式。显示 SVG 预览时隐藏前三项 |
| 多文件视图 | Word Wrap、Hide whitespace changes、版式、Preview | 文件清单就绪且非空就显示前三项，避免随懒加载进出。已取的任一段有 `preview` 才显示预览按钮 |

- 空白开关默认关，用固定名称和 `aria-pressed` 表示状态。切换时重取各组可见补丁和可见段。版式按钮写[目标版式](diff-render.md#版式按面板宽度自动切可手动固定)。
- `Preview` 固定在最右端，避免切换时移动。SVG 看 `preview`，默认开。Markdown 只在全文看 `markdown: true`，默认关。两个信号独立，切换无需重新取正文。跳行时[源码优先](views.md#文件视图)，按钮同步显示未按下。
