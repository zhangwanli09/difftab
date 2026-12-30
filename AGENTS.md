# difftab

一眼看懂 AI 编码 Agent 改了哪些代码。difftab 在本地浏览器里只读展示仓库，空闲后自动退出。

1. **改动前**按下表读完所有涉及的文档。需求与设计以 `docs/` 为准，需求变更先写文档，再改代码。
2. **交付前**逐行核对文档和注释的 diff，确认规则、命令和链接与实现一致。按 [门禁](docs/gates.md) 验证涉及的行为。

## 改动前必读

| 改动 | 必读 |
|---|---|
| `src/server/git/` 任意改动、仓库定位、状态、历史、refs、搜索 | [Git 只读调用](docs/design/git.md) |
| 后端工作区与提交补丁、图片读取、空白与上下文 | [补丁与图片](docs/design/diff.md) |
| 后端目录树、Quick Open 文件清单、读文件、路径边界 | [工作区读取](docs/design/files.md) |
| `src/server/watch/`、监听判档、自动刷新与轮询 | [监听](docs/design/watch.md) |
| `bin/`、`src/server/{cli,http,shared}/`、`src/server/main.ts`、进程、HTTP/SSE、安全 | [服务端](docs/design/server.md) |
| 界面文案、布局、侧栏 tab、前端 SSE 与断线、Quick Open、快捷键、主题控件、标题 | [页面](docs/design/web.md) |
| 变更列表、共享树行、行内动作 | [变更列表](docs/design/changes.md) |
| Files、Search、History、分支列表、共用 Quick Pick | [侧栏](docs/design/sidebar.md) |
| 标签页及刷新、分屏、标签栏与动作区 | [编辑器](docs/design/editors.md) |
| 正文外壳、全文、Markdown、跳行、改动标记、多文件与图片视图 | [正文](docs/design/views.md) |
| `src/web/diff/`、`DiffView.tsx`、补丁解析、配对、高亮、diff 表格、版式、体积 | [diff 渲染](docs/design/diff-render.md) |
| 配色、层叠、主题 token、组件样式、diff 行底色 | [样式](docs/design/style.md) |
| 架构、依赖、测试、脚本、CI、构建及根目录工具链配置 | [构建](docs/design/build.md) |
| 官网、品牌、`assets/`、`scripts/logo.mjs`、截图 | [官网与品牌](docs/design/site.md) |
| 门禁、fixture、发布产物、真机验收、已知问题 | [门禁](docs/gates.md) |
| fixture、测试仓库生成 | [测试数据](docs/fixtures.md) |
| 多工作区、实例复用、活动工作区 | [多工作区审阅](docs/design/workspaces.md) |
| 新增功能、产品范围、Non-goals、分发 | [spec](docs/spec.md) |
| 重议既有做法、查询实测证据 | [决策索引](docs/decisions/README.md)中对应领域 |
| 编辑 `docs/`、`AGENTS.md` 或 `CLAUDE.md` | [维护指南](docs/README.md) |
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
- **PR 合并后**，工作区干净时自动切回 `main`，快进同步远端，清理失效的远端跟踪引用，仅删除确认已合入 `main` 的本地开发分支（含 Squash）。

## 对外文档

- 产品边界变更核对两份 README、[贡献者说明](CONTRIBUTING.md#the-read-only-promise-is-not-negotiable)、`.github/` 与官网。
- README 只收产品差异点，两种语言同步。特性、Non-goals、CLI 选项或安全口径变更同步 [官网文案](site/index.html)。
- 更新 Logo 按 [品牌标识](docs/design/site.md#品牌标识) 生成资产。界面明显变样时按[截图流程](docs/design/site.md#更新截图)重拍明暗两张截图。
