<h1 align="center">
  <img src="assets/mark.svg" width="40" align="top" alt="">
  difftab
</h1>

<p align="center"><strong>一个浏览器标签页，看懂 AI 编码 Agent 改了哪些代码。</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/difftab"><img src="https://img.shields.io/npm/v/difftab" alt="npm"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/node/v/difftab" alt="node"></a>
  <a href="#安全"><img src="https://img.shields.io/badge/dependencies-0-brightgreen" alt="dependencies"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/difftab" alt="license"></a>
</p>

<p align="center">
  <a href="https://difftab.vercel.app/">官网</a> ·
  <a href="#安装">安装</a> ·
  <a href="#用法">用法</a> ·
  <a href="#特性">特性</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="README.md">English</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/zhangwanli09/difftab/main/assets/screenshot-dark.png">
    <img src="assets/screenshot-light.png" alt="difftab 以并排 diff 展示 agent 尚未提交的改动，左栏是变更列表、提交历史与分支状态">
  </picture>
</p>

difftab 在本地浏览器里只读展示 Git 工作区，随文件变化自动刷新。只要工具把改动写进工作区，就能用 difftab 查看，无需接入 Agent。

## 安装

支持 macOS、Windows 和 Linux。需要 **Node.js 22+ 和 Git 2.11+**，npm 包没有运行时依赖。

```bash
npm i -g difftab
```

也可以在仓库里运行 `npx difftab` 试用。首次下载可能需要几秒。

## 用法

```bash
cd /path/to/your/repo
difftab
```

默认浏览器会打开当前仓库。可指定一个或多个目录，例如 `difftab frontend backend` 在同一页面审阅两个工作区，支持跨工作区搜索和分屏。工作区集合相同时复用同一实例，顺序不限。最后一个标签页关闭后，进程默认空闲 45 秒退出。

| 选项 | 作用 |
|---|---|
| `--no-open` | 只打印 URL，不拉起浏览器 |
| `-v`, `--version` | 打印版本号并退出 |
| `-h`, `--help` | 打印帮助并退出 |

## 特性

- **Changes** 按冲突、已暂存和工作区改动分组。单击文件预览，双击固定。选择 `Open Changes` 连续查看所有改动。
- **Diff** 按面板宽度选择并排或逐行显示。可开启自动换行、展开上下文、隐藏空白差异，或对照图片。
- **Files 和 Search** 支持浏览文件树和搜索文本。点击 Markdown 预览中的文件链接即可打开仓库内的文件。用 `⌘P` / `Ctrl+P` 打开文件，`⇧⌘F` / `Ctrl+Shift+F` 搜索，`⌘\` / `Ctrl+\` 分屏。
- **History** 可展开提交查看补丁。分支状态显示领先、落后、游离 HEAD 和进行中的合并或变基。上游信息以上次 fetch 为准。

## 安全

difftab 只读仓库。CI 用 `GIT_TRACE` 检查 Git 调用白名单，并比较运行前后的 `.git` 快照。[只读验证](docs/design/build.md#只读性的验证方式)说明了覆盖范围。

服务只监听 `127.0.0.1`，无需账号，不上传代码或发送遥测。服务校验 `Host`、`Origin` 和会话令牌，并通过内容安全策略限制页面资源。**请勿分享终端打印的 URL**，其中包含会话令牌。

## 常见问题

**为什么两个分组里同一个文件的补丁相同？** 分组反映 Git 状态。两处都展示工作区相对 `HEAD` 的合计差异。暂存后又把工作区改回原样时，补丁可能为空。

**Agent 提交后去哪看改动？** 在 `History` 找到该提交，选择 `Open Changes` 查看整次提交。

**看到 Polling 怎么办？** 部分 Linux 环境或原生监听失败时，difftab 约每 1.5 秒比较一次 Git 状态。如果继续编辑同一文件而状态记录没变，页面可能没有刷新。手动刷新即可重新读取。

## 明确不做

[产品范围](docs/spec.md#明确不做non-goals)排除仓库写操作、代码编辑、账号、云同步和多人评审。

## 参与开发

参阅[贡献指南](CONTRIBUTING.md)、[维护指南](docs/README.md)和[更新日志](CHANGELOG.md)。

## 许可证

[MIT](LICENSE)
