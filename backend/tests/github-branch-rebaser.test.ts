import { describe, expect, it, vi } from 'vitest';
import { GitHubBranchRebaser, type GitCommandRunner } from '../src/adapters/github/branch-rebaser.js';
import type { PullRequest } from '../src/domain/model.js';
import type { RepoRef } from '../src/ports/index.js';

const repo: RepoRef = {
  id: 'repo-1',
  owner: 'octocat',
  name: 'hello-world',
  installationId: 42,
  defaultBranch: 'main',
  paused: false,
};

const pullRequest: PullRequest = {
  id: 'pr-17',
  repoId: repo.id,
  number: 17,
  headSha: 'a'.repeat(40),
  baseSha: 'b'.repeat(40),
  headBranch: 'feature/example',
  baseBranch: 'main',
  author: 'octocat',
  title: 'Example',
  state: 'open',
  draft: false,
  fork: false,
  changedFiles: [],
  additions: 0,
  deletions: 0,
  ciStatus: 'unknown',
  mergeableState: 'clean',
  status: 'RECEIVED',
};

function createGitHub(pr = pullRequest) {
  return {
    getPullRequest: vi.fn(async () => pr),
    getInstallationToken: vi.fn(async () => 'test-installation-token'),
  };
}

describe('GitHubBranchRebaser', () => {
  it('rebases and pushes only with a lease pinned to the expected head SHA', async () => {
    const github = createGitHub();
    const commands: string[][] = [];
    const environments: NodeJS.ProcessEnv[] = [];
    const runGit: GitCommandRunner = async (args, _cwd, env) => {
      commands.push(args);
      environments.push(env);
    };
    const rebaser = new GitHubBranchRebaser(github, runGit);

    await rebaser.rebase(repo, pullRequest.number, pullRequest.headSha);

    const push = commands.find((args) => args[0] === 'push');
    expect(push).toContain(`--force-with-lease=refs/heads/${pullRequest.headBranch}:${pullRequest.headSha}`);
    expect(commands.find((args) => args[0] === 'rebase')).toEqual(['rebase', 'refs/remotes/origin/mergepilot-base']);
    expect(commands.flat().join(' ')).not.toContain('test-installation-token');
    expect(environments[0]?.GIT_ASKPASS).toContain('askpass.cjs');
    expect(environments[0]?.GITHUB_APP_TOKEN).toBe('test-installation-token');
    expect(environments[0]?.GIT_CONFIG_GLOBAL).toContain('gitconfig');
  });

  it('rejects a stale head before obtaining credentials or running Git', async () => {
    const github = createGitHub();
    const runGit = vi.fn<GitCommandRunner>();
    const rebaser = new GitHubBranchRebaser(github, runGit);

    await expect(rebaser.rebase(repo, pullRequest.number, 'c'.repeat(40)))
      .rejects.toMatchObject({ statusCode: 409 });

    expect(github.getInstallationToken).not.toHaveBeenCalled();
    expect(runGit).not.toHaveBeenCalled();
  });

  it('rejects fork pull requests without running Git', async () => {
    const github = createGitHub({ ...pullRequest, fork: true });
    const runGit = vi.fn<GitCommandRunner>();
    const rebaser = new GitHubBranchRebaser(github, runGit);

    await expect(rebaser.rebase(repo, pullRequest.number, pullRequest.headSha))
      .rejects.toMatchObject({ statusCode: 422 });

    expect(github.getInstallationToken).not.toHaveBeenCalled();
    expect(runGit).not.toHaveBeenCalled();
  });

  it('stops without pushing when rebasing has conflicts', async () => {
    const github = createGitHub();
    const commands: string[][] = [];
    const runGit: GitCommandRunner = async (args) => {
      commands.push(args);
      if (args[0] === 'rebase') {
        throw Object.assign(new Error('CONFLICT (content): merge conflict'), { statusCode: 409 });
      }
    };
    const rebaser = new GitHubBranchRebaser(github, runGit);

    await expect(rebaser.rebase(repo, pullRequest.number, pullRequest.headSha))
      .rejects.toMatchObject({ statusCode: 409 });

    expect(commands.some((args) => args[0] === 'push')).toBe(false);
  });
});
