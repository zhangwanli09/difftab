# git 交互与异常状态

> 产品运行时在**用户仓库**里执行的 git 命令，全程只读。门禁见 [`../gates.md`](../gates.md)，实测证据见 [`../decisions/git.md`](../decisions/git.md)。

改动具体读取路径时，另读[补丁与图片](diff.md)或[文件清单、目录树与路径边界](files.md)。新增调用时更新[只读验证](build.md#只读性的验证方式)。

## 基准与数据源

- diff 基准是 **`git diff HEAD`**，不是 `git diff`——agent 可能自行 `git add`，`git diff` 会漏掉已暂存的改动，而「相对上次提交改了什么」才是本工具要回答的问题。
- 变更列表以 **`git status --porcelain=v2 --branch -uall -z`** 为唯一数据源，一次调用拿到双状态位、重命名与 ahead/behind。`-uall` 不能省（否则未跟踪目录折叠成一行 `dir/`）；`-z` 不能省（否则非 ASCII、空格、引号的路径被 C 风格转义）。**所有取路径的列表类调用一律 `-z`**，按 NUL 切分。

## Git 调用封装

同一进程内所有工作区共用一个队列，最多并发执行 4 条 Git 查询，见[并发实测](../decisions/workspaces.md#性能实测)。子进程清除会覆盖工作区、Git 目录、索引和对象目录定位的环境变量。

[run.ts](../../src/server/git/run.ts) 统一设置环境和参数，禁用交互式提示（`GIT_TERMINAL_PROMPT=0`），stdout 最多 64 MiB。`grep` 专用配置见[全仓内容搜索](#全仓内容搜索)。以下保护中，写入 index 或对象库的副作用需用[快照验证](build.md#只读性的验证方式)。

- **`-c core.quotePath=false`**：`-z` 管不到补丁正文，`diff --git` / `---` / `+++` / `rename from|to` 头部仍会转义，而 diff2html 的解析器正从这些行取文件名，转义后拿到的是 `\351\234\200`（界面眼下不画补丁里的文件名，但解析结果里的名字从此是错的）。
- **`GIT_OPTIONAL_LOCKS=0`**：`git status` 默认把 stat 缓存写回 `.git/index`，**不改变输出**，只读 `.git` 下也只是静默跳过。看得见它的只有 `.git` 逐字节比对与「读一次 `/api/state` 不引出刷新事件」（写 `.git` → 推 `change` → 再读一次，是个自激循环）。
- **`GIT_LITERAL_PATHSPECS=1`**：pathspec 默认是 wildmatch，而路径来自 URL query——`path=*` 会回一份整仓 diff，名字里带 `*` 的真实文件也会匹配到邻居，页面在 A 的标题下显示 B 的补丁。`check-ignore` 使用[目录树](files.md#从磁盘补齐本层)的 `./` 前缀输入，单独将该环境变量设为 `0`，因为这个子命令拒绝 `literal` magic。
- **`GIT_NO_LAZY_FETCH=1`**：partial clone 里碰到一个不在本地的 blob，git 默认从 promisor remote 取回并写进 `.git/objects`，而提交历史读的恰恰是从没检出过的旧 blob。关掉后缺对象是一次非零退出，**分类只在 `run.ts` 做一次**（`GitError` 的 `missing-object`，HTTP 层统一译成 `unsupported`）——交给各调用点 catch 时，漏 catch 的那条路会把它说成「路径不存在」或一条 500。
  - **这个变量 git 2.44 才有**：「git < 2.44 ∧ partial clone」时提交历史整个拒绝。判 partial clone 读共享 git 目录下的 `config`，**两种记号都认**：`extensions.partialClone` 与 `remote.<名>.promisor`（git 布尔值的各种写法都算开）——漏认一种就是在老 git 上往对象库里写。共享 git 目录取自 `--git-common-dir`，它返回的相对路径是**相对 cwd** 的。工作区 diff 不受影响：它只碰已检出的那份。
- **每一条 `git diff` 紧跟子命令带 `--no-ext-diff --no-textconv`**，由 `runGitRaw` 按子命令注入、调用点不写。`diff=<驱动>` + `textconv` 会让补丁形态起外部程序，配了 `cachetextconv` 时还写 `refs/notes/textconv/*`；`diff.external` 同理。numstat 那几条也带：二进制与行数判定得与补丁看的是同一份内容。**代价**：配了 textconv 的文件按原始字节比。
- **每一条 `git diff` 在子命令之前带 `-c diff.autoRefreshIndex=false`**，同样按子命令注入。`GIT_OPTIONAL_LOCKS=0` **管不到 `git diff`**：pathspec 里有「stat 过期、内容与基准相同」的路径时，它照样去刷新 index（每次都建 `index.lock`，有可刷的 stat 时还重写 `.git/index`）。暂存后又把工作区改回 HEAD 的文件（`MM` 而 `diff HEAD` 为空）stat 永远刷不干净，每取一次 diff 就碰一次 `.git`——监听推 `change`、前端重取、再碰一次，**请求永不停**。关掉后补丁与 numstat 逐字节不变；**`--name-status` / `--raw` / `--name-only` 对工作区比时会多报这类路径为 `M`**——工作区只取补丁与 numstat，要用后几种得自己按内容再筛。

## `-z` 解析的三个陷阱

- **`porcelain=v2` 的重命名记录占两个 NUL 段**：`2 <XY> … R<score> <新路径>\0<旧路径>`。遇到 `2 ` 开头的记录必须额外吞掉下一段。
- **`diff --numstat -z` 的重命名记录占三段**：空路径 + `<旧路径>` + `<新路径>`，**顺序与 porcelain 相反**。平铺切分会把路径当成记录。
- **无上游分支时不输出 `# branch.ab` 行**：展示为「无上游」，不能默认成 0/0。上游名取自 `# branch.upstream`；配了上游而远端分支已被删掉（只有名字没有 ab）时仍按无上游处理。
  - **上游名是 git 缩写过的 refname，有歧义时会带前缀**（`heads/main`、`remotes/origin/main`、乃至完整 `refs/…`）。前端因此不精确比对，而是照 git 自己的 `ref_rev_parse_rules` 次序拼回完整名字去找——精确比对时这几种情况下徽标静默不画。

## 仓库定位与前置检查

- 用 `git rev-parse --show-toplevel` 定位工作区、`--git-dir` 定位 git 目录。**不得假设 `.git` 是目录**——linked worktree 与 submodule 下它是文件。
- 启动前置检查：`git` 不在 PATH、不是 git 仓库、git 低于 2.11（`--porcelain=v2` 的最低要求），三种情况均给一句话报错，不抛异常栈。
- **bare 仓库**：`--show-toplevel` 以 128 退出，据此一句话拒绝。

## 空仓库

HEAD 不存在时 `git diff HEAD` 直接 fatal，改用**空树对象哈希**作基准，不写特殊分支。

- 按 `git rev-parse --show-object-format` 区分两个**硬编码**常量。**不要**用 `git hash-object -t tree /dev/null`（Windows 不可移植），也**不要**用 `git mktree`（会写对象库）。
- **`--show-object-format` 非零退出即按 SHA-1**：它比 git 下限 2.11 新，而那个区间的 git 造不出 SHA-256 仓库。

## detached HEAD 与进行中的操作

- **detached HEAD**：`# branch.head` 的值是字面量 `(detached)`，据此给出 `detached: true`。**前端不得把这个字面量当分支名画出去**。
- **进行中的多步操作在 porcelain 里一行都没有**，唯一判据是 git 目录下的状态文件（git 自己的 `wt-status.c` 也这么判）。**用 `fs` 读、不新起 git**：多一次子进程既落在每次 `/api/state` 上，又要扩白名单。
- 判据与优先级，**按序取第一个命中**：

  | 命中 | 标注 |
  |---|---|
  | `rebase-merge/` 或 `rebase-apply/rebasing` | `rebase` |
  | `rebase-apply/` 而无 `rebasing` | `am` |
  | `MERGE_HEAD` | `merge` |
  | `CHERRY_PICK_HEAD` | `cherry-pick` |
  | `REVERT_HEAD` | `revert` |
  | `BISECT_LOG` | `bisect` |

  **rebase 必须先于 merge**：rebase 冲突停下时 git 目录里同时有 `MERGE_MSG` / `AUTO_MERGE`。`rebasing` 是 rebase 与 `git am` 唯一的区分。
- **状态文件一律按 `rev-parse --git-dir` 找，不拼 `<root>/.git`**：linked worktree 与 submodule 下按 `<root>/.git` 永远读不到，于是永远标不出操作，且不报错。

## 合并冲突

- **判据是「这条记录来自 `u` 段」，不是状态位**：`u` 记录的 XY 可以是 `UU` / `AA` / `DD` / `AU` / `UD`；按 `!== '.'` 读会让同一个文件同时落进两组，而 `DD` / `AA` 里一个 `U` 都没有。编码为 `FileEntry.conflicted`。
- 冲突文件自身的 diff 照常走 `git diff HEAD`：补丁正文就是带冲突标记的工作区内容。


## 提交历史

提交列表、一次提交改了哪些文件、其中一个文件的补丁——**只往只读白名单里加了 `log` 一条**：提交 diff 是 `diff <parent> <sha>`，图片两侧是 `cat-file`，校验是 `rev-parse`。禁引入 `show` / `diff-tree` / `rev-list`。代码在 `server/git/history.ts` 与 `diff.ts`。

- **`log` 的 argv 整条是字面量，只有三种形态**：列表（`--max-count` + `--skip` + 起点）、单条提交（`--max-count=1`）、incoming（起点换成范围 `<head>..<upstream>`、不翻页）。三种共用 `--no-show-signature --no-color -z` 与一串固定六段的 `--format`，以 `--` 收尾。
  - **incoming 的两端都是请求带来的完整对象名**（HEAD oid 与前端在 refs 里找到的上游 sha），各自过 `assertOid` 再拼成范围，**不写 `HEAD..@{u}`**：`@{u}` 是又一种要钉的 revision 语法，而上游的 sha 前端本来就在 refs 里有。回 `{ commits, hasMore }`，不翻页、不回锚点；任一端不是本仓库里的提交时 `log` 非零退出，一律 `not-found`。
  - **`--no-show-signature`**：`log.showSignature` 会对每条提交起一次 gpg。
  - **不带 `-p` / `--stat` / 任何 diff 选项**：`log` 一算 diff，`diff.external` 与 textconv 就在射程内。
  - **`-z` + 固定六段**：根提交的 `%P` 是空段不是缺段。正文含 NUL 也不错位——git 输出 `%b` 时在第一个 NUL 处截断，每条恒为六段。
- **`sha` / `head` 只认完整十六进制对象名**（`^[0-9a-f]{40}([0-9a-f]{24})?$`），`--` 收尾：它们拼在 revision 位置，`GIT_LITERAL_PATHSPECS` 管不到，`--output=<路径>` 在那里就是一次写文件。
- **对象名合法不等于是本仓库里的一个提交**。详情、补丁、图片三条路共用 `resolveCommit`：一次 `log -1` 同时校验与取元数据，**判据是回来的那条正好就是问的这个 sha**——`log` 对不存在的对象退 128，对树与 blob 却退 0、输出为空，对附注标签则剥到它指向的提交，只看退出码总漏一种。失败一律 `not-found`。**对比端也只在这里定一次**，否则三条路可能对着三个不同的父在比。
- **分页是「锚点 + skip」，不是「从 HEAD 往下数」**：第一页从 `HEAD` 起，回来的第一条 oid 写进响应的 `head`；之后每页以它为起点再 `--skip`。按 HEAD 数时 agent 中途提交会让第二页重复第一页的最后一条。一页 50 条，取 51 条判 `hasMore`。
  - **HEAD 取不到时再问一次 `rev-parse --verify --quiet HEAD`**（「未出生」的判据只此一份）：未出生退 1，回 `{ head: null, commits: [], hasMore: false }`；指着一个读不出来的提交却退 0，那是真实故障、如实报错——`log` 对两者都退 128，只看它会把故障说成 `No commits yet`。
- **一次提交改了哪些文件：`diff --no-ext-diff --no-textconv <parent> <sha> --name-status -z -M`**。重命名占**三段**（`R<score>` + 旧 + 新）。状态字母只认 `A` / `M` / `D` / `R` / `T`。
- **父提交是第一父**（`resolveCommit` 带回的 `%P`）：合并提交展示的是「相对主线带进来了什么」，与 GitHub、VS Code Timeline 同口径。组合 diff 不做——diff2html 解析不了。**根提交对比空树**（与「空仓库」同一份常量，按 sha 长度定格式）。**浅克隆的边界不是根提交**：它的 `%P` 同样为空，拿空树比会把整仓报成全新增。`%P` 为空时读共享 git 目录下的 `shallow` 文件，命中则文件清单为空并标 `shallow`、补丁与图片回 `unsupported`。不缓存——`fetch --deepen` 会改它。
- **单个文件的补丁与工作区 diff 共用[三道闸](diff.md#二进制与体积的三道闸)**：先 numstat 判二进制与行数（按路径挑、按合计算），再带 `maxStdoutBytes` 取补丁。拒绝时的 `size` 用 `cat-file -s` 取新侧 blob（删除则旧侧），与工作区 diff 报同一个数；只在拒绝分支上才问。
- **图片两侧都读对象库**：旧侧 `<parent>:<旧路径或路径>`、新侧 `<sha>:<路径>`，同两条 `cat-file` 字面量；`version` 分别是两个对象名，永不换内容。`/api/blob` 带 `commit=<sha>` 即走这一路。

## 分支列表

状态条上那个分支列表**只往白名单里加了 `for-each-ref` 一条**，代码在 `server/git/refs.ts`。**禁用 `branch` / `tag` 列 ref**：那两个子命令本身会写，白名单只看子命令。

- **argv 整条是字面量**：`for-each-ref --format=<…> refs/heads refs/remotes refs/tags`。`%(signature)` 一族 atom 会起 gpg；没有任何来自请求的参数。
- **格式是十一段、每段以 `%00` 收尾**（本体六样 + `%(*…)` 解引用形态）。`for-each-ref` 没有 `-z`，按 NUL 切开后每组十一段、下一条前面多一个换行，剥掉即可。只用 git 2.11 已有的 atom，前缀在 JS 里剥。
- **`%(symref)` 非空的跳过**（`refs/remotes/origin/HEAD`，否则同一提交画两行）。
- **附注标签取 `%(*…)` 那几段**：本体是标签对象。轻量标签的 `%(*…)` 全空，用本体。**剥出来的未必是提交**：可能是树，老 git 对标签套标签只剥一层——判据是 `%(*objecttype)` 不是 `commit` 时只留对象名，不把内层标签的说明当提交主题。
- **排序在 JS 里做**（三组，组内按提交时间降序），不用 `--sort`——又一段要钉的参数面。
- partial clone 下只读 ref 与提交，不触发取对象。空仓库输出为空、回空列表。
- **History 的上游徽标复用这一条**按名字找 oid，不另起 `rev-parse @{u}`（又一种要钉的 argv）。

## 全仓内容搜索

侧栏 `Search` 档**只往白名单里加了 `grep` 一条**，代码在 `server/git/search.ts`。搜的是**工作区此刻**的内容（已跟踪文件读工作区那一份，不是 index 或 HEAD），agent 刚写下的字节立刻搜得到。

```
git -c core.quotePath=false -c grep.column=false -c submodule.recurse=false \
    grep --no-color --no-textconv -I -z -n -F --untracked [-i] [-w] -e <查询> --
```

- **argv 除 `-i` / `-w` 两个可选位与 `-e` 后那一个值外整条是字面量**。两个 `-c` 由 `run.ts` 按子命令注入（与 `diff` 那两道开关同一处），调用点只写 `grep …`。
- **`-c grep.column=false`**：用户配了 `grep.column` 时每条记录多出一段列号，`-z` 切分整体错位、不报错。`--no-column` 要 git 2.19，而 `-c` 一个老 git 不认的键是静默忽略——下限 2.11 上也成立。
- **`-c submodule.recurse=false`**：配了它时 `--untracked` 直接 fatal（`--untracked not supported with --recurse-submodules`，exit 128），症状是「这台机器上搜索永远报错」。`--no-recurse-submodules` 要 2.12，理由同上。
- **`-I` 不能省**：不带时二进制文件吐的是一行 `Binary file <路径> matches`，没有 NUL 段，解析器会把它与下一条粘成一条。
- **`--no-textconv`**：与 `diff` 同一道外部程序闸。**禁 `-O`（起 pager）、`-f <文件>`（读文件当模式）、`--no-index`（搜仓库外）、`--textconv`**——白名单只看子命令。
- **`-F -e <查询>`**：字面量，`grep.patternType` 被命令行的 `-F` 盖过；`-e` 让以 `-` 开头的查询不被当成选项。查询里的换行会被 git 拆成多个模式，HTTP 层因此拒绝含 `\n` / `\r` / `\0` 的查询（400）。
- **`--untracked`** 让 agent 新建、还没 add 的文件也搜得到，仍尊重 `.gitignore`——被忽略的不搜（`node_modules` 会淹没结果）。工作区已删的已跟踪文件被静默跳过，不报错。
- **退出码 1 是「没有命中」，不是错误**；`runGit` 不抛非零，按码分流，其余非零照常是错误。
- **`-z` 记录是 `<路径>\0<行号>\0<内容>\n`**，按「读到 NUL → 读到 NUL → 读到换行」顺序解析：路径可以含换行；`-I` 只看前 8000 字节，之后的内容里可能有 NUL。
- **一次搜索共享 2,000 行和 8 MiB 的 Git 标准输出预算**。[两项预算](../../src/server/git/search.ts)分别按工作区数均分，余数按启动顺序分配。局部刷新沿用原份额，未用份额不转给其他工作区，合并后仍满足两项上限。
- **任一项超限即标记 `truncated`**。标准输出超限时终止 Git，保留已收到的完整记录，再按行数份额截断。Git 2.38 才支持 `grep -m`。
- **命中区间由后端算**（UTF-16 下标，前端只切段着色）：同一个字面量在 JS 里以 `RegExp` 重找一次，`-w` 的字词集与 git 一致（`[A-Za-z0-9_]`）。找不出区间的行照常返回、只是不高亮。**超过 300 字符的行裁成首个命中前后各一截**、两端补 `…`、区间随之平移：一份压缩过的 JS 一行就是整个文件。
- 搜索不写 `.git`：stat 过期时 `grep` 也不重写 `.git/index`（实测见 [`../decisions/git.md`](../decisions/git.md)）。
