import { describe, expect, it } from 'vitest';
import { EvaluateNonFunctional } from '../src/application/use-cases.js';
import { builtInConfig } from '../src/domain/rules.js';
import type { AnalysisRecord, ConfigPort, DecisionRecord, GitHubPort, LlmPort, NotifierPort, RepoPort, RepoRef } from '../src/ports/index.js';
import type { PullRequest } from '../src/domain/model.js';
import { LlmGatewayError } from '../src/shared/errors.js';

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
  baseBranch: 'main',
  author: 'octocat',
  title: 'Update docs',
  body: 'Document the safe workflow.',
  state: 'open',
  draft: false,
  category: 'NON_FUNCTIONAL',
  changedFiles: [{ path: 'src/workflow.md', status: 'modified', additions: 2, deletions: 0, patch: '+Document the safe workflow.' }],
  additions: 2,
  deletions: 0,
  ciStatus: 'green',
  mergeableState: 'clean',
  status: 'RECEIVED',
};

function createFixture(
  allowRules: boolean,
  branchProtectionSatisfied = true,
  options: { safetyResult?: unknown; safetyError?: LlmGatewayError } = {},
) {
  const storedPullRequest = { ...pullRequest, changedFiles: pullRequest.changedFiles.map((file) => ({ ...file })) };
  const analyses: AnalysisRecord[] = [];
  const decisions: DecisionRecord[] = [];
  const reviewQueues: string[] = [];
  const alertTypes: string[] = [];
  const alertMessages: string[] = [];
  const llmCalls: Array<{ task: string; promptVersion: string; model: string; user: string; maxTokens?: number }> = [];
  const llm: LlmPort = {
    async complete<T>(input: {
      task: string;
      repoId?: string;
      promptVersion: string;
      system: string;
      user: string;
      schema: { parse(value: unknown): T };
      jsonSchema?: Record<string, unknown>;
      model: string;
      maxTokens?: number;
    }) {
      llmCalls.push({
        task: input.task,
        promptVersion: input.promptVersion,
        model: input.model,
        user: input.user,
        maxTokens: input.maxTokens,
      });
      if (options.safetyError) throw options.safetyError;
      return {
        value: input.schema.parse(options.safetyResult ?? {
          verdict: 'APPROVE',
          reason: 'The documentation-only change follows the configured rules.',
          confidence: 0.96,
        }),
        model: input.model,
        tokens: 45,
        cost: 0.0001,
        latencyMs: 5,
      };
    },
  };
  const config = structuredClone(builtInConfig);
  config.autoMerge.rules = allowRules
    ? [{ id: 'allow-docs', action: 'ALLOW', match: { paths: ['src/**'] } }]
    : [];
  config.merge = { ...config.merge, minApprovals: 1, requireChecksGreen: false };

  const repos: RepoPort = {
    async getPullRequest() { return { ...storedPullRequest }; },
    async savePullRequest(pr) { Object.assign(storedPullRequest, pr); },
    async getRepo() { return undefined; },
    async saveAnalysis(analysis) { analyses.push(analysis); },
    async saveDecision(decision) { decisions.push(decision); },
    async saveMergePlan() { return 'plan-1'; },
    async createReviewItem(item) { reviewQueues.push(item.queue); },
    async invalidateStaleReviews() {},
    async countMergesLastHour() { return 0; },
    async appendAudit() {},
    async saveWebhook() { return true; },
  };
  const configPort: ConfigPort = {
    async load() { return config; },
    validate(value) { return value; },
  };
  const github: GitHubPort = {
    async listPullRequests() { return []; },
    async getPullRequest() { return { ...storedPullRequest }; },
    async listFiles() { return storedPullRequest.changedFiles; },
    async getChecks() { return 'green'; },
    async getApprovalCount() { return 0; },
    async branchProtectionSatisfied() { return branchProtectionSatisfied; },
    async merge() {},
    async updateBranch() {},
    async comment() {},
    async checkRun() {},
  };
  const notifier: NotifierPort = { async alert(_repo, type, message) { alertTypes.push(type); alertMessages.push(message); } };

  return {
    useCase: new EvaluateNonFunctional(llm, repos, configPort, notifier, github),
    analyses,
    decisions,
    reviewQueues,
    alertTypes,
    alertMessages,
    llmCalls,
    storedPullRequest,
  };
}

