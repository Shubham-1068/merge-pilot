import { describe, expect, it, vi } from 'vitest';
import { ExecuteMerge } from '../src/application/use-cases.js';
import { builtInConfig } from '../src/domain/rules.js';
import type { PullRequest } from '../src/domain/model.js';
import type { AuditRecord, ConfigPort, GitHubPort, NotifierPort, RepoPort, RepoRef } from '../src/ports/index.js';

const repo: RepoRef = {
  id: 'repo-1',
  owner: 'example',
  name: 'project',
  installationId: 10,
  defaultBranch: 'main',
  paused: false,
};

const pullRequest: PullRequest = {
  id: 'pr-1',
  repoId: repo.id,
  number: 7,
  headSha: 'head-1',
  baseSha: 'base-1',
  author: 'author',
  title: 'Docs update',
  state: 'open',
  draft: false,
  category: 'NON_FUNCTIONAL',
  changedFiles: [{ path: 'README.md', status: 'modified', additions: 1, deletions: 0 }],
  additions: 1,
  deletions: 0,
  ciStatus: 'green',
  mergeableState: 'clean',
  status: 'AUTO_MERGE_APPROVED',
};

function createHarness(
  liveAfterMerge: PullRequest,
  options: {
    pr?: Partial<PullRequest>;
    liveAtStart?: PullRequest;
    merge?: GitHubPort['merge'];
    config?: unknown;
    approvalCount?: number;
    ciStatus?: 'green' | 'failing' | 'pending' | 'unknown';
  } = {},
) {
  const audits: AuditRecord[] = [];
  const savedStatuses: string[] = [];
  const alerts: string[] = [];
  const storedPr = { ...pullRequest, ...options.pr };
  const repositories: RepoPort = {
    getPullRequest: async () => ({ ...storedPr }),
    savePullRequest: async pr => { savedStatuses.push(pr.status); },
    getRepo: async () => repo,
    saveAnalysis: async () => {},
    saveDecision: async () => {},
    saveMergePlan: async () => 'plan-1',
    createReviewItem: async () => {},
    invalidateStaleReviews: async () => {},
    countMergesLastHour: async () => 0,
    appendAudit: async audit => { audits.push(audit); },
    saveWebhook: async () => true,
  };
  const github: GitHubPort = {
    listPullRequests: async () => [],
    getPullRequest: vi.fn<GitHubPort['getPullRequest']>()
      .mockResolvedValueOnce({ ...(options.liveAtStart ?? storedPr) })
      .mockResolvedValueOnce({ ...liveAfterMerge }),
    listFiles: async () => pullRequest.changedFiles,
    getChecks: async () => options.ciStatus ?? 'green',
    getApprovalCount: async () => options.approvalCount ?? 1,
    branchProtectionSatisfied: async () => true,
    merge: options.merge ?? (async () => { throw new Error('connection lost'); }),
    updateBranch: async () => {},
    comment: async () => {},
    checkRun: async () => {},
  };
  const config: ConfigPort = {
    load: async () => options.config ?? ({
      ...builtInConfig,
      merge: { ...builtInConfig.merge, dryRun: false },
    }),
    validate: input => input,
  };
  const notifier: NotifierPort = {
    alert: async (_repo, type) => { alerts.push(type); },
  };
  return {
    executor: new ExecuteMerge(github, repositories, config, notifier, () => false),
    audits,
    savedStatuses,
    alerts,
  };
}

