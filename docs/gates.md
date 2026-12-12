# 门禁、测试数据与发布产物

> 约束见 [设计文档](design/) 与 [跨模块红线](../AGENTS.md#红线)。这里记录门禁覆盖范围、本地运行前提和真机验收状态。

## 两条口径

- **以 CI 绿为准，不以本机为准。** 本机绿而 CI 红是常态（实测：lefthook 的 postinstall 在 `CI` 置位时跳过写钩子，本机永远看不到这个）。
- **CI 的 `windows-latest` / `ubuntu-latest` runner 本身就是真机，断言得了的一律交给它们。** 凡能写成断言的（三档的监听与过滤行为、inotify 用量、压低配额后的降级、全局安装、版本守卫、`--git-dir` 在各平台回来的分隔符形态）一律进 matrix 或专用作业。**留在 CI 之外的只有两类**：(a) **浏览器真的弹出来**——runner 没有桌面会话，`open` / `start` / `xdg-open` 的**选择与 argv** 由 `browser.test.ts` 与只读单点断言覆盖，弹窗与否只能靠真机桌面；(b) 肉眼观感类（渲染、配色、截断行为、「延迟感知不明显」）。**这不是把标准放宽**：一条每次推送都重跑的断言强于一次人工确认，而这两类恰恰是断言写不出来的部分。

## 真机验收与未完事项

上一节留在 CI 之外的那两类只能靠真机桌面补最后一跳，三端真机验过**是发 1.0.0 的前提**（见下方「发布产物约定」的 semver）。真机验收不留回归，这是它的性质决定的——弹窗与否 runner 断言不了。

- **macOS 与 Windows：2026-08-22 同一轮已验。** macOS 的 `open` 与 Windows 的 `cmd /c start ""` 都确实拉起了默认浏览器，变更展示、改文件后的自动刷新、关掉标签页后按空闲自动退出均正常。**两端都把全局安装 / `npx` / 本地构建产物三种形态各跑一遍**：拉起浏览器是同一段代码，但装法不同，且 Windows 上 bin 靠的是 npm 生成的 `.cmd` / `.ps1` shim 而非可执行位。
- **Linux 桌面：待验两件**，不阻塞日常发版、但阻塞 1.0.0，等首个真实 Linux 桌面：
  1. **浏览器真的弹出来。** `xdg-open` 的选择与 argv 已由单测与只读单点断言每次推送重跑，缺的是「argv 对了之后系统真的响应」这最后一跳。
  2. **token 经命令行的窗口在 `xdg-open` 下有多宽**（机制见 `design/server.md`「本地安全」一节末尾那条「已知边界」）。`xdg-open` 是脚本、`/proc/<pid>/cmdline` 默认全局可读，预计比 macOS 大。**刻意不进 CI**——headless 上 `xdg-open` 立刻失败退出，量出来的窗口比真实桌面上短得多，**是个会让人放心的假数**。
- **README 暗色截图在 npm 页面上显示与否没验过**：`srcset` 因此写了 GitHub raw 绝对地址（机制在 `design/web.md`「品牌标识」）。下次发版后在 npmjs.com 切暗色看一眼：npm 连 `srcset` 的相对路径也改写的话，改回相对路径、删掉那条说明。
- **与平台无关的已知缺陷：主题偏好跨不了实例**，先记着不动。机制与「没有门禁看得见」的原因在 `design/web.md` 的「主题开关」，被排除的修法在 `decisions/web.md`。

## 两条没有门禁的性能预算

两条都**没有断言**，归上面第二条口径里的肉眼 / 人工项。写在这里是为了让 `decisions/` 里那两处实测有个可指的结论，**不是重开一份逐条勾选的验收清单**。

- **首屏渲染 ≤ 1s。** 前提是浏览器进程已在运行；冷启动浏览器本身的 2–5s 与 `npx` 首次下载解包都不计入（后者在 README 里说明）。实测 `/api/state` 47ms、`first-contentful-paint` 56–72ms，见 `decisions/toolchain.md`。
- **空闲资源：原生监听档接近零，降级轮询档 CPU < 1%。** 30s 采样实测 C 档 0.27%、A 档 0.03%、B 档 0.00%，RSS 三档均约 60 MB（Node 基线），见 `decisions/watch.md`。这条同时是 `design/watch.md` 把安全轮询周期取 30s 而不是 1.5s 的约束来源。

冷启动 ≤ 300ms 与产物体积**不在这一节**——那两条各有门禁，见下表与 `design/diff-render.md` 的体积表。

## 门禁 → 它挡住哪条静默故障

本地先看 [常规检查](../CONTRIBUTING.md#gates)。`size`、`bench:startup`、`check:css`、`check:pack`、`check:global` 和 `check:inotify` 都以已有构建产物为前提，先执行 `pnpm build`。执行 `pnpm check:bin` 时，脚本会自己构建。

| 门禁 | 挡住什么 | 在哪跑 |
|---|---|---|
| Biome（本地 `pnpm lint`，CI `pnpm exec biome ci`） | 架构边界的 import 方向反了（`src/web` 反向 import `src/server`、`git`/`watch` 反向 import `http`/`cli`）——**只看 import 说明符，换个拿到 `child_process` 的方式就绕过去了** | build |
| `pnpm typecheck` | 用到 Node 24+ 才有的内置 API 或超出 ES2023 的语法，而下限档要到 CI 跑完才发现 | build |
| `pnpm test`（Vitest） | 解析器、三道校验、DOM 渲染路径的常规回归。`test-layout.test.ts` 另外钉住「用例目录放错就静默不跑」；`screenshots.test.ts` 钉住「重拍 README 截图后忘了压缩，README 与官网照常显示、只是每个访客多下几百 KB」；`ci-node-version.test.ts` 钉住「LTS 交替时只换了 build 作业的 Node，publish 在另一档上重新构建、inotify-quota 判到 C 档后 SKIP 变绿」 | build |
| `pnpm test:smoke`（`node --test`，跑 `dist/`） | 产物层面的行为回归。**先 `pnpm build`**——它跑 `dist/`，产物比源码旧一轮时红的样子像「三道校验全坏了」 | matrix（三平台 × Node 22.0.x/24/26） |
| 只读**主门禁**（`readonly.test.js`） | 产品发出了白名单外的 git 子命令。**自带一条「确实记到了东西」的正面断言**——否则白名单会对着空数组通过。**白名单只看子命令，看不见参数**，所以另有按参数钉的断言：`diff` 不带 `--no-index` / `--ext-diff` / `--output` 且紧跟着 `--no-ext-diff --no-textconv`，取补丁那几条恰好一个 `--unified=` 且值只能是 `3` / `50000`、带 `--inter-hunk-context=0`、`-w` 只以它自己出现（`runFullFlow` 对工作区 diff 与提交 diff 都要带上 `ignoreWhitespace=1` 与 `fullContext=1` 各取一次，否则这几条对着没出现过的形态通过），`cat-file` 之后只能是 `blob` / `-s`，`log`（列表、单条、incoming 三种形态）与 `for-each-ref` 的 argv 逐段等于字面量，`grep` 除 `-i` / `-w` 两个可选位与 `-e` 后那个值外逐段等于字面量（每条为什么见 `design/git.md`）。**覆盖面等于 `runFullFlow` 打过的端点**：新增一个端点却不把它加进那条流程，门禁不会红，只是那条路上的 git 调用一次都没被看过 | matrix |
| 只读**第二层**（`readonly-git-dir.test.js`） | `.git` 被写了。A 半锁死 `.git` 抓会报错的写，B 半逐字节比对抓**不报错**的那种（漏设 `GIT_OPTIONAL_LOCKS=0`、`diff` 漏带 `diff.autoRefreshIndex=false` 都只有 B 半看得见）。两半各自带正面探针 | matrix |
| 子进程单点断言 | git 子进程跑出了 `server/git`、或拉起浏览器跑出了 `server/cli`。**查的是相等而非「没有多余的」**——只查多出来的一半时，两处调用点双双改名会让白名单静默变成空表 | matrix |
| `pnpm size` | 产物体积超预算（JS 与 CSS 各卡明文 + gzip 两道；卡的是总量，单次增量只在吃光余量时才响）。**不进 matrix**：同一份 `dist/` 再跑 9 遍不增加覆盖，反而因各 Node 自带 zlib 不同而引入方差 | build |
| `pnpm bench:startup` | 冷启动超 300ms。口径是「监听成功并打印 URL」，首次 `git status` 交由第一个 HTTP 请求惰性执行、不计入——否则指标会随被测仓库规模漂移 | matrix |
| `pnpm check:css` | CSS 层叠与主题的静默失效：hljs 主题进了 `@layer`、产物里有无定义的 `var()`、文件视图行号槽的 `sticky` 与 diff 的 `diff-gutter` / `diff-code` 规则没被生成（类名改成拼出来的，行号跟着正文滚走或增删行没了底色）、三条 `color-scheme` 规则丢了或值写错（开关点了没反应）、深色媒体条件里出现了我们自己的规则（`dark:` 变体、手写媒体查询、深色值写回去——手动档一律翻不动它）、双值 token 被塞进 `color-mix()`（不透明度修饰符，整条声明作废）、JS 写的 `data-theme` 与 CSS 读的漂开了、hljs 规则里出现硬编码颜色或有 `--hljs-*` 没被引用 | build |
| `pnpm check:pack` | 发布产物混进了 `src/` / 配置 / 测试，或 `dependencies` 不再为空。**只查发布文件清单是查不出加依赖的**，所以它同时查 manifest 的三个依赖字段 | build |
| `pnpm check:bin` | `bin/difftab.js` 丢了可执行位（HEAD 与 index 两侧都查），或被构建管线碰过 | build |
| `pnpm check:global` | `npm i -g` 之后用 PATH 上那个名字跑不通，或全局目录下冒出了传递依赖。**要求全局尚未装着 difftab，否则脚本直接拒跑** | 专用作业（三平台） |
| `pnpm install --frozen-lockfile`（`LEFTHOOK=1`）+ 钩子文件存在 | 依赖脚本漏进 `allowBuilds` 时安装失败，钩子文件检查确认 lefthook 的脚本实际写入 `pre-commit` 与 `pre-push` | build |
| pnpm 配置位置与 `strictDepBuilds` | `package.json` 或 `.npmrc` 里的 pnpm 设置被静默忽略，或关闭 `strictDepBuilds` 后安装漏检未放行的脚本。CI 要求显式设置 `strictDepBuilds: true` | build |
| `pnpm check:inotify` | Linux 上压低 `fs.inotify.max_user_watches` 至 ENOSPC 后没能降级。**不进冒烟套件**，非 Linux 直接 SKIP | 专用作业（ubuntu，需免密 sudo） |
| old-node-guard | 低于下限的 Node 上拿到的是 `SyntaxError` 而不是友好提示。**单列一档**，因为 build 与 matrix 都跑在 ≥22 上，解析期失败那条路径在那里永远测不到。**只跑 ubuntu + windows**：那句提示丢不丢只在 Windows 上看得见，macOS 与 ubuntu 同属 POSIX 的同一种行为 | 专用作业（Node 20 × 两平台） |
| 只读性门禁确实进了调用参数 | `readonly.test.js` / `readonly-git-dir.test.js` 被改名、搬走、误删，或那条 glob 在某个平台上没展开到它们——两种都让「只读承诺的唯一自动化保护」变成一个什么都没跑的绿勾（`node --test` 一个文件都没匹配上时是 0 用例、exit 0）。判据与为什么不数用例数，见 `design/build.md` 的「CI 分层」 | matrix |
| 官网构建（Vercel 的 preview 部署） | 把 `site/` 改坏的 PR（Tailwind 指令、vite 配置、`vercel.json`）合进 main 后才在部署时失败，线上静默停在上一版。**不并进 `ci.yml`**——那份被发布 workflow 复跑，官网红了不该挡发版 | Vercel（PR，命中 `vercel.json` 的 `ignoreCommand` 触发面时；fork 来的 PR 需维护者授权才跑） |
| 发布前复跑整份 CI（`release.yml` 的 `gates` 作业） | 发出去的那个 commit 从没跑过三平台冒烟：release PR 由 `GITHUB_TOKEN` 创建，GitHub 不为它触发 `pull_request` CI，PR 上一个检查都没有。`publish` 依赖它，红了不发 | 发布 workflow（`workflow_call` 调 `ci.yml`） |
| 后端产物 import 检查 | 后端引了标准库以外的模块（断言 `dist/server/main.js` 的 import 说明符全部以 `node:` 开头） | matrix |
| 前端产物 CJK 计数为 0 | 界面文案漏了中文。**后端那侧拦不到**（产物按约定保留注释），它的用户可见文案是 `sendError` 与各 `*Error` 的字面量，归 `test/unit/server/` | matrix |

## 测试数据（`pnpm fixtures`）

`pnpm fixtures` 默认生成到 `test/fixtures/repos/`。测试直接调用 `makeFixtures()`，按需在临时目录生成仓库。生成脚本是零依赖纯 JS，对测试仓库执行 `git init` 等开发流程的写操作。

**判据是「这个 fixture 决定不决定解析器的结构」，不是「它算不算边界情况」。** 下面这些各自钉住一个只能靠它证伪的形态。**右列只回答「它照红的是哪条前提、哪种写法」，机制与实测数字归 [`decisions/`](decisions/)**——写进来不报错，只是同一件事在两处各长一份，而改的时候只会想起一处。

| fixture | 它唯一能证伪的东西 |
|---|---|
| 路径含非 ASCII / 空格 / 引号 | `-z` 与 `core.quotePath=false` 有没有真的生效 |
| 重命名（含相似度阈值边界，一个 add 一个不 add——**阈值之下那一半必须一并入 index**，不入时 `git mv` 后重写内容 git 照报 `R100`） | 解析循环是有状态还是无状态平铺 |
| 已暂存改动 | 双状态位；`git diff` 而非 `git diff HEAD` 会漏掉它 |
| **暂存后又改回 HEAD**（`staged` 里的 `e.txt`：`MM`、`diff HEAD` 为空） | `diff` 漏带 `diff.autoRefreshIndex=false`——只有这个形态让 `git diff` 去刷新 index；进第二层 B 半（重写 index）与 `watch-tiers` 的自激用例（只拿锁时快照看不见） |
| **已暂存的删除**（`git rm` 之后） | 分流判据写成 `ls-files` 而不是 HEAD ∪ index |
| **未跟踪的符号链接**（故意指向仓库外一个内容已知的文件） | 读磁盘那条路写成 `stat` 而不是 `lstat`——断言补丁里不含链接目标的内容 |
| **指向仓库外一个目录的符号链接**（`linkdir`） | 仓库边界只做了字面量那一道：`linkdir/secret.txt` 在字面上待在仓库内，而中间那段链接会把 `/api/file`、`/api/diff` 带到仓库外，`/api/tree?path=linkdir` 更是直接列出外面那个目录 |
| **整目录未跟踪** | `-uall` **唯一能被证伪**的形态。落在已跟踪目录里的未跟踪文件，折不折叠长得一样 |
| 无上游的新建分支 / 有上游且 ahead-behind 都非零 | `# branch.ab` 行缺失的降级路径，以及它的对照面。后者同时是**落后上游**的形态（`origin/main` 有一条本地走不到的提交），进只读主门禁：`runFullFlow` 按 `behind` 取一次 `/api/commits/incoming`，`log` 的范围形态只在这里出现 |
| 空仓库（`git init` 后无提交） | HEAD 不存在时 diff 基准的接口形状 |
| 300+ 文件变更 | 懒加载；一次性取全仓 diff 会在这里冻住主线程 |
| **配不上对的重命名**（`git mv` 后重写成 6 万行、不 add） | numstat 取 `[0]` 而不按路径挑、按合计算 |
| **名字里带 `*` 的文件 + 一个会被它匹配到的邻居** | 漏设 `GIT_LITERAL_PATHSPECS=1`。路径里没有通配字符时，设不设长得一样 |
| 新增 / 二进制 / >5MB / 超多行 | `DiffPayload` 五个分支各自的填充与渲染 |
| **图片仓库**（已提交后改写的 PNG、删除的、`git mv` 过的、未跟踪的、外加一个非图片二进制）——**PNG 必须是真能解码的**，不是魔数 + NUL | 图片判据漏了「二进制 ∧ 扩展名」的任一半（非图片二进制被画成图 / 文本 `.png` 被画成破图）；旧侧 `cat-file` 那条路在白名单里有没有被覆盖到（`runFullFlow` 对每个 `image` 响应的两侧各打一次 `/api/blob`）；重命名旧侧 `old.path` 填的是不是 `oldPath` |
| **提交历史仓库**（根提交、修改、`git mv` 重命名、改写一张 PNG、一次合并，总数过 50 条；外加几条分支 / 标签 / 远程 ref） | `log` 那条路在白名单里有没有被覆盖到、argv 是否逐段等于字面量（`runFullFlow` 翻两页、展开每条提交、取每个文件的提交 diff 与图片两侧）；`--name-status -z` 的三段重命名记录被平铺切分；根提交没有父、合并提交取第一父；锚点分页的第二页与第一页不重叠。另带一条分支、一个附注标签、一个轻量标签与 `origin/main` + `origin/HEAD` 两条远程 ref：`for-each-ref` 那条路的覆盖面（`runFullFlow` 取一次 `/api/refs`） |
| **partial clone + `cachetextconv`**（`blob:none` 克隆、只有 HEAD 的 blob 在本地；`*.x diff=up` 配了缓存的 textconv 驱动；工作区里改过 `f.x`）——进第二层只读门禁的 B 半，带一条「默认环境下的同一条 `git diff` 确实改了 `.git`」的正面对照 | 封装层漏了 `GIT_NO_LAZY_FETCH`（翻提交历史时缺的 blob 被取回来写进 `.git/objects`）、或 `diff` 漏了 `--no-textconv`（补丁形态写 `refs/notes/textconv/*`）——两者都不让任何命令失败、不改任何输出 |
| detached HEAD | 前端把 `(detached)` 当分支名画出去 |
| merge 停在冲突 / rebase 停在冲突 | 操作标注判据表的**优先级**——把 rebase 排在 merge 之后 |
| linked worktree / submodule（含**父仓库**那一侧） | 状态文件拼 `<root>/.git` 而不按 `rev-parse --git-dir` 找；父仓库那一侧另挡目录树把 gitlink 当成文件画（mode `160000` 在普通 `ls-files` 输出里与一个文件一模一样） |
| bare 仓库 | 是一句话拒绝还是抛 Node 异常栈 |
| **带 `.gitignore` 的仓库**（被忽略的整目录 + 被忽略的单文件 + 未跟踪文件 + 符号链接） | 目录树的两条 `ls-files --others` 漏掉 `--directory`（被忽略的整目录会展开成逐个文件）、漏掉 `--ignored`（灰显那一档整个不出现），以及只读读文件那条路写成 `stat` 而不是 `lstat` |
| SHA-256 空仓库 | 空树哈希那个常量的实测来源 |

**一条总原则：门禁不得晚于它所保护的代码，方案前提不得晚于依赖该前提的实现。** 把校验排在后面，等于在前面为绕过它留出最短路径。

## 发布产物约定

- **`files` 白名单**为 `bin/`、`dist/`、README（含 `README.<lang>.md` 译文）、LICENSE；`prepublishOnly` 执行完整构建。
- **注意 `files` 不是一份完整的白名单**：npm / pnpm 无条件把根目录下所有 `README*` 打进 tarball，与 `files` 无关。门禁查的是 pack 的实际输出而不是 `files` 字段，所以这类偏差抓得到。
- **`assets/`（logo、社交预览、README 截图）刻意不进 `files`**：它只给 GitHub、README 与官网构建用，README 里的相对路径由 npm 改写到 GitHub raw，不需要随包发。
- **`dependencies` 为空。** 前端依赖在构建期即被打进 `dist/web/app.js`，后端只用 Node 标准库——用户 `npm i -g` 时零传递依赖安装。
- **`publishConfig.registry` 钉住 `registry.npmjs.org`**：CI 里本来就是它；钉在 manifest 里，是让发布目标不取决于运行环境的 `~/.npmrc`。
- **semver：0.x 保留破坏性余地**（尤其 CLI 参数与端口/token 行为）。**1.0.0 是结论不是起点**——本工具的核心承诺是只读与零副作用，1.0.0 应当是这些承诺被两层验证覆盖、且三端真机验过之后的结果。

发布的**步骤**照 [`../RELEASING.md`](../RELEASING.md) 走，不凭记忆敲。
