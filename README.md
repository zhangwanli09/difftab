<h1 align="center">
  <img src="assets/mark.svg" width="40" align="top" alt="">
  difftab
</h1>

<p align="center"><strong>See what your AI coding agent changed — in one browser tab.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/difftab"><img src="https://img.shields.io/npm/v/difftab" alt="npm"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/node/v/difftab" alt="node"></a>
  <a href="#security"><img src="https://img.shields.io/badge/dependencies-0-brightgreen" alt="dependencies"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/difftab" alt="license"></a>
</p>

<p align="center">
  <a href="https://difftab.vercel.app/">Website</a> ·
  <a href="#installation">Install</a> ·
  <a href="#usage">Usage</a> ·
  <a href="#features">Features</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="README.zh-CN.md">中文文档</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/zhangwanli09/difftab/main/assets/screenshot-dark.png">
    <img src="assets/screenshot-light.png" alt="difftab showing an agent's uncommitted changes as a side-by-side diff, with the change list, history and branch status in the sidebar">
  </picture>
</p>

difftab shows your Git working tree in a read-only local browser tab and refreshes as files change.
It works with any agent that writes to the working tree, with no integration required.

## Installation

Requires **Node.js 22+ and Git 2.11+** on macOS, Windows or Linux. The npm package has zero runtime dependencies.

```bash
npm i -g difftab
```

To try it once, run `npx difftab` inside your repository. The first download may take a few seconds.

## Usage

```bash
cd /path/to/your/repo
difftab
```

Your default browser opens the repository. Pass one or more directories to choose what to review. For example, `difftab frontend backend` opens both workspaces in one tab with shared search and split editors. Running the command with the same set of workspaces in any order reuses the instance.
After the last tab closes, the process exits after 45 idle seconds by default.

| Option | What it does |
|---|---|
| `--no-open` | Print the URL instead of opening a browser |
| `-v`, `--version` | Print the version and exit |
| `-h`, `--help` | Print help and exit |

## Features

- **Changes** groups conflicts, staged changes and working tree changes. Click a file to preview it, double-click to pin it, or choose `Open Changes` to read all patches in one tab.
- **Diff** switches between side-by-side and inline layouts as the panel resizes. Wrap long lines, expand context, hide whitespace changes or compare images.
- **Files and Search** let you browse the tree, follow file links in Markdown previews and search text. Use `⌘P` / `Ctrl+P` to open a file, `⇧⌘F` / `Ctrl+Shift+F` to search and `⌘\` / `Ctrl+\` to split the editor.
- **History** lets you expand commits to inspect patches. Branch status shows ahead and behind counts, detached HEAD and ongoing merges or rebases. Upstream data reflects the last fetch.

## Security

difftab only reads your repository. CI checks Git commands against an allowlist using `GIT_TRACE` and compares `.git` snapshots before and after each test flow. See the [read-only checks](docs/design/build.md#只读性的验证方式).

The server listens only on `127.0.0.1`. No accounts, code uploads or telemetry. It checks `Host`, `Origin` and a session token, and restricts page resources with a Content Security Policy. **Keep the terminal URL private.** It contains the session token.

## FAQ

**Why does a file show the same patch in two groups?** The groups reflect Git status. Both show the working tree compared with `HEAD`. If you stage a change and then restore the working copy to its original contents, the patch can be empty.

**Where did the changes go after my agent committed them?** Find the commit in `History` and choose `Open Changes` to read the full patch.

**What does Polling mean?** On some Linux setups or when native watching fails, difftab compares Git status about every 1.5 seconds. Further edits can leave the same status record. Reload the page if the view falls behind.

## Non-goals

Repository writes, code editing, accounts, cloud sync and multi-user review are [out of scope](docs/spec.md#明确不做non-goals).

## Contributing

See the [contributor guide](CONTRIBUTING.md), [maintenance guide](docs/README.md) and [changelog](CHANGELOG.md).

## License

[MIT](LICENSE)
