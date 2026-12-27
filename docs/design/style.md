# 样式与主题

从 [app.css](../../src/web/styles/app.css) 追踪样式来源。Tailwind v4 提供 preflight 和工具类。普通声明中，无层规则优先于有层规则，因此 [hljs 主题](../../src/web/styles/hljs-theme.css)与 [color-scheme](../../src/web/styles/vscode-theme.css) 保持无层。配色参考 VS Code Light 2026 和 Dark 2026，取值依据见[实测](../decisions/style.md)。

## 明暗切换

[主题控件](web.md#主题开关)只改根元素的 `data-theme`。缺省时 `color-scheme: light dark` 跟随系统，显式 `light` 或 `dark` 时原生控件和页面一起切换。

- 每个双色 token 写一条 `light-dark(浅, 深)`。手动主题可能与系统相反，避免 `dark:` 和自写深色媒体查询。
- Lightning CSS 可能将双色值转换为一对变量。透明度修饰符会把它们放入 `color-mix()`，整条声明失效。需要淡化时用 `opacity`。
- `@theme` 会裁掉没有引用的变量。`pnpm build` 后运行 `pnpm check:css` 和 `pnpm size`，再核对两种主题的实际配色。自动检查能发现未定义的引用，无法判断色值是否正确。

## Markdown 预览

[Markdown 预览](views.md#预览与清洗)用 `@tailwindcss/typography` 处理基础排版。只给预览容器加工具类，保留内容的 HTML 清洗规则。字号、行高和内容间距采用 `prose-sm` 紧凑排版。预览按面板宽度排版，配色跟随编辑器主题。长代码和宽表格在各自区域内横向滚动。

代码块里的 `code` 继承 `pre` 的字号，避免两层相对字号叠加，把 12px 的代码再次缩小到约 10px。

表头和数据单元格按各自的 `align` 属性左对齐、居中或右对齐，未指定时沿用 Typography 默认值。

`img` 和外层的 `picture` 都按行内元素排版，去掉默认的上下外边距，让 README 的图标与标题文字同行居中，徽章也能并排显示。

## 语法高亮

- 保留上游选择器次序，色值统一引用 `--hljs-*`。不同语义各用独立 token，即使目前同色也保留，以免某一档改色时相互影响。
- `.hljs` 只设前景色，背景色会遮住 diff 增删行。全文容器用 `bg-editor-background`，独立的语法选择器无需容器类。

## diff 行的底色：两个变量、两个工具类

**`DiffView` 在横滚模式的 `<tr>` 或换行模式的行容器 `<div>` 上标 `data-line`（同一行左右两侧可能不同），`app.css` 把它翻成两个变量，再由两个 `@utility` 读**：`--diff-tint` 是行底色，`--diff-edge` 是行号槽右边那条线；缺省即上下文行（没有 tint、线用 `--color-panel-border`）。删除行取 `--color-diff-removed-*`，插入行取 `--color-diff-inserted-*`，hunk 头取 `--color-side-bar-background`，并排的空位取 `--color-diff-diagonal-fill`。

- **翻译规则是 `@layer components` 里的普通规则，不是组件里的 arbitrary-property 类**：行的种类只有 `data-line` 一份来源；普通规则也不靠 Tailwind 扫字面量，一定进产物。比工具类低一层，组件上真要压一条颜色照样压得过。

- **`diff-gutter`（行号槽）底色是 `--color-editor-background`，tint 作为两层 `background-image` 叠在上面**。**叠两层是照旧的观感**：diff2html 的行号格是半透明 tint、`absolute` 压在同样带 tint 的正文格上，比整行深一档。
- **`diff-code`（正文格）只叠一层 tint**。两处读同一个变量，同一行的颜色只写一次。
- **行号槽只画右边线**：左边线会与侧栏的 `border-r` 同色贴在一起叠成 2px，同一条分隔线上粗下细（实测见 [`../decisions/style.md`](../decisions/style.md)）。并排两栏之间那条由右半栏自己的 `border-l` 画。
- **为什么经变量而不是各挂一个 `bg-*`**：同一个颜色两种用法（实心叠加 / 半透明），各挂各的就得每种行写两遍颜色，改一处漏一处。
- **配上对的一删一增与纯增删同色**：只有词级标记多一档，整行不另起一种「改动行」底色（diff2html 有一档琥珀，我们从来没用过）——VS Code 的 diff 编辑器没有这一档区分。**这是取舍不是遗漏**。
- **词级标记**是 `<del>` / `<ins>`，UA 样式是删除线与下划线，preflight 不撤它们；换成圆角底色（`--color-diff-*-text-background`）。
- **词级标记的样式挂在补丁的外层容器上**（`[&_del]` / `[&_ins]` 是后代选择器），两种版式和换行开关共用。
- `check:css` 查 `.diff-gutter`、`.diff-code` 与文件视图行号槽要的 `.sticky` 三条规则在产物里（类名改成拼出来的，Tailwind 扫不到字面量，规则就静默消失）；真布局归人工。

## 全局控件

- `@layer base` 统一设置可用按钮的 `cursor: pointer` 和所有元素的 `scrollbar-width: thin`。滚动条宽度不继承，无层声明又会覆盖标签栏的 `scrollbar-none`，导致栏高错位。
- 滚动条颜色跟随 `color-scheme`。避免全局 `::-webkit-scrollbar` 让 macOS 覆盖式滚动条占用布局空间。旧浏览器保留默认宽度。