describe('merge execution recovery', () => {
  it('records success when GitHub merged but the merge response was lost', async () => {
    const { executor, audits, savedStatuses, alerts } = createHarness({
      ...pullRequest,
      state: 'closed',
      merged: true,
    });

    await expect(executor.execute(pullRequest.id, repo)).resolves.toBe('MERGED');

    expect(savedStatuses).toContain('MERGED');
    expect(audits.some(audit => audit.action === 'MERGE_FAILED')).toBe(false);
    expect(audits.some(audit => audit.action === 'MERGE_COMPLETED')).toBe(true);
    expect(alerts).toContain('MERGE_DONE');
  });

  it('routes an unconfirmed merge failure to human review', async () => {
    const { executor, audits, savedStatuses, alerts } = createHarness(pullRequest);

    await expect(executor.execute(pullRequest.id, repo)).resolves.toBe('REVIEW');

    expect(savedStatuses).toContain('AWAITING_REVIEW');
    expect(audits.some(audit => audit.action === 'MERGE_FAILED')).toBe(true);
    expect(alerts).toContain('MERGE_FAILURE');
  });

  it('only merges a functional PR after an explicit maintainer action', async () => {
    const { executor, audits } = createHarness(pullRequest, {
      pr: { category: 'FUNCTIONAL', status: 'AWAITING_REVIEW' },
      merge: async () => {},
    });

    await expect(executor.execute(pullRequest.id, repo)).rejects.toThrow(
      'Functional PRs require an explicit maintainer merge action.',
    );
    await executor.execute(pullRequest.id, repo, true, 'verified-maintainer');

    expect(audits.find(audit => audit.action === 'MERGE_STARTED')?.actor).toBe(
      'verified-maintainer',
    );
    expect(audits.some(audit => audit.action === 'MERGE_COMPLETED')).toBe(true);
  });

  it('auto-merges a non-functional PR without a human approval when all other checks pass', async () => {
    let mergeCalled = false;
    const { executor, audits } = createHarness(pullRequest, {
      approvalCount: 0,
      merge: async () => { mergeCalled = true; },
    });

    await expect(executor.execute(pullRequest.id, repo)).resolves.toBe('MERGED');

    expect(mergeCalled).toBe(true);
    expect(audits.some(audit => audit.action === 'MERGE_COMPLETED')).toBe(true);
  });

  it('allows README auto-merge with unknown CI only when the built-in docs rule applies', async () => {
    let mergeCalled = false;
    const { executor } = createHarness(pullRequest, {
      approvalCount: 0,
      ciStatus: 'unknown',
      merge: async () => { mergeCalled = true; },
    });

    await expect(executor.execute(pullRequest.id, repo)).resolves.toBe('MERGED');

    expect(mergeCalled).toBe(true);
  });

  it.each(['blocked', 'behind', 'unknown', 'unstable', 'has_hooks'])(
    'attempts GitHub merge when the live merge state is %s',
    async mergeableState => {
      let mergeCalled = false;
      const { executor } = createHarness(
        { ...pullRequest, state: 'closed', merged: true },
        {
          liveAtStart: { ...pullRequest, mergeableState },
          merge: async () => { mergeCalled = true; },
        },
      );

      await expect(executor.execute(pullRequest.id, repo)).resolves.toBe('MERGED');
      expect(mergeCalled).toBe(true);
    },
  );

  it('never attempts a GitHub merge when the live state confirms a dirty conflict', async () => {
    let mergeCalled = false;
    const { executor } = createHarness(pullRequest, {
      liveAtStart: { ...pullRequest, mergeableState: 'dirty' },
      merge: async () => { mergeCalled = true; },
    });

    await expect(executor.execute(pullRequest.id, repo, true)).resolves.toBe('REVIEW');
    expect(mergeCalled).toBe(false);
  });

  it('still requires the configured approval for a functional PR merged by a maintainer', async () => {
    const { executor } = createHarness(pullRequest, {
      pr: { category: 'FUNCTIONAL', status: 'AWAITING_REVIEW' },
      approvalCount: 0,
      merge: async () => {},
    });

    await expect(executor.execute(pullRequest.id, repo, true)).resolves.toBe('REVIEW');
  });

  it('refuses to merge when the live head SHA changed', async () => {
    const { executor } = createHarness(pullRequest, {
      liveAtStart: { ...pullRequest, headSha: 'new-head' },
      merge: async () => {},
    });

    await expect(executor.execute(pullRequest.id, repo)).rejects.toThrow(
      'Analysis is stale for the current pull request head.',
    );
  });

  it('sends an auto-merge candidate to review when current rules no longer allow it', async () => {
    const changedConfig = {
      ...builtInConfig,
      autoMerge: { ...builtInConfig.autoMerge, rules: [] },
      merge: { ...builtInConfig.merge, dryRun: false },
    };
    const { executor, savedStatuses, audits } = createHarness(pullRequest, {
      config: changedConfig,
      merge: async () => {},
    });

    await expect(executor.execute(pullRequest.id, repo)).resolves.toBe('REVIEW');

    expect(savedStatuses).toContain('AWAITING_REVIEW');
    expect(audits.some(audit => audit.action === 'MERGE_PRECONDITION_FAILED')).toBe(true);
  });
});
