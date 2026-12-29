# 架构、只读验证与构建

## 架构总览

[CLI](server.md) 定位仓库并启动 HTTP 服务。浏览器通过 HTTP 读取数据，通过 SSE 收到变更通知。HTTP 层统一校验请求，再调用 [Git](git.md) 和[监听](watch.md)模块。

依赖方向为 `bin → server/cli → server/http → {server/git, server/watch}`，前端只引用 `server/shared` 中的协议。模块归属或依赖方向变化时先更新本节。官网独立构建，见[官网与品牌](site.md)。

### 四条边界不变式

这四条不是风格偏好，每一条都是某道门禁能够成立的前提，违反后**不报错、只是让门禁静默失去覆盖**：

1. **`server/git` 是产品代码中唯一执行 git 子进程的位置。** 只读主门禁「断言 git 子命令只出现在只读白名单」、以及封装层那几个统一注入的参数，都依赖这个单点。其他模块即便只调只读命令也算违规——门禁的低成本可断言性正来自「只有一处」。那个单点里发的是哪些命令、每条为什么必须那么发，见 [`git.md`](git.md)。
2. **拉起浏览器是唯一的非 git 子进程调用**，位于 `server/cli`，即只读门禁已写明需要显式开口子的那一处。产品代码中出现第三处子进程调用，须先改本节。
3. **`server/http` 不直接触碰 git 与文件监听**，只调用 `git` / `watch` 模块导出的函数。这保证三道校验位于唯一入口，不会被某条旁路绕开。
4. **前端不内联任何 git 知识**（状态位含义、空树哈希、路径转义规则、重命名判定），一律由 `shared/` 的协议类型承载。否则 git 那侧的约束会出现第二份实现，而第二份不受只读门禁覆盖。

前三条中 import 方向那半由 `biome.json` 的 `noRestrictedImports` 静态拦截，随 `pnpm lint` 一起跑。**但 lint 只看 import 说明符**，换个拿到 `child_process` 的方式就绕过去了——红线仍是红线。每个受限目录的 patterns 必须**自带全部条目**：Biome 的 overrides 对同一规则是替换而非合并，靠后一条覆盖同一文件时，前一条的 patterns 会整个失效。`scripts/` 与 `test/` 不在管辖范围内——它们本来就要起子进程。

## 只读性的验证方式

「零写操作」是产品核心承诺，需要能自动化证伪，而不是靠人工审查代码。**「前后 `git status` 比对」强度不足**——它发现不了写进 `.git/` 但不改变 status 输出的操作（意外触发 gc、写 index、创建对象）。因此采用两层验证，均纳入 CI 门禁。

### 第一层 · 主门禁（`test/smoke/readonly.test.js`）

测试期间用 git 自带的 **`GIT_TRACE=<绝对路径>`** 记录产品发出的每一次 git 调用（以 trace 保留的参数为准），断言子命令只出现在只读白名单（`status` / `diff` / `rev-parse` / `ls-files` / `check-ignore` / `cat-file` / `log` / `for-each-ref` / `grep` / `version`）。

- trace 也会记录 Git 启动的子进程。Windows 上 PATH 包装器的参数失真与 trace 的记录格式见[实测](../decisions/security.md)。
- 必须断言关键命令实际出现，防止空日志通过。扩展调用路径时同步更新 [runFullFlow](../../test/smoke/helpers.js) 和[白名单断言](../../test/smoke/readonly.test.js)。

### 第二层 · `.git` 没被动过（`test/smoke/readonly-git-dir.test.js`）

由**两半**组成，缺一不可：

