# Releasing difftab

[release-please](https://github.com/googleapis/release-please) manages versions, the changelog, tags and GitHub Releases. Only [the release workflow](.github/workflows/release.yml) publishes to npm.

## How a release happens

1. Pushes to `main` update the release PR when there are releasable changes. The workflow checks the pushed commit even if release-please fails. When the release targets an earlier commit, the two commits get separate checks. Review the version in `package.json` and `.release-please-manifest.json` and the generated `CHANGELOG.md` entry against the merged PR titles.
2. Merge the release PR when ready to ship. Confirm the `vX.Y.Z` tag and GitHub Release point to the intended commit.
3. Watch `gates` run [CI](.github/workflows/ci.yml) on that SHA. The bot-created PR may have no checks because it uses `GITHUB_TOKEN`.
4. After `CI Passed` succeeds for the release SHA, `publish` checks out the same SHA and runs `npm publish` with OIDC. Publishing is serialized independently of ordinary CI. Complete the [registry checks](#after-publishing).

## Versioning

Under the [0.x configuration](release-please-config.json), fixes and performance improvements bump the patch version. Features and breaking changes bump the minor version. Mark breaking changes with `!` or a `BREAKING CHANGE:` footer. To request a specific version, include a footer such as `Release-As: 0.7.0` in a commit on `main`.

Before 1.0.0, confirm that all [gates](docs/gates.md) pass and [desktop checks](docs/gates.md#桌面验收) are complete on all three platforms.

## One-time setup

- npmjs.com → `difftab` → Settings → Trusted Publisher: GitHub Actions, repository
  `zhangwanli09/difftab`, workflow `release.yml`.
- GitHub → Settings → Actions → General: enable "Allow GitHub Actions to create and approve
  pull requests", or release-please cannot open its PR.

## When something fails

| Symptom | Action |
|---|---|
| No release PR | Check the merged subjects, the release-please job and the [Actions setting](#one-time-setup). |
| Tag exists but `gates` or `publish` failed | Check the registry first. If unpublished, fix the runner or publisher configuration and run `gh run rerun <run-id> --failed`. Later pushes do not retry this release. |
| The tagged code is broken | Merge a fix and release a new version. |
| Publish succeeded but the registry still shows the old version | Wait a few minutes and query again. Avoid republishing. |

## After publishing

- [ ] `npm view difftab version` shows the new version.
- [ ] In some other git repository, `npx difftab@<version> --no-open` prints a URL and exits
      on its own once idle.
- [ ] Check the [dark screenshot on npm](docs/gates.md#桌面验收) while that item is pending.

Run the package check outside this checkout because npm can resolve the local difftab binary here.
