# difftab

一眼看懂 AI 编码 Agent 改了哪些代码。difftab 在本地浏览器里只读展示仓库，空闲后自动退出。

1. **改动前**按下表读完所有涉及的文档。需求与设计以 `docs/` 为准，需求变更先写文档，再改代码。
2. **交付前**逐行核对文档和注释的 diff，确认规则、命令和链接与实现一致。按 [门禁](docs/gates.md) 验证涉及的行为。

## 改动前必读

| 改动 | 必读 |
|---|---|
| Git 调用、仓库定位与异常状态、diff / 文件 / 树数据、搜索、历史与 refs（`src/server/git/`） | [git](docs/design/git.md) |
| 文件监听、判档、自动刷新与轮询（`src/server/watch/`） | [watch](docs/design/watch.md) |
| CLI、进程生命周期、HTTP/SSE、本地安全（`bin/`、`src/server/{cli,http,shared}/`、`src/server/main.ts`） | [server](docs/design/server.md) |
| 界面文案、页面骨架、前端 SSE 与断线、变更列表、侧栏 tab、Quick Open、全局快捷键、主题控件、页面标题与品牌（`src/web/brand/`、`assets/`、`scripts/logo.mjs`） | [web](docs/design/web.md) |
| 前端文件树、Search、提交历史、分支列表与共用 Quick Pick | [sidebar](docs/design/sidebar.md) |
| 编辑器标签页、SSE 刷新后的标签状态、分屏、标签栏与动作区 | [editors](docs/design/editors.md) |
| 正文外壳、文件与 Markdown、跳行与改动标记、多文件视图、图片视图 | [views](docs/design/views.md) |
| 补丁解析与配对、diff 表格、语法高亮、版式与体积预算（`src/web/diff/`、`DiffView.tsx`、`state/layout.ts`） | [diff-render](docs/design/diff-render.md) |
| 配色、CSS 层叠、主题 token、diff 行底色（`src/web/styles/` 及组件里的样式规则） | [style](docs/design/style.md) |
| 架构与依赖边界、测试、脚本、官网、CI、构建与 pnpm（`test/`、`scripts/`、`site/`、`.github/workflows/`、根目录工具链配置与依赖清单，含 Biome、Vitest、lefthook） | [build](docs/design/build.md) |
| 门禁、fixture、发布产物、真机验收与已知问题 | [gates](docs/gates.md) |
| 新增功能、产品范围、Non-goals、分发 | [spec](docs/spec.md) |
| 重议既有做法、查询实测证据 | [决策索引](docs/decisions/README.md)中对应领域 |
| 编辑 `docs/`、`AGENTS.md` 或 `CLAUDE.md` | [文档归属与写作约定](docs/README.md) |
| 发版与发布故障 | [RELEASING.md](RELEASING.md) |

## 红线

- **只读。** 产品运行时对用户仓库的 git 调用只走只读白名单，由两层验证和 CI 门禁覆盖。开发 difftab 时按正常流程操作本仓库的 git。
- **子进程。** 产品 git 子进程集中在 `src/server/git/`，浏览器启动集中在 `src/server/cli/`。`scripts/` 与 `test/` 可自行起子进程。
- **依赖方向。** `src/web/` 只从 `src/server/shared/` 引入后端协议，`git` / `watch` 保持在 `http` / `cli` 下游。
- **运行时依赖。** 发布包保持零运行时依赖，后端只用 Node 标准库。
- **语言。** 用户可见文案用英文，包括后端 `sendError` 与各 `*Error`。内部文档、代码注释和测试名用中文。默认省略注释，只有容易误改且从代码看不出原因的约束才就地写一句。

## 开发与提交

- 安装、本地启动和开发模式见 [开发环境](CONTRIBUTING.md#setting-up)，日常验证见 [常规检查](CONTRIBUTING.md#gates)，脚本入口见 [package.json](package.json)。
- **用户要求提交时先建分支。** 将本会话自上次提交以来的改动合成一个提交，类型取影响最大的一项（`feat` 优先于 `fix`，再到其余类型），任一项破坏性即加 `!`，正文逐项写改了什么、为什么改。提交与推送按用户要求执行，提交与 PR 标题见 [贡献者约定](CONTRIBUTING.md#commits-and-pull-requests)。

## 对外文档

- 产品边界变更核对两份 README、[贡献者说明](CONTRIBUTING.md#the-read-only-promise-is-not-negotiable)、`.github/` 与官网。
- README 只收产品差异点，两种语言同步。特性、Non-goals、CLI 选项或安全口径变更同步 [官网文案](site/index.html)。
- 更新 Logo 按 [品牌标识](docs/design/web.md#品牌标识) 生成资产。界面明显变样时按同节重拍明暗两张截图。
