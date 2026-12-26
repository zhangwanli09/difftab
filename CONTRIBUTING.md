# Contributing to difftab

## Before you open a pull request

1. For changes beyond a bug fix, open an issue first. Check the [product scope](docs/spec.md#明确不做non-goals) before proposing a feature.
2. Read the matching [design documents](AGENTS.md#改动前必读). Update [requirements and design](docs/README.md) before implementing a behavior change.
3. Write user-facing text in English. Use Chinese for internal documentation, test names and code comments.

## The read-only promise is not negotiable

difftab only reads the repositories it inspects. Pull requests that add a repository
write operation will be declined. Development uses normal Git workflows in the difftab
checkout. The [Git design](docs/design/git.md) covers product calls, and the
[read-only checks](docs/design/build.md#只读性的验证方式) cover how CI verifies them.

## Setting up

Use Git and the Node version in the [CI build job](.github/workflows/ci.yml).
Build tools require a newer Node than the published CLI. Use the pnpm version
in [packageManager](package.json).

```bash
pnpm install --frozen-lockfile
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

To test the published package, follow the [release checks](RELEASING.md#after-publishing).
Inside this checkout, `npx difftab` can run the local build.

## Gates

Run the source checks, then build before running the smoke tests against `dist/`.

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:smoke
```

The [gate reference](docs/gates.md#按改动选择检查) lists the full set of checks,
what each catches, and where CI runs it.

## Commits and pull requests

Use English [Conventional Commits](https://www.conventionalcommits.org/) for both commit subjects and PR titles.

```text
<type>(<scope>): <description>
```

- Choose `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci` or `chore`. Add `!` before the colon for breaking changes.
- Use the imperative mood and omit the final period. Wrap the body at 72 columns and explain what changed and why.
- Keep each PR focused on one change. Squash merges use the PR title for [versioning and release notes](RELEASING.md#versioning). Review the combined commit body for temporary messages before merging.

## Reporting bugs

Use the [bug report form](https://github.com/zhangwanli09/difftab/issues/new?template=bug_report.yml).
Include a minimal reproduction and redact session URLs and private repository data.

## License

By contributing you agree that your contributions are licensed under the MIT License.
