import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findCiPull, reportPullRequest } from './report-pr.mjs';

const sha = 'a'.repeat(40);
const run = {
  id: 101, run_attempt: 1, event: 'pull_request', conclusion: 'failure', head_sha: sha,
  head_branch: 'fix/chart', head_repository: { id: 12, owner: { login: 'contributor' } },
  pull_requests: [],
};

test('links fork CI only when the repository, branch, and commit match', async () => {
  const ref = { ref: run.head_branch, sha, repo: { id: 12 } };
  const candidate = { number: 7, base: { repo: { id: 5 } }, head: ref };
  const api = async path => {
    assert.equal(path, '/pulls?state=all&head=contributor%3Afix%2Fchart&per_page=100');
    return [
      { ...candidate, number: 8, head: { ...ref, repo: { id: 13 } } },
      { ...candidate, number: 9, head: { ...ref, sha: 'b'.repeat(40) } },
      candidate,
    ];
  };
  assert.equal(await findCiPull(api, run, 5), 7);
  assert.equal(await findCiPull(api, run, 6), undefined);
  assert.equal(await findCiPull(api, { ...run, pull_requests: [candidate] }, 5), 7);
});

test('reruns create new timestamped comments and duplicate events leave history intact', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-pr-report-'));
  const summary = join(directory, 'summary');
  const env = {
    GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'org/client',
    GITHUB_STEP_SUMMARY: summary,
  };
  const comments = [];
  const api = async (path, method = 'GET', payload) => {
    if (path.includes('/jobs')) {
      return { jobs: [{
        name: 'verify (macos-15)', html_url: 'https://github.com/org/client/actions/runs/101/job/1',
        conclusion: 'failure', steps: [{ name: '构建测试安装包', conclusion: 'failure' }],
      }] };
    }
    if (path.includes('/artifacts?')) return { artifacts: [] };
    if (method === 'GET') return comments;
    assert.equal(method, 'POST');
    assert.equal(path, '/issues/7/comments');
    comments.push({ user: { type: 'Bot', login: 'github-actions[bot]' }, body: payload.body });
  };

  try {
    for (const attempt of [1, 1, 2]) {
      await reportPullRequest(api, env, {
        repository: { id: 5 },
        workflow_run: { ...run, run_attempt: attempt, pull_requests: [{ number: 7, base: { repo: { id: 5 } } }] },
      });
    }
    assert.deepEqual(comments.map(comment => comment.body.split('\n')[0]), [
      '<!-- desktop-ci-run:101:1 -->', '<!-- desktop-ci-run:101:2 -->',
    ]);
    assert.match(comments[0].body, /失败 \| 失败 \| PR 阶段未触发/);
    assert.match(await readFile(summary, 'utf8'), /runs\/101\/attempts\/2/);
  } finally {
    await rm(directory, { recursive: true });
  }
});

test('a passed check without installers says how to request them', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-pr-report-'));
  const env = { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'org/client', GITHUB_STEP_SUMMARY: join(directory, 'summary') };
  const api = async path => path.includes('/jobs') ? { jobs: [{
    name: 'verify (windows-latest)', html_url: 'https://github.com/org/client/actions/runs/101/job/2',
    conclusion: 'success', steps: [{ name: '构建测试安装包', conclusion: 'skipped' }],
  }, {
    name: 'verify (ubuntu-24.04)', html_url: 'https://github.com/org/client/actions/runs/101/job/3',
    conclusion: 'success', steps: [{ name: '构建测试安装包', conclusion: 'skipped' }],
  }] } : path.includes('/artifacts?') ? { artifacts: [] } : [];
  try {
    await reportPullRequest(api, env, {
      repository: { id: 5 },
      workflow_run: { ...run, conclusion: 'success', pull_requests: [{ number: 7, base: { repo: { id: 5 } } }] },
    });
    const summary = await readFile(env.GITHUB_STEP_SUMMARY, 'utf8');
    assert.match(summary, /Windows x64.*通过 \| 未构建，加 `build-package` 标签可构建 \| PR 阶段未触发/);
    assert.match(summary, /Linux x64.*通过 \| 未构建，加 `build-package` 标签可构建 \| PR 阶段未触发/);
  } finally {
    await rm(directory, { recursive: true });
  }
});

test('release report joins each platform build with the shared publish job', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-release-report-'));
  const env = {
    GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'org/client', GITHUB_SHA: sha,
    GITHUB_RUN_ID: '202', GITHUB_RUN_ATTEMPT: '2', GITHUB_STEP_SUMMARY: join(directory, 'summary'),
    RELEASE_VERSION: '0.5.22',
  };
  const build = (name, conclusion) => ({
    name, html_url: 'https://github.com/org/client/actions/runs/202/job/1', conclusion,
    steps: [{ name: '构建并签名安装包', conclusion }],
  });
  const report = async publish => {
    await reportPullRequest(async path => path.includes('/jobs') ? { jobs: [
      build('build (macos-15, macos, arm64)', 'success'), build('build (windows-latest, windows, x64)', publish ? 'success' : 'failure'),
      build('build (ubuntu-24.04, linux, x64)', publish ? 'success' : 'failure'),
      publish ?? { name: 'publish', conclusion: 'skipped', steps: [] },
    ] } : [], env);
    return (await readFile(env.GITHUB_STEP_SUMMARY, 'utf8')).split('### ').pop();
  };
  try {
    const partial = await report({ name: 'publish', conclusion: 'failure', steps: [
      { name: '上传私有 COS 并校验', conclusion: 'success' }, { name: '发布官网下载', conclusion: 'failure' },
      { name: '发布应用内更新', conclusion: 'skipped' }, { name: '创建 GitHub Release', conclusion: 'skipped' },
    ] });
    assert.equal(partial.match(/通过 \| 通过 \| 失败 \| 未运行 \| 未运行 \|/g).length, 3);
    const unbuilt = await report();
    assert.match(unbuilt, /Mac ARM64.*通过 \| 未运行 \| 未运行 \| 未运行 \| 未运行 \|/);
    assert.match(unbuilt, /Windows x64.*失败 \| 未运行 \| 未运行 \| 未运行 \| 未运行 \|/);
    assert.match(unbuilt, /Linux x64.*失败 \| 未运行 \| 未运行 \| 未运行 \| 未运行 \|/);
  } finally {
    await rm(directory, { recursive: true });
  }
});
