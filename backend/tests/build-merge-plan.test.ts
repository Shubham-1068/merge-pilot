import { describe, expect, it } from 'vitest';
import { BuildMergePlan } from '../src/application/use-cases.js';
import type { PullRequest } from '../src/domain/model.js';
import { builtInConfig } from '../src/domain/rules.js';
import type {
  AnalysisRecord,
  ConfigPort,
  GitHubPort,
  LlmPort,
  NotifierPort,
  RepoPort,
  RepoRef,
} from '../src/ports/index.js';

const repo: RepoRef = {
  id: 'repo-1',
  owner: 'octocat',
  name: 'hello-world',
  installationId: 42,
  defaultBranch: 'main',
  paused: false,
};

function createPullRequest(number: number): PullRequest {
  return {
    id: `pr-${number}`,
    repoId: repo.id,
    number,
    headSha: `${number}`.repeat(40),
    baseSha: 'b'.repeat(40),
    author: 'octocat',
    title: `Update file ${number}`,
    body: `PR body ${number}`,
    state: 'open',
    draft: false,
    category: 'FUNCTIONAL',
    changedFiles: [{ path: 'src/shared.ts', status: 'modified', additions: 2, deletions: 1 }],
    additions: 2,
    deletions: 1,
    ciStatus: 'green',
    mergeableState: 'clean',
    status: 'CLASSIFIED',
  };
}

function createFixture(order: number[]) {
  const calls: Array<{ user: string; maxTokens?: number }> = [];
  const analyses: AnalysisRecord[] = [];
  const plans: unknown[] = [];
  const llm: LlmPort = {
    async complete<T>(input) {
      calls.push({ user: input.user, maxTokens: input.maxTokens });
      return {
        value: input.schema.parse({ order }) as T,
        model: 'nvidia/nemotron-3.5-bolt-e4b',
        tokens: 12,
        cost: 0,
        latencyMs: 1,
      };
    },
  };
  const repos: RepoPort = {
    async getPullRequest() { return undefined; },
    async savePullRequest() {},
    async getRepo() { return undefined; },
    async saveAnalysis(analysis) { analyses.push(analysis); },
    async saveDecision() {},
    async saveMergePlan(_repoId, plan) { plans.push(plan); return 'plan-1'; },
    async createReviewItem() {},
    async invalidateStaleReviews() {},
    async countMergesLastHour() { return 0; },
    async appendAudit() {},
    async saveWebhook() { return true; },
  };
  const github: GitHubPort = {
    async listPullRequests() { return []; },
    async getPullRequest() { return createPullRequest(1); },
    async listFiles() { return []; },
    async getChecks() { return 'green'; },
    async getApprovalCount() { return 0; },
    async branchProtectionSatisfied() { return true; },
    async merge() {},
    async updateBranch() {},
    async comment() {},
    async checkRun() {},
  };
  const config: ConfigPort = {
    async load() { return builtInConfig; },
    validate(value) { return value; },
  };
  const notifier: NotifierPort = { async alert() {} };

  return {
    useCase: new BuildMergePlan(llm, repos, github, notifier, config),
    calls,
    analyses,
    plans,
  };
}

describe('BuildMergePlan LLM usage', () => {
  it('skips NVIDIA when only one PR needs ordering', async () => {
    const fixture = createFixture([1]);

    const plan = await fixture.useCase.execute(repo, [createPullRequest(1)]);

    expect(fixture.calls).toHaveLength(0);
    expect(plan.order).toEqual([1]);
  });

  it('sends compact inputs, requests only an order, and derives safe batches', async () => {
    const fixture = createFixture([2, 1]);

    const plan = await fixture.useCase.execute(repo, [createPullRequest(1), createPullRequest(2)]);

    expect(fixture.calls).toHaveLength(1);
    expect(fixture.calls[0]?.maxTokens).toBe(40);
    const payload = JSON.parse(fixture.calls[0]!.user);
    expect(Object.keys(payload.prs[0]).sort()).toEqual([
      'additions',
      'ageHours',
      'ciStatus',
      'deletions',
      'dependencies',
      'number',
    ]);
    expect(payload.overlaps).toEqual([{ prs: [1, 2], risk: 1 }]);
    expect(plan.order).toEqual([2, 1]);
    expect(plan.batches).toEqual([[2], [1]]);
  });

  it('uses deterministic ordering after an invalid response without making another call', async () => {
    const fixture = createFixture([1, 1]);

    const plan = await fixture.useCase.execute(repo, [createPullRequest(1), createPullRequest(2)]);

    expect(fixture.calls).toHaveLength(1);
    expect(plan.order).toEqual([1, 2]);
    expect(fixture.analyses.find(analysis => analysis.kind === 'SEQUENCE')?.model)
      .toBe('nvidia/nemotron-3.5-bolt-e4b');
    expect(fixture.plans).toHaveLength(1);
  });
});