describe('EvaluateNonFunctional', () => {
  it('blocks a rule rejection without spending an LLM request', async () => {
    const fixture = createFixture(false);

    await fixture.useCase.execute(pullRequest.id, repo);

    expect(fixture.analyses.map((analysis) => analysis.kind)).toEqual(['RULES', 'SAFETY']);
    expect(fixture.analyses[1]?.result).toEqual({
      status: 'SKIPPED',
      verdict: 'REJECT',
      reasons: ['Safety review was skipped because deterministic rules did not approve the PR.'],
      reason: 'Safety review was skipped because deterministic rules did not approve the PR.',
    });
    expect(fixture.analyses[1]?.model).toBe('not_called');
    expect(fixture.decisions[0]?.llmVerdict).toBe('SKIPPED');
    expect(fixture.decisions[0]?.outcome).toBe('BLOCKED');
    expect(fixture.reviewQueues).toContain('BLOCKED');
    expect(fixture.alertTypes).toContain('BLOCKED');
    expect(fixture.alertMessages[0]).toContain('No allow rule matched (default deny).');
    expect(fixture.llmCalls).toHaveLength(0);
  });

  it('uses one compact safety request before auto-merging when deterministic gates pass', async () => {
    const fixture = createFixture(true);

    await fixture.useCase.execute(pullRequest.id, repo);

    expect(fixture.analyses[1]).toMatchObject({
      model: 'nvidia/nemotron-3.5-bolt-e4b',
      promptVersion: 'safety.v1',
      tokens: 45,
      result: { status: 'COMPLETED', verdict: 'APPROVE', confidence: 0.96 },
    });
    expect(fixture.decisions[0]?.llmVerdict).toBe('APPROVE');
    expect(fixture.decisions[0]?.outcome).toBe('AUTO_MERGE');
    expect(fixture.storedPullRequest.status).toBe('AUTO_MERGE_APPROVED');
    expect(fixture.llmCalls).toHaveLength(1);
    expect(fixture.llmCalls[0]).toMatchObject({
      task: 'safety',
      promptVersion: 'safety.v1',
      model: 'nvidia/nemotron-3.5-bolt-e4b',
      maxTokens: 48,
    });
    expect(fixture.llmCalls[0]?.user).not.toContain(pullRequest.title);
    expect(fixture.llmCalls[0]?.user).toContain(pullRequest.changedFiles[0]?.patch);
    expect(fixture.llmCalls[0]).not.toHaveProperty('jsonSchema');
    expect(JSON.parse(fixture.llmCalls[0]!.user)).toEqual({
      files: [{ path: pullRequest.changedFiles[0]?.path, patch: pullRequest.changedFiles[0]?.patch }],
    });
  });

  it('runs safety for an allowed docs PR while GitHub mergeability is still unknown', async () => {
    const fixture = createFixture(true);
    fixture.storedPullRequest.mergeableState = 'unknown';

    await fixture.useCase.execute(pullRequest.id, repo);

    expect(fixture.analyses[0]?.result).toMatchObject({ verdict: 'APPROVE' });
    expect(fixture.analyses[1]?.result).toMatchObject({ status: 'COMPLETED', verdict: 'APPROVE' });
    expect(fixture.decisions[0]?.outcome).toBe('AUTO_MERGE');
    expect(fixture.llmCalls).toHaveLength(1);
  });

  it('does not call the LLM when GitHub branch protection is unsatisfied', async () => {
    const fixture = createFixture(true, false);

    await fixture.useCase.execute(pullRequest.id, repo);

    expect(fixture.decisions[0]?.rulesVerdict).toBe('REJECT');
    expect(fixture.decisions[0]?.llmVerdict).toBe('SKIPPED');
    expect(fixture.decisions[0]?.outcome).toBe('BLOCKED');
    expect(fixture.reviewQueues).toContain('BLOCKED');
    expect(fixture.alertTypes).toContain('BLOCKED');
    expect(fixture.llmCalls).toHaveLength(0);
  });

  it('routes a low-confidence safety approval to human review', async () => {
    const fixture = createFixture(true, true, {
      safetyResult: { verdict: 'APPROVE', reason: 'Possibly safe.', confidence: 0.2 },
    });

    await fixture.useCase.execute(pullRequest.id, repo);

    expect(fixture.decisions[0]?.outcome).toBe('SPLIT_REVIEW');
    expect(fixture.storedPullRequest.status).toBe('AWAITING_REVIEW');
    expect(fixture.reviewQueues).toContain('SPLIT_VERDICT');
    expect(fixture.llmCalls).toHaveLength(1);
  });

  it('fails closed without retrying when the safety provider is unavailable', async () => {
    const fixture = createFixture(true, true, {
      safetyError: new LlmGatewayError('PROVIDER_FAILURE', 'NVIDIA unavailable.', {
        model: 'nvidia/nemotron-3.5-bolt-e4b',
        tokens: 0,
        cost: 0,
        latencyMs: 1,
      }),
    });

    await fixture.useCase.execute(pullRequest.id, repo);

    expect(fixture.analyses[1]).toMatchObject({ model: 'nvidia/nemotron-3.5-bolt-e4b', result: { status: 'FAILED' } });
    expect(fixture.decisions[0]?.outcome).toBe('SPLIT_REVIEW');
    expect(fixture.reviewQueues).toContain('SPLIT_VERDICT');
    expect(fixture.llmCalls).toHaveLength(1);
  });

  it('skips the provider when the diff exceeds the compact context limit', async () => {
    const fixture = createFixture(true);
    fixture.storedPullRequest.changedFiles[0]!.patch = `+${'x'.repeat(4_001)}`;

    await fixture.useCase.execute(pullRequest.id, repo);

    expect(fixture.analyses[1]).toMatchObject({ model: 'not_called', result: { status: 'SKIPPED' } });
    expect(fixture.decisions[0]?.outcome).toBe('SPLIT_REVIEW');
    expect(fixture.llmCalls).toHaveLength(0);
  });
});
