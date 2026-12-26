# 测试仓库与回归场景

`pnpm fixtures` 默认在 `test/fixtures/repos/` 生成仓库。自动化测试直接调用 [makeFixtures](../test/fixtures/make.mjs)，按需在临时目录建仓。生成器用零依赖 JS，可以对测试仓库执行写操作。

按要验证的假设选最小场景。调整[只读验证](design/build.md#只读性的验证方式)时保留能触发写入的正面对照。运行位置见[门禁](gates.md)。

| fixture | 验证目标与复现条件 |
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
| **带 `.gitignore` 的仓库**（整目录规则、文件通配规则、未跟踪文件、空目录、符号链接） | 目录树的 `ls-files --others` 漏掉 `--directory` 或 `--no-empty-directory`（忽略查询逐文件输出）、漏掉 `--ignored`（忽略项消失）、磁盘补项丢失空目录的忽略状态，以及只读读文件把 `lstat` 写成 `stat` |
| SHA-256 空仓库 | 空树哈希那个常量的实测来源 |
