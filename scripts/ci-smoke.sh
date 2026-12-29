#!/usr/bin/env bash
set -eo pipefail

files=(test/smoke/*.test.js)
for required in readonly.test.js readonly-git-dir.test.js; do
  printf '%s\n' "${files[@]}" | grep -Fx "test/smoke/$required" || {
    echo "FAIL read-only gate test/smoke/$required missing from the expanded list"
    exit 1
  }
done
node --test "${files[@]}"
node scripts/bench-startup.mjs
