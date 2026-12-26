# 工作区文件与目录

所有 Git 调用遵循[只读封装](git.md)。文件内容与[未跟踪补丁](diff.md#已跟踪与未跟踪的分流)共用分类逻辑。

## 全量文件列表

Quick Open 要一份全仓文件路径，**复用 `ls-files`、不扩白名单**，代码在 `server/git/tree.ts`（与目录树共用 `--stage` 那条的常量与 gitlink 判据）：

```
git ls-files -z --stage --cached
git ls-files -z --others --exclude-standard
```

- **已跟踪那条带 `--stage`、滤掉 `160000`**：submodule 打不开，列出来只会以「不是普通文件」告终。两条不能合一，理由同目录树。
- **未跟踪那条不带 `--directory`**：这里要的是文件，折叠成 `dir/` 就打不开了。被忽略的不列，`node_modules` 因此进不来；代价是未跟踪又未忽略的大目录会整片展开，与 `status -uall` 同一量级。
- **未跟踪那条里以 `/` 结尾的条目丢掉**：未跟踪的内嵌 git 仓库（agent 刚 clone 进来的）即便不带 `--directory` 也只列成一条 `sub/`，它不是文件，列出来是一行名字为空、点开必然失败的条目。
- 去重、按路径排序后整份返回；上限由封装层 64MB 兜底。**工作区已删但仍在 index 里的文件仍会列出**，与目录树同一个已知偏差。

## 目录树

文件浏览器的树**按目录懒加载**，一次只回**一层**的直接子项——全量树的 JSON 光 `node_modules` 就能比整仓 diff 还大。

每层并发执行三条列表调用：

```
git ls-files -z --stage --cached                                                       [-- <本层>]
git ls-files -z --others           --exclude-standard --directory --no-empty-directory [-- <本层>]
git ls-files -z --others --ignored --exclude-standard --directory --no-empty-directory [-- <本层>]
```

三条各答一件事：已跟踪的、未跟踪未忽略的、被忽略的（打上 `ignored`）。

- **已跟踪那条带 `--stage` 拿 mode：`160000` 即 gitlink（submodule）**。否则它与一个文件长得一模一样，点下去以「不是普通文件」告终。**`--stage` 与 `--others` 不能合成一条**：合起来 git 会丢掉未跟踪那部分。
- **两条 `--others` 同时使用 `--directory` 和 `--no-empty-directory`。** 只有 `--directory` 时，`--ignored` 会逐条输出被 `*.o` 一类文件通配规则忽略的后代，可能撞到 stdout 上限。空目录由磁盘补齐。
- **`--ignored` 必须与 `--exclude-standard` 同用**（否则 fatal，会响，记在这里免得被「顺手精简」）。
- `--` 后那段受 `GIT_LITERAL_PATHSPECS=1` 约束，字面量 pathspec 仍保留前导目录匹配。根那一层不带 `--`。
- **两条 `--others` 非零退出时，pathspec 退到本层第一段重问一次**：被忽略的那一片里深度 ≥ 3 的层，`--ignored` 那条会直接 fatal（`directory entry not superset of prefix`，判据是层数、不是特殊字符，实测与源码分析见 [`../decisions/git.md`](../decisions/git.md)）。第一段不含 `/`，于是恒安全。
- 保留完整路径作为默认 scope。放宽后，未跟踪文件可能折叠进父目录，目录树就识别不出把文件当目录的坏请求。只在非零退出时重试，重问再失败就抛原来的错误。

**收敛成直接子项的判据是「相对本层的第一段」**：后面还有 `/` 的、或 `--directory` 折叠出的以 `/` 结尾的，都是目录。去重后目录在前、各按名字排序（照 VS Code）。

### 从磁盘补齐本层

`readdir` 只读当前目录。已有 Git 条目优先，包括仍在 index 里的已删除文件。默认只补齐缺失的直接子目录。有以下证据时，同时补齐缺失的文件：

- **`--directory` 折叠了本层或祖先**，列表可能缺少文件。
- **这是一个 submodule**：父仓库只有一条 gitlink 记录，看不进去。

补项时按以下规则处理。

- `ls-files` 指出目标路径为文件，或 `readdir` 遇到 `ENOTDIR` 时，按非法目录请求报错。仓库边界检查及 `readdir` 处理不存在或刚被移除的路径。
- 缺失条目用固定命令 **`git check-ignore --no-index -z --stdin`** 批量判定灰显。只传当前层缺失的路径，目录保留尾 `/`，每条以 `./` 开头以避开路径开头的 magic，按 NUL 分隔并匹配 Git 原样返回的路径。退出码 1 表示无匹配。`--no-index` 让子命令跳过 index，并允许在 gitlink 下检查路径。gitlink 本层的补项直接按可见处理。
- `withFileTypes` 的 dirent 不跟随符号链接。请求路径经仓库内链接解析到另一处时只用原有的 Git 列表，避免把链接下的路径传给 `check-ignore`，触发 Git 的符号链接边界检查。
- **`.git` 要自己滤掉**（按名字、不限层级），直接请求该目录也返回空条目。子模块里的 `.git` 也可能是文件。
- 仓库根用 `allowRoot` 放行，空路径即可请求第一层。

### 已知的成本

`ls-files` 仍可能遍历本层下的路径，已跟踪列表尤以 index 规模为量级。`readdir` 和 `check-ignore` 只处理本层的直接子项。`Files` 打开着时会随 `change` 重取，stdout 仍受封装层 64 MiB 上限约束。

**工作区已删但仍在 index 里的文件仍会列出**，点开得到「文件已不在」。

## 只读读取单个文件

文件浏览器右侧那份内容**直接读磁盘**，不经 git——未跟踪与被忽略的文件在 git 里没有对象。这条路与 `untrackedDiff` 是同一条，**整条分类链只有一份**（`worktree.ts` 的 `inspectFile`）：

- 仓库边界两道（见下）；**`lstat` 而不是 `stat`**，符号链接给的是链接目标字符串本身；
- **顺序**：符号链接 → 非普通文件 → 体积 → 二进制（NUL）→ 图片（扩展名）→ 行数；
- **5MB 与 50,000 行两道闸**复用 `worktree.ts` 导出的 `MAX_BYTES` / `MAX_LINES`，**禁另写字面量**；行数在 Buffer 上数，空文件 0 行、末尾换行不另算。

**复用阈值还不够，分类链本身也必须只有一份**：两边各写一遍时，行数口径差了一——正好 50,000 行的文件在 diff 视图能看、在文件视图说太大。

### 仓库边界是两道，缺一道就是一个路径穿越

路径来自 URL query。凡是**真的要落到磁盘上**的路径（未跟踪文件的补丁、只读读文件、目录树），两道都要过：

1. **字面量那道**：拒绝绝对路径、含 `\0` 的路径，以及 `relative(root, abs)` 走出去的。
2. **`realpath` 那道**：中间段全部展开成真实路径，再比一次。

**两道在同一个入口 `resolveInRepo` 里，用途由参数说明、不分叉成几个函数**——分叉时挑错哪个不报错。`follow` 决定最后一段跟不跟随：读文件不跟（链接本身就是要展示的），列目录要跟（`readdir` 本来就跟）。它还**回一份归一化的仓库相对路径**，目录树拿它同时做 pathspec、前缀匹配与 `TreePayload.path`，免得外面补拦不完的 `endsWith('/')` 特判。

**只有第一道时，`lstat` 的保护是假的——它只管最后一段**：`linkdir -> ../outside` 时 `linkdir/secret.txt` 字面上在仓库内，`readFile` 却顺着中间段走出去。挡的是**穿越**而不是符号链接本身：`?path=linkdir` 照常回一个 `symlink`。
