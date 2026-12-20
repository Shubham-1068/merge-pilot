import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PullRequest } from '../../domain/model.js';
import type { RepoRef } from '../../ports/index.js';

const execFileAsync = promisify(execFile);

export interface PullRequestRebasePort {
  getPullRequest(repo: RepoRef, number: number): Promise<PullRequest>;
  getInstallationToken(repo: RepoRef): Promise<string>;
}

export type GitCommandRunner = (args: string[], cwd: string, env: NodeJS.ProcessEnv) => Promise<void>;

export class GitHubBranchRebaser {
  constructor(
    private readonly github: PullRequestRebasePort,
    private readonly runGit: GitCommandRunner = runGitCommand,
  ) {}

  async rebase(repo: RepoRef, number: number, expectedHeadSha: string): Promise<void> {
    const pullRequest = await this.github.getPullRequest(repo, number);
    if (pullRequest.state !== 'open') {
      throw Object.assign(new Error('Only open pull requests can be rebased.'), { statusCode: 409 });
    }
    if (pullRequest.fork || !pullRequest.headBranch || !pullRequest.baseBranch) {
      throw Object.assign(new Error('Rebasing is supported only for pull requests with branches in the installed repository.'), { statusCode: 422 });
    }
    if (pullRequest.headSha !== expectedHeadSha) {
      throw Object.assign(new Error('The pull request head changed. Reload it before rebasing.'), { statusCode: 409 });
    }
    if (pullRequest.headBranch === pullRequest.baseBranch) {
      throw Object.assign(new Error('The pull request head and base branches must be different.'), { statusCode: 422 });
    }

    const token = await this.github.getInstallationToken(repo);
    const workspace = await mkdtemp(path.join(tmpdir(), 'mergepilot-pr-rebase-'));
    const askPassPath = path.join(workspace, 'askpass.cjs');
    const environment: NodeJS.ProcessEnv = {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      ...(process.env.WINDIR ? { WINDIR: process.env.WINDIR } : {}),
      ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
      ...(process.env.USERPROFILE ? { USERPROFILE: process.env.USERPROFILE } : {}),
      ...(process.env.TMP ? { TMP: process.env.TMP } : {}),
      ...(process.env.TEMP ? { TEMP: process.env.TEMP } : {}),
      GIT_ASKPASS: `"${process.execPath}" "${askPassPath}"`,
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: path.join(workspace, 'gitconfig'),
      GITHUB_APP_TOKEN: token,
    };

    try {
      await writeFile(askPassPath, [
        'const prompt = process.argv[process.argv.length - 1] || "";',
        'process.stdout.write(prompt.toLowerCase().includes("username") ? "x-access-token" : (process.env.GITHUB_APP_TOKEN || ""));',
        '',
      ].join('\n'), { encoding: 'utf8', flag: 'wx' });
      await this.runGit(['init', '--quiet'], workspace, environment);
      await this.runGit(['config', 'credential.helper', ''], workspace, environment);
      await this.runGit(['config', 'user.name', 'Merge Pilot'], workspace, environment);
      await this.runGit(['config', 'user.email', 'merge-pilot@users.noreply.github.com'], workspace, environment);
      await this.runGit(['check-ref-format', '--branch', pullRequest.headBranch], workspace, environment);
      await this.runGit(['check-ref-format', '--branch', pullRequest.baseBranch], workspace, environment);
      await this.runGit(['remote', 'add', 'origin', `https://github.com/${repo.owner}/${repo.name}.git`], workspace, environment);
      await this.runGit([
        'fetch', '--no-tags', '--filter=blob:none', 'origin',
        `+refs/heads/${pullRequest.headBranch}:refs/remotes/origin/mergepilot-head`,
        `+refs/heads/${pullRequest.baseBranch}:refs/remotes/origin/mergepilot-base`,
      ], workspace, environment);
      await this.runGit(['checkout', '--quiet', '--detach', 'refs/remotes/origin/mergepilot-head'], workspace, environment);
      await this.runGit(['rebase', 'refs/remotes/origin/mergepilot-base'], workspace, environment);
      await this.runGit([
        'push',
        `--force-with-lease=refs/heads/${pullRequest.headBranch}:${expectedHeadSha}`,
        'origin',
        `HEAD:refs/heads/${pullRequest.headBranch}`,
      ], workspace, environment);
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  }
}

async function runGitCommand(args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<void> {
  try {
    await execFileAsync('git', args, { cwd, env, windowsHide: true, timeout: 5 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stderr?: string; stdout?: string };
    const details = failure.stderr?.trim() || failure.stdout?.trim() || failure.message;
    const statusCode = args[0] === 'rebase' || args[0] === 'push' ? 409 : 502;
    throw Object.assign(new Error(`Git ${args[0]} failed: ${details}`), { statusCode });
  }
}