- **A · 只读 `.git`**：`chmod -R a-w .git` 后跑完整流程，凡是**会报错**的写尝试当场暴露。Windows 上 `chmod` 挡不住写入（Node 只映射只读属性，对目录无效），改用 `icacls` 的拒绝 ACL，拿不到则**显式跳过并打印原因**，不得静默通过。这一半必须自带一条「锁真的锁上了」的探针断言——root 用户、某些容器挂载下 `chmod` 不生效，那时用例照常变绿却什么都没验证。
- **B · `.git` 逐字节不变**：在**可写**的 `.git` 上前后各拍一次快照（每个文件的 size + mtime + 内容摘要）并比对。**A 单独不成立**：git 把 index 回写当作 best-effort，`.git` 只读时它**静默跳过、exit 0、stderr 全空**——于是漏掉 `GIT_OPTIONAL_LOCKS=0` 时 A 照样全绿，而那恰恰是本层唯一要保护的东西。
  - B 需要一个**会触发 index 回写**的仓库状态（把某个「内容与 index 一致、只是 stat 过期」的文件的 mtime 改旧），并自带一条**正面对照**：同一仓库上直接跑一条不设 `GIT_OPTIONAL_LOCKS=0` 的 `git status`，断言 `.git` 这次确实变了。没有它，「产品没改动 `.git`」会在仓库压根不触发回写时变成一句对谁都成立的空话。
  - `git diff` 的回写另要一个形态：pathspec 里的路径 stat 过期、**内容却与基准相同**（暂存后又把工作区改回 HEAD），相对基准有真改动的路径碰不到它。对照是设着 `GIT_OPTIONAL_LOCKS=0` 的一条默认 `git diff HEAD -- <那个文件>`，断言 `.git` 照样变了。

### 唯一的非 git 子进程豁免

拉起浏览器（`open` / `cmd /c start ""` / `xdg-open`）不经过 git 封装层、`GIT_TRACE` 也记不到，因此需在测试里**单独断言**：产品代码中除 git 封装层外只存在这一处 `child_process` 调用，且被调命令来自这三者的固定映射、参数只有 URL 一项。**该静态断言查的是相等而非「没有多余的」**——只查多出来的一半时，两处调用点双双改名会让白名单静默变成空表。CI 里该调用需可通过 `--no-open` 关闭，避免每次跑测试都弹出浏览器。

## 测试环境

