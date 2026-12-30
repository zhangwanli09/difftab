# 维护与发布门禁

先跑[常规检查](../CONTRIBUTING.md#gates)，再按改动补查下表。以 [CI](../.github/workflows/ci.yml) 结果为准。新增门禁与受保护的代码一起交付，先让断言按预期失败一次，再验证修复。复现仓库状态见[测试数据](fixtures.md)。

## 按改动选择检查

PR 和普通 main 推送按[路径规则](../scripts/ci-plan.mjs)取检查并集。main 上一提交的发布工作流没有成功记录时，执行完整检查。

- 维护文档（`docs/**/*.md` 和列明的根目录及 PR 说明）只判定范围并汇总。
- 根目录两份 README 和 LICENSE 运行构建与打包检查。
- `site/`、`assets/` 和 `vercel.json` 运行 Biome、类型检查、Logo 和截图单测。官网部署由 Vercel 独立验证。
- 其他路径执行下表的产品检查。PR 的冒烟矩阵为 Linux 双版本和 Windows 22.0.x，main、发布和手动检查覆盖三平台双版本。发布和手动检查始终跑全套。

`pnpm check:bin` 自带构建。其余读取 `dist/` 的检查先跑 `pnpm build`，尤其是 `pnpm test:smoke`。

前端体积上限见 [size.mjs](../scripts/size.mjs)。调整 CSS 预算时，先对照构建产物排除重复样式，再按明文实测值预留增长空间。

| 改动 | 本地检查与通过条件 | CI 位置 |
|---|---|---|
| 架构、类型 | `pnpm lint` 检查导入方向，`pnpm typecheck` 检查前后端类型及运行时 API | build 用 `pnpm exec biome ci` 和类型检查 |
| 解析、HTTP、DOM、测试目录、截图、CI Node 版本 | `pnpm test`。新用例须匹配 [Vitest 项目](../vitest.config.ts) | build |
| 安装和钩子 | `pnpm install --frozen-lockfile` 成功，pre-commit 和 pre-push 实际写入。核对 [pnpm 配置](design/build.md#包管理器pnpm)和 `strictDepBuilds` | build 设 `LEFTHOOK=1` |
| 运行时、协议、用户文案 | `pnpm test:smoke` 验证产物、后端只导入标准库、前端无 CJK。后端可见文案由单测检查 | matrix |
| Git 命令、端点、子进程 | 冒烟覆盖[两层只读验证](design/build.md#只读性的验证方式)和子进程调用点。新增路径接入 [runFullFlow](../test/smoke/helpers.js)，核对 trace 非空及 `.git` 快照 | matrix 点名两份只读测试并运行同一批文件 |
| 前端、语言包、样式 | `pnpm size` 检查 JS 明文、JS gzip 和 CSS 明文总量。CSS gzip 仅输出统计，不影响退出码。`pnpm check:css` 检查层叠、变量、主题切换、hljs 配色引用、行号与 diff 规则 | build |
| 多工作区 | `pnpm test` 验证编辑器与局部刷新，`pnpm test:smoke` 验证集合复用、跨根边界、监听降级、搜索预算与两层只读检查。交互与性能见[验收场景](design/workspaces.md#验收场景) | build、matrix |
| CLI 入口 | `pnpm check:bin` 核对 HEAD 和 index 可执行位，构建前后入口不变 | build |
| 旧 Node 提示 | 低于下限时退出码 1，stdout 为空，stderr 经管道收到提示且无语法错误 | matrix，Linux 和 Windows 的 Node 22.0.x 作业先运行 Node 20 |
| 启动性能 | `pnpm bench:startup` 从启动到监听并打印 URL，预算 300ms，首次 HTTP 请求才取状态 | matrix |
| 包内容与依赖 | `pnpm check:pack` 核对[发布产物](#发布产物约定) | build |
| 全局安装 | `pnpm check:global` 验证 PATH 上的命令与零传递依赖。已全局安装 difftab 时脚本拒跑 | matrix，本轮矩阵各平台 Node 22.0.x |
| Linux 配额 | `pnpm check:inotify` 压低系统 inotify 配额后验证降级。使用可免密 sudo 的隔离 Linux 环境，核对确实运行而非 SKIP | inotify-quota |
| 官网与资产 | `pnpm site:build` 后[预览构建产物](design/site.md)。命中部署路径的 PR 要看到预览检查，fork 需维护者授权 | Vercel，独立于发布 |
| 发布提交 | [发布流程](../RELEASING.md)在发布 SHA 上运行整份 CI，通过后再发布。若推送 SHA 不同，另按推送范围检查 | release.yml 的 gates |

## 发布产物约定

- [清单](../package.json)指定 npm 官方 registry，`prepublishOnly` 重新构建。前端依赖随构建打包，后端只用 Node 标准库。
- [check-pack](../scripts/check-pack.mjs)读取实际打包清单，只允许 `bin/`、`dist/`、README 及译文、LICENSE 和 `package.json`。两份 README 和 LICENSE 必须逐个存在。根目录 README 可能被自动收录，不能只检查 `files`。`assets/` 供文档和官网使用。
- `dependencies`、`optionalDependencies`、`peerDependencies` 均为空或省略。

## 桌面验收

自动化覆盖平台命令和参数。真实桌面验证默认浏览器能打开、改动能展示并自动刷新、关闭后空闲退出。分别用全局安装、npx 和本地构建测试。**1.0.0 要求三平台验收和全部门禁通过。**

| 状态 | 记录与下一步 |
|---|---|
| macOS、Windows 已验 | 2026-08-22 三种安装方式均通过。Windows 同时覆盖 npm 生成的命令入口 |
| Linux 桌面待验 | 阻塞 1.0.0，日常发版可继续。验证 `xdg-open` 真正打开浏览器，实测[命令行 token 可见时长](design/server.md#本地安全)。无桌面时脚本过早退出，会低估时长 |
| npm 暗色截图待验 | 发布后在 npmjs.com 切暗色。若相对 `srcset` 也能改写，同步调整两份 README 和[截图说明](design/site.md#更新截图) |
| 已知限制 | [主题、布局尺寸、自动换行与隐藏空白差异](design/web.md#主题开关)只保证同一实例刷新后保留 |

## 人工性能检查

- 首屏渲染 ≤ 1s。浏览器已运行，排除首次 npx 下载与解包。见[首屏实测](decisions/toolchain.md)。
- 空闲时原生监听 CPU 接近零，轮询低于 1%。保持 SSE 连接采样 30s，见[监听实测](decisions/watch.md)。
- 配色、截断、实际滚动和刷新延迟在浏览器里核对。可重复断言的行为放进 CI。
