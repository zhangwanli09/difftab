import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { removeDir, startDifftab, waitUntil } from '../test/smoke/helpers.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
const TARBALL = `${manifest.name}-${manifest.version}.tgz`;

class CheckFailed extends Error {}
function fail(message) {
  throw new CheckFailed(message);
}

function run(commandLine, options = {}) {
  const r = spawnSync(commandLine, { encoding: 'utf8', shell: true, ...options });
  if (r.error) fail(`${commandLine} 起不来：${r.error.message}`);
  return r;
}

const q = (path) => `"${path}"`;

function entriesOf(dir) {
  try {
    return readdirSync(dir).filter((name) => name !== '.package-lock.json');
  } catch {
    return [];
  }
}

const workdir = mkdtempSync(join(tmpdir(), 'difftab-globalinstall-'));
let installed = false;

try {
  if (!existsSync(join(REPO_ROOT, 'dist'))) {
    fail('dist/ 不存在——CI 里应先下载 artifact，本机先 pnpm build');
  }

  const rootQuery = run('npm root -g');
  if (rootQuery.status !== 0) fail(`npm root -g 失败：${rootQuery.stderr}`);
  const globalRoot = rootQuery.stdout.trim();
  const before = entriesOf(globalRoot);
  if (before.includes(manifest.name)) {
    fail(`全局已经装着 ${manifest.name}——先 npm rm -g 再跑，否则「多出了什么」无从判断`);
  }

  console.log('# npm pack');
  const packed = run(`npm pack --ignore-scripts --pack-destination ${q(workdir)}`, {
    cwd: REPO_ROOT,
  });
  if (packed.status !== 0) fail(`npm pack 失败：${packed.stderr}`);
  const tarball = join(workdir, TARBALL);
  if (!existsSync(tarball)) fail(`没打出 ${TARBALL}(${packed.stdout} ${packed.stderr})`);

  console.log('# npm i -g');
  const install = run(`npm i -g ${q(tarball)} --ignore-scripts`);
  if (install.status !== 0) fail(`npm i -g 失败：${install.stdout}\n${install.stderr}`);
  installed = true;

  const added = entriesOf(globalRoot).filter((name) => !before.includes(name));
  if (added.length !== 1 || added[0] !== manifest.name) {
    fail(`全局目录多出了 ${JSON.stringify(added)}，期望只有 ["${manifest.name}"]`);
  }
  if (existsSync(join(globalRoot, manifest.name, 'node_modules'))) {
    fail(`${manifest.name}/node_modules 存在——装进来了传递依赖`);
  }

  console.log('# difftab --version');
  const version = run(`${manifest.name} --version`);
  if (version.status !== 0) fail(`--version 以 ${version.status} 退出：${version.stderr}`);
  if (!version.stdout.includes(manifest.version)) {
    fail(`--version 没打印 ${manifest.version}，实际是 ${JSON.stringify(version.stdout)}`);
  }

  const repo = join(workdir, 'repo');
  mkdirSync(repo);
  for (const args of ['init --quiet', 'config user.email ci@example.com', 'config user.name ci']) {
    const r = run(`git ${args}`, { cwd: repo });
    if (r.status !== 0) fail(`git ${args} 失败：${r.stderr}`);
  }

  console.log('# 在一个真仓库里跑起来');
  const server = await startDifftab({
    cwd: repo,
    command: manifest.name,
    args: [],
    shell: true,
    env: { DIFFTAB_IDLE_MS: '1000' },
  });

  await waitUntil(() => server.child.exitCode !== null, 30_000, '全局装的那个 difftab 自行退出');
  if (server.child.exitCode !== 0) {
    fail(`空闲退出的退出码是 ${server.child.exitCode}，期望 0。stderr=${server.stderr}`);
  }

  console.log(`PASS 全局安装可用(${process.platform} · Node ${process.versions.node})`);
} catch (cause) {
  console.error(cause instanceof CheckFailed ? `FAIL ${cause.message}` : cause);
  process.exitCode = 1;
} finally {
  try {
    if (installed) run(`npm rm -g ${manifest.name}`);
  } catch (cause) {
    console.error(`# 卸载没成功（不影响上面的结论）：${cause.message}`);
  }
  removeDir(workdir);
}
