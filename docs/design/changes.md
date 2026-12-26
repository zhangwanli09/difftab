# 变更列表与共用树行

[页面骨架](web.md#页面骨架)负责侧栏切换。[Files 与 History](sidebar.md)复用这里的行布局和动作。

## 变更列表

**一行的构成是「文件名 → 目录 → 状态位」。** 目录跟在文件名之后、小一号、次要色、不带尾部斜杠；状态位在行尾靠右，成一列定宽字母（对应 VS Code Source Control 的 decoration）。判据是**侧栏宽度有限而 `truncate` 从右边裁**：路径在前时先被裁掉的恰恰是文件名，故空间不足时先牺牲目录、保住文件名。

- **两段必须同住一个 `truncate` span**（名在前、目录作为它的行内子元素）。拆成两个平级 flex 子项时两件事一起坏、都不报错：各自成为 scroll container 后基线按边框盒合成，两段按底边对齐、看着没对齐；谁先被裁只能靠 flex-basis 调。同住一个 span 时两段共用一个行盒，省略号天然先吃掉目录（有断言）。
- 整行挂 `title={file.path}` 补完整路径；不挂在目录 span 上——它被裁到零宽时就没得可悬停了。
- **文件名不染色，只有本组那一位是 `D` 时加删除线**（照 VS Code Source Control：颜色只在行尾字母上，删除行划掉名字）：已暂存组看 X、其余看 Y。删除线只挂在名字上，目录段不带（有断言）。`Files` 档与 tab 染名字是照 VS Code 的 explorer 与编辑器标签，那是另两处的约定，不往这里搬。
- **`R` 有自己的颜色**（`--color-git-renamed`，照 VS Code `gitDecoration.renamedResourceForeground`），不借 `M` 那一格：借了时改名行在列表里与改动行同色，而 VS Code 里它是绿的。`C` 仍借 `A`——VS Code 没有复制这一档。
- **不画重命名来源**（照 VS Code，只显示新路径）：`RM` 条目在 `Changes` 组那一行印的是 `M`，再标「`← old`」读起来像在说这一侧的改动是改名。改名只在点开后的 diff 里说（`RenameNotice`）；**取 diff 照样带 `oldPath`**，那是 git 配对用的，不是展示。
- **不做文件类型图标**：要么引一套 SVG 去顶体积门禁，要么自维护一张扩展名→颜色表，换来的只是观感。
- **状态位的外壳是 `STATUS_SLOT` 一个常量**，三种记号（状态字母、冲突感叹号、目录圆点）共用，不一致时冲突组那一列会横着挪一截。记号比文件名淡一档（照 VS Code），**淡一档必须走 `opacity`，不能走 token 的 `/75` 修饰符**——双值 token 经 `color-mix()` 会让整条声明作废（红线）。
- **工作区干净时列表区什么都不画**，不说 `No changes`：空着的列表本身就是答案，再加一句只是噪音（有断言）。
- **列表区的两句占位（`Loading…`、取不到）共用 `SidebarPlaceholder`，一起居中在列表区正中**：它们轮流占同一个 `<nav>`，各摆各的位置时首次加载失败就是「贴左上 → 跳到正中」闪一下。`History` 分区的几句占位也用它。`<nav>` 是块盒，占位得 `h-full` 才真的居中（有断言）。不配图标，也不与右侧面板的空态合成一个组件。
- **左栏所有行一律 24px，行高由列表区 `<nav>` 的 `text-sm/6` 给、底下全靠继承，行自己不写字号也不给纵向内边距**：一行里嵌着小一号的片段，行高由 line-height 定时它们共用同一个行盒；靠 `py-*` 凑时两个视图曾各凑各的，切一次 tab 行高跳一截（有断言）。**唯一例外是分组标题**：它自带 `text-xs`，Tailwind 的 `text-*` 会重设 line-height，得自带 `/6`。
- **两棵树的行骨架只在 `tree-row.tsx` 一份**：`ROW_BASE`（间距、焦点环）、`indent()`（左内边距，平铺列表取第 0 层）、展开三角与它等宽的占位、`TreeRow` 本身。各写一份时改一处不报错，只是切一次 tab 缩进或间距跳一截（有断言）。它独立成文件是因为 `FileTree` 已 import `ChangeList`，反向会成环。
- **两棵树的每个子层左侧画一条缩进引导线，指针在列表区时才显形**（照 VS Code 的 `workbench.tree.renderIndentGuides: onHover`，颜色 token 照 `tree.inactiveIndentGuidesStroke`——不做活动高亮，每条线都是 inactive 那档）：每层只缩进 12px，agent 的改动又常在四五层深的路径里，没有线时 320px 侧栏里看不出一行属于哪个目录。机制只在 `tree-row.tsx` 一份（`TreeLevelList`），各条均有断言：
  - **横坐标对准父目录展开三角的中心**，与 `indent()` 从同一个缩进常量算——各算各的时改缩进量不报错，只是线与三角错开。根层不画。
  - **画在子层 `<ul>` 的 `::after` 上、不给 z-index**：排在这一层所有行之后，于是盖在悬停与选中底色上；给 `z-10` 会与 sticky 分组标题按 DOM 顺序比，滚到标题底下时线画在标题上。不吃点击。
  - **悬停作用域挂在列表区 `<nav>` 上，是具名 group**：挂在每棵树的根上时 `Changes` 档悬在一组上另一组不亮；裸 `group` 已被行占着。**触屏常显**，理由同行内动作。
  - 不做 VS Code 那档「活动引导线高亮」（包含选中行的那条加深）。平铺列表（含提交展开后的平铺清单）不画；提交展开后的树版式从第一层起就画，对准提交行那枚展开三角——提交本身就是这棵树的根。

### 列表与树两种版式

**tab 行右端那枚开关在平铺列表与目录树之间切换，默认列表。** 对应 VS Code 的 View as Tree / View as List：agent 单次改 300+ 文件时目录段满屏重复，树把同一目录的文件收在一起。开关的图标与文案表达的是**目标视图**（它是动作按钮，不是状态灯）。只在 `Changes` 档画。**同一枚开关同时管 `History` 分区里提交展开后的文件清单**（同一个 `changeView`，照 VS Code 的 `scm.defaultViewMode` 也作用于 Graph）：两个分区同住这一档，各一枚开关时要给 History 另找位置，且两处版式可以不一致，换不来什么。History 那侧的细节在 [`sidebar.md`](sidebar.md)。

- **版式只活在本次页面里，不进 `localStorage`**（跨不了实例，见[主题开关](web.md#主题开关)）。状态是 `state/change-tree.ts` 的一个模块级 signal。
- **分组标题两种版式都留着**：三组是 git 语义（同一个文件可同时在两组），树只是组内的排法。
- **组内按 VS Code 的 `comparePaths` 排序，不沿用 git 的字节序**（`store.ts` 的 `comparePaths`）：逐段比，**同一层里文件排在子目录之前**，段内用 numeric、不分大小写的 collator。字节序与读者在编辑器里看到的那份对不上；porcelain v2 先吐已跟踪、再吐 `?`，整组重排也顺带把未跟踪文件归到它们该在的位置。
- **冲突一律印 `!`，悬停给出原始 XY**（`Conflict (UD)`）。VS Code 把 `DU` / `UD` 印成 `D`，这里不跟：`Files` 档只拿得到归并后的 `ChangeCode`，跟了的话同一个文件在两档字母不一样。
- **分组标题 `sticky top-0` 必须带 `z-10`**：每一行的 group div 是 `relative`，与标题同为 positioned、同为 `z-index: auto` 时按 DOM 顺序绘制，滚到标题底下的行会画在标题上面（有断言）。
- **树由 `buildChangeTree(files)` 从路径纯算出来，用 `useMemo` 不用 `useComputed`**：`files` 是 prop 不是 signal，computed 不会随它重算——SSE 刷新后树停在旧的那份。每层目录在前、文件在后，各自沿用传入列表的次序、不另排序。
- **单子目录链紧凑合并**（VS Code 的 compact folders）：只有一个子节点且它是目录时合并成 `src/web/components`，`path` 取链尾。有文件的目录不合并。
- **折叠态记 collapsed 集合（`collapsedChangeDirs`），不记 expanded**：默认全展开，SSE 新冒出来的目录不用登记就是展开的；记 expanded 时漏登记的新目录默认收起——页面上只是「刚改的文件没显示出来」。
- **折叠键带作用域**：变更列表是分组 id（`${groupId}:${path}`），提交是 `commit:${sha}:${path}`。同一个目录可同时出现在两组、或两条提交里，不带作用域时折 Staged Changes 里的 `src` 会连 Changes 里的一起折掉。陈旧的键不清理。
- **不复用 `state/tree.ts` 的 `expandedDirs`**：那份默认收起、且 `refreshTree` 按它发请求，混进去每折一个变更目录就多一趟 `ls-files`。
- **文件行不再画目录段**（祖先节点已经说了）。
- **选中态不变**：仍是 `activeEditorPath` 按 `path` 比，切版式不动右侧。
- **变更树不提供 `Collapse all`**。

### 行内动作：`Copy path` 与 `Open file`

**悬停一行（或键盘焦点落在行内）时，状态位之前露出两枚图标按钮：`Copy path` 把仓库相对路径写进剪贴板，`Open file` 以 file tab 打开该文件此刻的全文；点行本身仍是打开 diff。** 照 VS Code Source Control 的 inline action：看完补丁最常见的下一步是把路径贴给 agent 或终端，或顺手看一眼整个文件。`Open file` 调目录树那条 `openFile` 并走**固定**档（照 VS Code `git.openFile` 的 `preview: false`），不切侧栏档位（机制在 [`editors.md`](editors.md)）。**`Files` 档的文件行与两棵树的目录行只有 `Copy path`**。为什么不是右键菜单、不复制绝对路径、不弹 toast，见 [`../decisions/web.md`](../decisions/web.md)。本节各条均有断言。

- **`Copy path` 走 `navigator.clipboard.writeText`**——服务绑定 loopback，三家浏览器都视为 secure context。**反馈画在按钮自己身上**：成功后换 `Check` 图标与 `Copied` 文案、1.5s 复原；失败静默（只剩用户拒了权限这一种，320px 里没地方放错误条）。计时器随组件卸载清掉。
- **`Copy path` 排在 `Open file` 左侧**，`Open file` 紧贴状态位。
- **按钮是行按钮的兄弟，不是孩子**（按钮里不能套按钮）。**行按钮与按钮外壳同住一个 `group relative` 的 div（`ROW_GROUP`），`<li>` 本身不是 group**：目录行的 `<li>` 还套着子 `<ul>`，group 挂在那里时悬停任一后代整段目录行都会亮。四种行都走 `TreeRow`，形状只说一遍。
- **显隐走 `display`，不走透明度**：透明的按钮是一块看不见却能点的死区。键盘那半条用 **`has-focus-visible` 不是 `focus-within`**——鼠标点过按钮后焦点留在它身上，`focus-within` 会让按钮在鼠标移开后仍钉在行上。**触屏常驻显示（`pointer-coarse:flex`）不能漏**：Tailwind v4 把 `group-hover` 包在 `@media (hover: hover)` 里，触屏上它从不成立，触摸焦点也不算 focus-visible——少了它触屏上从来没人见过这两枚按钮。
- **出现时文字真的重新排版**：行按钮里有一个与按钮组等宽的占位，与按钮外壳**共用同一个 `REVEAL` 常量**——各写一份时漂开就是文字被挤开而按钮没出来（或反过来）。占位的枚数由 `TreeRow` 从 `actions` 算出，不另写。不常驻预留（每行永久少一截文字），也不覆盖在文字上（得补一块随选中态变色的遮罩）。
- **按钮外壳的锚点按这一行有没有状态记号二选一**（`TreeRow` 按 `badge` 判）：有记号时锚在状态位左侧，偏移量是行骨架右内边距 + 状态位宽 + 间距之和，改骨架间距或状态位宽度时这道加法要跟着改；**没有记号的行（没改动的文件、目录、提交行）贴行骨架的右内边距，不补空槽**——锚在状态位左侧时按钮右边空着一截，看着像没对齐。两种行里占位的右缘都正好落在外壳右缘（无记号时它是行按钮的最后一个在流项，有记号时其后只剩间距与状态位），文字被截断时正好落在按钮底下。代价是同一列表里有记号与无记号的行，按钮不在同一列。
- **行的悬停底色画在 group div 上，不画在行按钮上**：指针移到按钮上时已离开行按钮，底色挂在那里会在那一刻消失。
- **工作区里已不存在的文件不画 `Open file`**（它唯一能打开的是一条错误）。判据是 `shared/protocol.ts` 的 `isAbsentFromWorktree`：冲突条目只有 `DD` 是文件不在，非冲突看 `unstaged === 'D'` 或 `D.`——**只看 `unstaged === 'D'` 会把 `UD` 误判成不在**。已删除的文件照画 `Copy path`。
- **图标**：`Open file` 是 Lucide `FileInput`（最贴近 codicon `go-to-file`，不用 file tab 那枚种类标识 `FileCode`），`Copy path` 是 Lucide `Copy`。**两枚静止时与状态字母同档淡化，指到哪枚哪枚恢复满色**：淡化画在动作外壳 `ACTION_SHELL` 上按子选择器逐枚生效，`IconButton` 本身不动——「与状态字母同档」是这个槽位的不变量，站在别处的按钮不该淡。同样走 `opacity` 不走 `/75`。
