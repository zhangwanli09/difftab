# Contributing to difftab

Requirements and design live in [`docs/`](docs/README.md) and are written in Chinese.
**Update the requirements there before changing the code.**

## Before you open a pull request

- Read the [Non-goals](docs/spec.md#明确不做non-goals) before adding a feature.
- Read every design document that matches your change in the [routing table](AGENTS.md#改动前必读).
- Open an issue first for anything beyond a bug fix. It saves you writing code against a
  design decision that was already made and written down.

## The read-only promise is not negotiable

difftab only reads the repositories it inspects. Pull requests that add a repository
write operation will be declined. Development uses normal Git workflows in the difftab
checkout. The [Git design](docs/design/git.md) covers product calls, and the
[read-only checks](docs/design/build.md#只读性的验证方式) cover how CI verifies them.

## Setting up

```bash
pnpm install --frozen-lockfile   # pnpm version is pinned by packageManager
pnpm build
```

From the git repository you want to inspect, run the built CLI:

```bash
node /path/to/difftab/bin/difftab.js   # --no-open just prints the URL
```

For frontend work, start both processes from the difftab checkout root. Vite reads
the running backend's port and token at startup, so start the backend first and
restart Vite whenever the backend restarts.

```bash
node bin/difftab.js --no-open   # terminal A
pnpm dev                        # terminal B
```

The backend exits 45 seconds after the last client disconnects. If that is too fast while
you are working, raise `DIFFTAB_IDLE_MS`.

`npx difftab` inside this repository does **not** fetch the published package: npm sees that
the local `package.json` is itself `difftab`, links the working tree, and runs your `dist/`
(so `pnpm build` first). To exercise the published one, run it from another directory.

## Gates

Run the source checks, then build before running the smoke tests against `dist/`.

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:smoke
```

The [gate reference](docs/gates.md#门禁--它挡住哪条静默故障) lists the full set of checks,
what each catches, and where CI runs it.

## Commits and pull requests

English, [Conventional Commits](https://www.conventionalcommits.org/):
`<type>(<scope>): <description>`, where type is one of `feat` / `fix` / `docs` /
`refactor` / `perf` / `test` / `build` / `ci` / `chore`, with `!` for breaking changes.

Imperative mood, subject with no trailing period, body wrapped at 72 and covering what
and why rather than how.

`main` takes squash merges only, so **a pull request lands as one commit**. One pull
request does one thing — don't mix a refactor into a feature change. Two consequences:

- **The PR title follows the same format.** It becomes the subject of the commit on
  `main`, which release-please uses for [versioning and release notes](RELEASING.md#how-a-release-happens).
- **Branch commit messages end up in `main` too.** They are concatenated into the body of
  the squashed commit, so a `wip` or `address review` stays in the history unless it is
  tidied up at merge time.

## Reporting bugs

Please include your OS, `node --version`, `git --version`, and the difftab version.
If it involves auto-refresh, say whether the page showed the "Polling" badge: the watcher
runs in one of three tiers picked from your Node version and platform, and they behave
differently by design.

## License

By contributing you agree that your contributions are licensed under the MIT License.
