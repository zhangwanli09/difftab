# 工作区与提交补丁

共用 [Git 封装](git.md)、[路径边界与文件分类](files.md#只读读取单个文件)和 [HTTP 契约](server.md#后端接口契约)。提交基准见[提交历史](git.md#提交历史)。

## 取 diff

- **按文件懒加载**：单文件按需取，多文件视图按可见范围取。**禁止一次性取或渲染全仓 diff**——300+ 文件的整仓 diff 会冻结浏览器主线程数秒以上。
- **重命名必须同时传新旧两个路径**（`git diff HEAD -M -- <新> <旧>`），否则 git 无法配对，退化成一个全新增文件。
- **numstat 可以回不止一条记录：按路径挑、按合计算，不能取 `[0]`**。`git mv` 后重写内容却不 add 时（status 仍报 `R100`），git 拆成「删旧」+「增新」两条：取第一条拿到的是几十行的删除，行数闸放行一份 6 万行的补丁；二进制同理会被挑错。
- 字面量 pathspec 与按路径挑记录**各自都有只有它才拦得住的形态**，不可相互替代。

### 补丁的两个可选档：忽略空白、整份上下文

`/api/diff` 与 `/api/commit-diff` 各多两个开关（`ignoreWhitespace=1` / `fullContext=1`，协议在 [`server.md`](server.md)），两条路共用 `gatedPatch` 那一份实现。**取补丁那次调用的 argv 形态固定为**：

```
git diff --no-ext-diff --no-textconv <range> --unified=<3|50000> --inter-hunk-context=0 [-w] [-M] -- <路径> [<旧路径>]
```

- **请求参数只决定挑哪个字面量，自己不进 argv**：`--unified` 的值只有 `3` 与 `MAX_LINES` 两个常量，`-w` 只以它自己出现。参数值来自 URL query，原样拼进去就是一处把选项面交给请求方的口子——`--output=<路径>` 在那个位置就是一次写文件。
- **`--unified=3` 与 `--inter-hunk-context=0` 必须显式写，不能靠默认**：用户配了 `diff.context` / `diff.interHunkContext` 时 git 照配置给 hunk（实测 `diff.context=0` 下上下文整个消失）。前端按「上下文恰为 3 行、相邻 hunk 不并」推断文件末尾在哪、并在整份上下文里重算出与 `-U3` 逐行相同的折叠（机制在 [`diff-render.md`](diff-render.md)），两条默认任一被配置改掉，推断都静默错位。
- **忽略空白用 `-w`（`--ignore-all-space`），不用 `-b` 或 `--ignore-space-at-eol`**：VS Code 的 `ignoreTrimWhitespace` 忽略行首行尾的空白，git 没有逐字对应的开关。`-b` 拦不住缩进从无到有（实测 `x` → `  x` 照报一删一增），而那正是把代码包进一层块时最常见的形态；`-w` 是 VS Code 那档的超集，与 GitHub 的 `Hide whitespace` 同口径。
- **`-w` 只给取补丁那一次，`--numstat` 那次永远不带**：只改了空白的文件在 `-w` 下补丁与 numstat **都是空输出**（实测），numstat 的 `null` 于是从「这条路径不在差异里」变成「没有非空白的改动」。而它同时是已跟踪判定（见「已跟踪与未跟踪的分流」）与二进制、行数两道闸的判据——一个显示开关不该改写分流判据的含义。代价是行数闸量的是不忽略空白的改动量：一次 6 万行的纯格式化在 `-w` 下其实很小，照样说太大。
- **`-w` 下没有剩余改动是正常结果**：exit 0、stdout 为空，payload 照常是 `text`，补丁为空串（前端说 `Only whitespace changes.`）。老 git 在这里可能还留着 `diff --git` 头而没有 hunk，前端看到的同样是零个 hunk。
- **`-w` 下上下文行的正文取自新侧**（实测：缩进从 2 改到 4 之后，上下文行是 4 个空格那一版）。并排时旧侧那几行显示的是新侧的空白，行号照旧是旧侧的——已知取舍，不另取旧侧正文。
- **整份上下文是 `--unified=<MAX_LINES>`，判据是「补丁行数不超过 `MAX_LINES`」**：补丁若没有包住整份文件，必有一侧连续 `MAX_LINES` 行上下文被收进来，加上至少一行改动就超了。所以过了这道闸的补丁一定是整份文件，不必另问文件有多少行。**这道行数闸在取完之后数**（numstat 量的是改动量，量不到上下文），字节闸照旧由 `maxStdoutBytes` 撞。
- **整份上下文过不了闸时，退回 `--unified=3` 再取一次，payload 标 `full: false`，不回 `too-large`**：一个 6MB 的数据文件改一行，`-U3` 的补丁照样看得见，不能因为「想多看几行」就整个看不了。退回那次照常过三道闸。前端据此知道这个文件展开不了。
- **两个开关对未跟踪文件、二进制、图片都不起作用**：未跟踪的补丁本来就是整份文件，空白也无从比；后两者不取补丁。未跟踪那一路的 payload 不带 `full`。

## 已跟踪与未跟踪的分流

- **「已跟踪」的判据是 HEAD ∪ index，不是 index**：`git rm` 后路径已从 index 摘掉，但 status 照报 `1 D.`、基准侧还在——只查 `ls-files` 会误判成未跟踪，去读一个不存在的文件。`--numstat` 那次调用兼任这个判据，并顺带给出二进制与行数。
- **未跟踪文件手工构造 unified diff**（`--- /dev/null` / `+++ b/<path>`）。**不用 `git diff --no-index`**——它依赖 `/dev/null`，Windows 上不可移植。
- **未跟踪那条路读磁盘必须 `lstat` 不得 `stat`**：`stat` 跟随链接，一个指向仓库外的符号链接就能把外部文件当作新增文件返回。

## 二进制与体积的三道闸

**两道判定在取补丁之前**（numstat 那次调用）：

- **二进制**：已跟踪文件以 numstat 的 `-\t-` 为准（含 `.gitattributes`），只有未跟踪文件走 NUL 字节探测。
- **行数上限 50,000**：已跟踪数 numstat 加+减，未跟踪数文件行数。它挡的是体积挡不住的另一头——窄而长的文件。

**5MB 那道闸，已跟踪侧卡的是补丁字节而不是文件体积**：按文件体积拒绝时，一个 6MB 的数据文件改一行就再也看不了；行数也替代不了它（一行 6MB 的文件 numstat 只报 1 行）。所以这一闸由**取补丁那次调用带着 `maxStdoutBytes` 去撞**，超限即掐断 git。未跟踪侧仍按文件体积判——整份文件就是补丁。`lstat` 因此只用于展示（`DiffPayload.size`，取不到给 0）。

### 图片：二进制里被放行的那一支

**判据是「二进制 ∧ 扩展名在表里」，缺一不可**。表是 `server/git/worktree.ts` 的 `imageMimeOf`（png / jpg / jpeg / gif / webp / bmp / ico / avif；**SVG 不在**——它是文本，文本 diff 更有信息量）。单看扩展名会把内容是文本的 `.png` 画成一张破图。

**SVG 是文本那一支上挂的预览**：分类照旧是文本（补丁、全文、行数与体积闸都不变），扩展名为 `svg` 时 payload 另带一份 `preview` 两侧元数据，形状与算法都同图片的 `ImageSide`（见下）。**任一侧超过 `MAX_BYTES` 即不带 `preview`**：补丁可以只有几行，而 `/api/blob` 会拒那张图。**补丁头里任一侧是 mode 120000（符号链接）也不带**：两侧取到的都是链接目标字符串。**行数闸只对 svg 的字节端点放宽**：它挡的是表格画不动的长文本，对图没有意义；旧侧的 `cat-file blob` 本就不数行，不放宽时五万行以上、只改几行的 SVG 有预览而 After 那张永远取不回来。含 NUL 的 `.svg` 仍是 `binary`——svg 不进 `imageMimeOf` 的表，否则它会从二进制那支被当成图放行。`/api/blob` 认的是另一张并集（`previewMimeOf`）：新侧的判据是「`inspectFile` 给 `image`」或「给 `text` ∧ 扩展名 svg」，两半缺一不可。

- **旧侧读 diff 基准里的 blob：`git cat-file blob <base>:<path>`，存在性与体积用 `cat-file -s`。只允许这两种字面参数**：`--filters` / `--textconv` 会跑 smudge / textconv 驱动（LFS 的写 `.git/lfs`），而白名单只看子命令；不用 `git show <rev>:<path>`——字节相同，但它的参数面大到「参数只能是字面量」那条断言钉不住。`cat-file -s` 非零退出即「这一侧不存在」，不是错误。
- **内容身份 `ImageSide.version`**：旧侧是基准的 oid（`resolveDiffBase` 顺手带回的 `DiffBase { ref; oid }`），新侧是体积 + mtime（`worktreeVersion`，与 git 的 stat 缓存同一判据与同一边界）。
- **`<rev>:<path>` 是 revision 语法，`GIT_LITERAL_PATHSPECS` 管不到**：拼进去的 `path` 一律取 `resolveInRepo` 归一化后的那份。
- 重命名的旧侧在 `oldPath`，payload 的 `old.path` 由后端填好。
- **5MB 按侧卡**：任一侧超过 `MAX_BYTES` 即 `too-large`，`size` 取**两侧里大的那个**（只报工作区那份时，8MB 换成 120KB 的图会被说成「file is 120 KB」）。`/api/blob` 自己再卡一次——payload 与取字节是两次请求，中间文件可以长大。
- **`/api/blob` 只服务表里的扩展名（外加 svg）**，其余一律 400；取新侧**就是 `inspectFile` 那条链**，不另写副本——上一份副本连 NUL 那道都没有，同一个文件在 payload 里是文本、在字节端点上被当图发出去。
