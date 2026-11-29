// Decides whether a pull request builds test installers. Tests always run; packaging is opt-in.
import { execFileSync } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const LABEL = 'build-package';
const NATIVE = 'desktop/token-usage-tauri/src-tauri/';
const bump = /^[+-]\s*"?version"?\s*[:=]\s*"\d+\.\d+\.\d+",?$/;

// A release bump rewrites exactly one version line per manifest; anything else is a real change.
export function versionOnly(diff) {
  const changed = diff.split('\n').filter(line => /^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line));
  return changed.length === 2 && changed.every(line => bump.test(line.trimEnd()));
}

export function packageReason({ labels, files, diff }) {
  if (labels.includes(LABEL)) return `PR 带有 ${LABEL} 标签`;
  const native = files.find(file => file.startsWith(NATIVE) && !versionOnly(diff(file)));
  return native ? `改动了原生代码 ${native.slice(NATIVE.length)}` : '';
}

async function run() {
  // The checkout is the pull request's merge commit, so its first parent is the base branch.
  const git = (...argv) => execFileSync('git', argv, { encoding: 'utf8' });
  const reason = packageReason({
    labels: JSON.parse(process.env.PR_LABELS || '[]'),
    files: git('diff', '--name-only', 'HEAD^1', 'HEAD').split('\n').filter(Boolean),
    diff: file => git('diff', '-U0', 'HEAD^1', 'HEAD', '--', file),
  });
  console.log(reason ? `构建测试安装包：${reason}` : `不构建测试安装包；加 ${LABEL} 标签可构建`);
  await appendFile(process.env.GITHUB_OUTPUT, `package=${Boolean(reason)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
