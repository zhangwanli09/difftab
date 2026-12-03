# difftab

一眼看懂 AI 编码 Agent 改了哪些代码。CLI 启动本地网页，只读展示工作区 diff 与分支状态，关掉标签页后进程自动退出。

**需求与设计以 `docs/` 为准。需求变更先写文档，再改代码。**

## 1. git 作用域

- **产品运行时**对用户仓库的 git 调用只走只读白名单，由两层验证和 CI 门禁覆盖。改调用前读 [git 设计](docs/design/git.md)。
- **开发 difftab** 时按正常流程操作本仓库的 git，包括建分支与开 PR。提交与推送按用户要求执行，提交步骤见第 2 节。

## 2. 提交约定

- **用户要求提交时先建分支**。将本会话自上次提交以来的改动合成一个提交，类型取影响最大的一项（`feat` 优先于 `fix`，再到其余类型），任一项破坏性即加 `!`，正文逐项写改了什么、为什么改。
- 提交与 PR 标题用英文 Conventional Commits，措辞和格式见 [贡献者约定](CONTRIBUTING.md#commits-and-pull-requests)。
- main 只收 squash 合并。PR 标题会成为主线提交标题并进入发布日志，类型决定版本增量。版本号和 `CHANGELOG.md` 由 [release-please](RELEASING.md#how-a-release-happens) 管理。

## 3. 常用命令

首次安装用 `pnpm install --frozen-lockfile`。pnpm 版本由 [package.json](package.json) 的 `packageManager` 固定。

| 用途 | 命令 |
|---|---|
| 本地启动（构建产物） | 从目标仓库目录运行 `node /path/to/difftab/bin/difftab.js`，`--no-open` 只打印 URL |
| 开发模式 | 构建后在 difftab 仓库根分别运行 `node bin/difftab.js --no-open` 与 `pnpm dev`，先起后端。后端重启后也重启 Vite，可用 `DIFFTAB_IDLE_MS` 延长空闲退出时间 |
| 完整构建 | `pnpm build`，子项为 `pnpm build:web` / `pnpm build:server` |
| 静态检查 | `pnpm lint` / `pnpm typecheck` |
| 源码测试 | `pnpm test` |
| 产物冒烟 | `pnpm build` 后跑 `pnpm test:smoke` |
| 测试仓库 | `pnpm fixtures` 默认写 `test/fixtures/repos/`，测试按需调用 `makeFixtures()` 写临时目录 |
| 产物与冷启动门禁 | `pnpm check:bin` 自带构建。`pnpm build` 后可跑 `pnpm size`、`pnpm bench:startup`、`pnpm check:css`、`pnpm check:pack` |
| 全局安装验收 | `pnpm build` 后跑 `pnpm check:global`，要求全局尚未安装 difftab |
| inotify 降级验收 | Linux + 免密 sudo，`pnpm build` 后跑 `pnpm check:inotify` |
| 官网 | `pnpm site:dev` / `pnpm site:build`，产物用 `pnpm exec vite preview --config site/vite.config.ts` 检查 |
| 品牌资产 | `node scripts/logo.mjs`，PNG 生成需要 Chrome |
| 发布构建 | `prepublishOnly` 由发布流程调用，执行完整构建 |

新增 [package.json](package.json) script 时补这张表，并核对 [CONTRIBUTING.md 的 Gates 表](CONTRIBUTING.md#gates)。新增或改动门禁时在 [docs/gates.md](docs/gates.md) 写明挡什么、在哪跑。

## 4. 改动前必读

**按改动涉及的路径或行为读完对应文档，再动手。** 每份设计含该范围的红线，跨多个范围时逐项匹配。

| 改这块 | 必读 |
|---|---|
| Git 调用、仓库异常状态、diff / 文件读取、目录树数据、搜索、历史与 refs · `src/server/git/` | [git](docs/design/git.md) |
| 文件监听、判档、自动刷新与轮询 · `src/server/watch/` | [watch](docs/design/watch.md) |
| CLI、进程生命周期、HTTP/SSE 协议与本地安全 · `bin/`、`src/server/{cli,http,shared}/`、`src/server/main.ts` | [server](docs/design/server.md) |
| 界面文案、页面骨架、前端 SSE 连接与断线状态、变更列表、侧栏 tab、Quick Open、全局快捷键、主题控件、页面标题与品牌（含 `assets/`、`scripts/logo.mjs`） | [web](docs/design/web.md) |
| 前端文件树、Search、提交历史、分支列表与共用 Quick Pick | [sidebar](docs/design/sidebar.md) |
| 编辑器标签页、SSE 刷新后的标签状态、分屏、标签栏与动作区 | [editors](docs/design/editors.md) |
| 正文外壳、文件与 Markdown、跳行与改动标记、多文件视图、图片视图 | [views](docs/design/views.md) |
| 补丁解析与配对、diff 表格、语法高亮、版式与体积预算 · `src/web/diff/`、`DiffView.tsx`、`state/layout.ts` | [diff-render](docs/design/diff-render.md) |
| 配色与 CSS 层叠、主题 token、diff 行底色 · `src/web/styles/` 及组件里的颜色与层叠规则 | [style](docs/design/style.md) |
| 架构与依赖边界、测试、脚本、官网、CI、构建与包管理 · `test/`、`scripts/`、`site/`、`*.config.ts`、`tsconfig.*.json`、`.github/workflows/`、`biome.json`、`vercel.json`、`package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`、`lefthook.yml` | [build](docs/design/build.md) |
| 门禁、fixture、发布产物、真机验收 | [gates](docs/gates.md) |
| 产品范围、Non-goals、分发 | [spec](docs/spec.md) |
| 决策理由、实测证据、被排除的做法 | [决策索引](docs/decisions/README.md)里对应域的文件 |
| 编辑 `docs/` 或本文件 | [文档归属与写作约定](docs/README.md) |

## 5. 红线

横切规则留在这里，目录规则见第 4 节。

- **子进程边界**。产品 git 子进程集中在 `server/git`，浏览器启动集中在 `server/cli`。只读门禁依赖这两个调用点，`scripts/` 与 `test/` 可自行起子进程。
- **依赖方向**。`src/web` 只从 `src/server/shared/` 引入后端协议，`server/git` 与 `server/watch` 保持在 `http` / `cli` 下游。
- **Biome 覆盖项**。每个受限目录的 `patterns` 都写全，overrides 按替换处理。静态检查只覆盖 import 说明符。
- **界面文案**。用户可见文案用英文，包括冒烟 CJK 检查覆盖不到的后端 `sendError` 与各 `*Error`。文档、代码注释和测试名用中文。
- **pnpm 配置**。设置写进 `pnpm-workspace.yaml`，`.npmrc` 只放 registry 和鉴权。写进 `package.json` 的 `pnpm` 字段会静默失效。
- **依赖归属**。保留 pnpm 严格布局，直接 import 的包由项目直接声明。
- **依赖脚本**。按包用 `allowBuilds` 放行，显式设 `strictDepBuilds: true`，使漏列的脚本触发安装失败。
- **钩子安装**。CI 安装时设 `LEFTHOOK=1`，同时检查安装成功与钩子文件存在。
- **CI 安装**。用 `pnpm/action-setup` 读取 `packageManager`。
- **CI 冒烟**。matrix 用 `node --test` 直接测下载的产物，保持零依赖安装。
- **运行时依赖**。发布包保持零运行时依赖，后端只用 Node 标准库。manifest 与产物 import 各有门禁。
- **CLI 入口**。`bin/difftab.js` 保持手写 JS，先做版本守卫，再加载编译后的后端产物。
- **可执行位**。`bin/difftab.js` 以 `100755` 入库，`check:bin` 同时验证 HEAD 与 index。
- **测试布局**。单测按 `vitest.config.ts` 的项目放入 `test/unit/server/`（Node）或 `test/unit/web/`（happy-dom），放错目录可能静默漏跑。
- **注释**。就地写理由与机制，文档入口由第 4 节集中维护。
- **文档与注释验收**。逐行审阅 diff，核对改动所述的规则、命令和链接。

## 6. 产品边界

产品只读查看仓库。完整的 Non-goals 与理由见 [产品边界](docs/spec.md#明确不做non-goals)。产品边界变更一并核对两份 README、[贡献者说明](CONTRIBUTING.md#the-read-only-promise-is-not-negotiable)、`.github/` 与官网文案。

## 7. 发布与维护约定

- **发版与故障处理**见 [RELEASING.md](RELEASING.md)。验收进度与已知问题记在 [docs/gates.md](docs/gates.md#真机验收与未完事项)。
- **README 文案**只收产品差异点，与中文版本同步。特性、Non-goals、CLI 选项或安全口径改动时，同步 [官网文案](site/index.html)。
- **Logo 与截图**按 [品牌标识](docs/design/web.md#品牌标识) 更新。界面明显变样时重拍明暗两张 README 截图。