DOM 渲染用例检查高亮标签嵌套、`plaintext` 兜底和词级标记。布局与视觉效果另做[桌面验收](../gates.md#桌面验收)。

- **环境按目录分，不全局开**：`test/unit/web/` 用 happy-dom，`test/unit/server/` 保持 node。给后端用例套一层 DOM 全局，是把「前端拿不到也不该拿到 Node API」那条边界反向捅一刀。
- **落地方式是 Vitest 的 `projects`，不是 `environmentMatchGlobs`**——后者在 Vitest 4 已被移除，**因此 include 是几条具体路径**。放到 `test/unit/` 底下或第三个子目录里的用例**不属于任何 project、压根不会被跑，且套件照常全绿**；它同样不在 `tsconfig.server.json` / `tsconfig.web.json` 任一份的 include 里，`pnpm typecheck` 也看不见它（两份的 `moduleResolution` 与 `lib` 不同，一个文件不能被两边同时收）。`test/unit/server/test-layout.test.ts` 钉着这条：它直接 import `vitest.config.ts` 把 include 编成正则（不抄目录白名单），所以加 project 不必同步任何清单。
- **Vitest 不得低于 5**：Node 25 起全局自带一个 `localStorage` getter，Vitest 4 见全局上已有这个键就不装 happy-dom 的那份，于是 `test/unit/web/` 里碰 `localStorage` 的用例在 Node ≥ 25 上整片 `TypeError`。会响，但只在 ≥ 25 上响。

## 包管理器（pnpm）

- **版本的唯一事实来源是 `package.json` 的 `packageManager` 字段**，不在别处重复写版本号。CI 用 `pnpm/action-setup` 且**不传 `version`**，让它读该字段；**不靠 `corepack enable`**——Corepack 已不再随 Node 25+ 发行版分发，而 CI 矩阵含 Node 26，靠它等于把工具链固定寄托在一个正在消失的东西上。`pnpm/action-setup` **钉 commit SHA、不用浮动的主版本标签**，`ci.yml` 与 `release.yml` 两处同一个值：浮动标签曾落后于支持当前 pnpm 主版本的那一版；两处漂开时 PR 上的 CI 照样全绿，要到 tag 与 Release 都建好后发布那一步才红。
- **`pnpm-workspace.yaml` 是所有 pnpm 设置的唯一位置**，单包仓库同样需要这个文件。pnpm 11 起**不再读 `package.json` 的 `pnpm` 字段**，`.npmrc` **只保留 registry 与鉴权**。**写错位置不报错、无 deprecation 警告，只是设置静默不生效**，因此每一条约束的落地都必须连带确认它写在了正确的文件里。pnpm 12 只补上了一半：`pnpm-workspace.yaml` 里**拼错的键**会让 install 以 `ERR_PNPM_UNRECOGNIZED_WORKSPACE_SETTINGS` 失败（前提是 `packageManager` 钉的版本被正在跑的 pnpm 满足），写到另外两处的照旧静默。
- `pnpm-lock.yaml` 入库，所有非交互安装用 `pnpm install --frozen-lockfile`。
- **严格 node_modules 是资产不是障碍**：禁 `shamefullyHoist` / `nodeLinker: hoisted`。任何被 import 的包必须由我们自己声明：`diff`（词级差异）因此进了 `devDependencies`，钉在与 diff2html 解析到的那份相同的版本上，产物里只有一份——**升级 diff2html 或 `diff` 时用 `pnpm why diff` 核一下仍是一份**，分成两份不报错，只是产物多带一份同名库；diff2html 剩下的传递依赖 `@profoundlogic/hogan` **我们的代码与配置不得直接引用**。
- **依赖的生命周期脚本默认不执行**：需要执行的包必须显式列进 **`allowBuilds`**（已知 `lefthook`——它靠安装后脚本把 git hooks 写进 `.git/hooks`，脚本没跑时 hooks 静默没装、提交前检查全线失效）。漏列时让 install 以非零退出的是 **`strictDepBuilds`**——默认 `true`，仍**显式写进 `pnpm-workspace.yaml`、由 CI 查这一行**：漏列的若不是 lefthook，它是唯一会响的东西，设成 `false` 就退回「安装照常成功、脚本被静默跳过」。判据是两条并列：**安装以 0 退出** + 钩子文件实际存在（不用 `pnpm ignored-builds`，实测见 [`toolchain.md`](../decisions/toolchain.md)）。**只看钩子文件会在 CI 上假红**（lefthook 的 postinstall 检测到 `CI` 就跳过 `lefthook install`），故 CI 的安装步骤必须设 `LEFTHOOK=1`。
- **`test/fixtures/` 的生成脚本与 `scripts/` 下的门禁脚本保持零依赖纯 JS。** 这样 matrix 可直接用 Node 生成测试仓库、检查冷启动。脚本入口见 [`package.json`](../../package.json)，各门禁的运行位置见 [门禁表](../gates.md#按改动选择检查)。

## 产物结构与 TypeScript 配置

```
bin/difftab.js      手写保守语法 JS。不参与 TS 编译、不作为打包入口。
                      只做 process.versions.node 检查 + 动态 import('../dist/server/main.js')
src/server/**.ts  →   tsdown → dist/server/main.js   单文件 ESM，不压缩不混淆
src/web/**.tsx    →   vite   → dist/web/{index.html, app.js, app.css}   固定文件名不加 hash
```

- `@types/node` 锁 `^22`——**不是** latest。用到 Node 24+ 才有的内置 API 时编译期即报错。
- 后端：`target` / `lib` 取 `ES2023`、`module: nodenext`；前端单独一份：`lib: ["ES2022","DOM"]`、`jsx: "react-jsx"`、`jsxImportSource: "preact"`。
- 两份均开 `verbatimModuleSyntax` + `erasableSyntaxOnly`（禁掉 enum 与参数属性，保持语法可擦除）。
- JSX 转换走 **Vite 的 Oxc 选项 + alias**，不引 `@preact/preset-vite`（它会拖入 `@babel/core`）。代价是失去 prefresh 的组件状态保留 HMR，整页刷新对本项目够用。

## Dev server 与安全校验的交互

按[开发环境](../../CONTRIBUTING.md#setting-up)依次启动后端与 Vite。[开发代理](../../vite.config.ts) 在启动时按工作目录读取注册表。`/api` 请求用 `changeOrigin` 改写 Host，并在 `proxyReq` 中改写 Origin、注入对应端口的 Cookie。后端始终执行同一套校验。

## CI 分层

构建工具对 Node 的要求高于产品运行下限。[CI](../../.github/workflows/ci.yml) 在一个环境构建，同一份产物跨平台验证。[门禁表](../gates.md#按改动选择检查)列出具体检查。

- **调度**：PR 更新取消同一 PR 的旧检查。main 由 [Release](../../.github/workflows/release.yml) 串行运行 release-please，再调用 CI。普通推送只保留最新检查，即使 release-please 失败也检查推送的 SHA。发布门禁核对检出的 SHA。发布 SHA 与推送 SHA 相同时共用一套完整门禁，不同时另跑推送检查，两次调用隔离并发组和构建产物。发布门禁和 npm 发布各自串行排队。手动检查独立运行完整门禁。
- **范围**：build 按[门禁表](../gates.md#按改动选择检查)选择步骤。PR 比较基线与合并结果，普通推送比较推送前后，重命名同时看新旧路径。基线不可用或没有差异时按产品改动处理。普通推送通过只读 Actions API 确认前一 SHA 的 Release 工作流已成功才裁剪检查，避免连续推送取消尚未完成的产品验证。查询失败也跑全套。发布与手动检查不按路径裁剪。
- **build** 使用 Active LTS。先安装 pnpm，再让 `setup-node` 缓存依赖。`check:bin` 构建后上传 `dist/`。体积只测一次，避免不同 Node 内置 zlib 带来 gzip 偏差。
- **LTS 升级**同时更新 build、inotify-quota 和 [publish](../../.github/workflows/release.yml) 的 Node 版本。发布时会重新构建，Linux 配额测试必须能进入 [A 档](watch.md#三档)，否则 SKIP 也可能通过。[版本测试](../../test/unit/server/ci-node-version.test.ts)核对三处字面量和判档。
- **matrix** 下载产物。PR 跑 Linux 双版本和 Windows 22.0.x，main、发布和手动检查跑 Linux、macOS 和 Windows 三平台双版本（22.0.x 和 26）。macOS 在同一台机器依次切换版本。各平台执行 `node --test`，无需安装开发依赖。各平台在 Node 22.0.x 上复用同一份产物验证全局安装。[冒烟脚本](../../scripts/ci-smoke.sh) 固定 LF 行尾以兼容 Windows Bash，展开冒烟文件后点名检查两份只读测试，再传同一数组运行。空匹配可能以 0 退出，用例总数无法证明两份测试都在，下限版 JUnit 也没有文件属性。
- **CI Passed** 用 Node.js 核对 build 成功且 matrix 与 inotify-quota 均符合计划。构建失败不启动下游测试，矩阵内各作业独立完成。缺失计划、意外跳过、取消或失败均不能通过汇总。
- **旧版 Node 提示**在 Linux 和 Windows 的 Node 22.0.x 作业中验证。下载产物前先用 Node 20 直接运行入口，再切回矩阵版本。用管道收 stderr，文件重定向在 Windows 上同步写入，会掩盖提示丢失。
- **冒烟初始化**由每个用例等待同一份记忆化 Promise。下限版 Node 不等待顶层异步 `before()`，`after()` 也可能提前清理，见[运行时实测](../decisions/runtime.md)。
