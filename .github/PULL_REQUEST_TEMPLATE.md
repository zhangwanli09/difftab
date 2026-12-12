<!--
See CONTRIBUTING.md for the development setup, required checks and PR title format.
-->

## What this changes

<!-- One or two sentences. Link the issue if there is one. -->

## Why

<!-- What was wrong, or what could not be done before. -->

## Checklist

- [ ] `pnpm lint`, `pnpm typecheck` and `pnpm test` pass
- [ ] `pnpm build` then `pnpm test:smoke` passes (smoke runs against `dist/`, so a stale
      build fails in misleading ways)
- [ ] Behaviour changes are reflected in `docs/` first
- [ ] Every new unit test matches its Vitest project's `include` pattern
- [ ] If this adds a gate or assertion, it was made to fail once, on purpose, to prove it
      is wired up
