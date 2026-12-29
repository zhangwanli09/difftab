import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const docs = new Set([
  'AGENTS.md',
  'CLAUDE.md',
  'CONTRIBUTING.md',
  'RELEASING.md',
  'CHANGELOG.md',
  '.github/PULL_REQUEST_TEMPLATE.md',
]);

export function plan(mode, paths, basePassed) {
  let product = !['pull_request', 'push'].includes(mode) || !paths.length;
  let site = false;
  let pack = false;
  for (const path of paths) {
    if (docs.has(path) || (path.startsWith('docs/') && path.endsWith('.md'))) continue;
    if (['README.md', 'README.zh-CN.md', 'LICENSE'].includes(path)) pack = true;
    else if (path.startsWith('site/') || path.startsWith('assets/') || path === 'vercel.json')
      site = true;
    else product = true;
  }

  if (mode === 'push' && !product && !basePassed()) product = true;

  const matrix = [
    { os: 'ubuntu-latest', node: '22.0.x' },
    { os: 'ubuntu-latest', node: '26' },
    { os: 'windows-latest', node: '22.0.x' },
  ];
  if (mode !== 'pull_request') {
    matrix.push({ os: 'windows-latest', node: '26' }, { os: 'macos-latest', node: '22.0.x' });
  }
  return { product, pack: product || pack, site: product || site, matrix };
}

function previousRunPassed(base) {
  const endpoint = `repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/release.yml/runs`;
  const query = `branch=main&event=push&head_sha=${base}&status=success&per_page=1`;
  try {
    const result = execFileSync(
      'gh',
      ['api', `${endpoint}?${query}`, '--jq', '.workflow_runs[0].head_sha'],
      {
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    return result.trim() === base;
  } catch {
    console.warn('Cannot verify the previous run. Running all product checks.');
    return false;
  }
}

function changedPaths(base) {
  if (!base || !/^[a-f0-9]{40}$/.test(base)) return [];
  try {
    const names = execFileSync(
      'git',
      ['diff', '--no-renames', '--name-only', '-z', base, 'HEAD', '--'],
      { encoding: 'utf8' },
    );
    return names.split('\0').filter(Boolean);
  } catch {
    console.warn('Cannot compare commits. Running all product checks.');
    return [];
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { MODE, BASE, GITHUB_OUTPUT } = process.env;
  const checks = plan(MODE, changedPaths(BASE), () => previousRunPassed(BASE));
  console.log(checks);
  for (const [key, value] of Object.entries(checks)) {
    appendFileSync(GITHUB_OUTPUT, `${key}=${JSON.stringify(value)}\n`);
  }
}
