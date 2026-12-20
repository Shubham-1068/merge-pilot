import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { PostgresRepo, sql } from '../../src/adapters/persistence/postgres-repo.js';
import { withRepositoryLock } from '../../src/adapters/persistence/postgres-repository-lock.js';
import { PostgresLlmBudget } from '../../src/adapters/persistence/postgres-llm-budget.js';
import type { PullRequest } from '../../src/domain/model.js';

const enabled = process.env.RUN_INTEGRATION_TESTS === 'true';

describe.skipIf(!enabled)('Postgres persistence integration', () => {
  const repository = new PostgresRepo();

  it('persists repository data and treats webhook deliveries idempotently', async () => {
    const suffix = randomUUID();
    const githubRepoId = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
    const [row] = await sql`
      insert into repositories(github_repo_id,owner,name,installation_id,default_branch)
      values(${githubRepoId},${'integration'},${suffix},${1},${'main'})
      returning id
    `;
    const repoId = String(row!.id);
    const prId = `integration-${suffix}`;
    const deliveryId = `delivery-${suffix}`;
    const planIds: string[] = [];
    const pr: PullRequest = {
      id: prId,
      repoId,
      number: 1,
      headSha: 'head-sha',
      baseSha: 'base-sha',
      author: 'integration-user',
      title: 'Integration test',
      state: 'open',
      draft: false,
      changedFiles: [],
      additions: 0,
      deletions: 0,
      ciStatus: 'green',
      mergeableState: 'clean',
      status: 'RECEIVED',
    };

    try {
      await repository.savePullRequest(pr);
      expect(await repository.getPullRequest(prId)).toMatchObject({
        id: prId,
        repoId,
        headSha: 'head-sha',
      });
      expect(await repository.getRepo(repoId)).toMatchObject({
        id: repoId,
        owner: 'integration',
        name: suffix,
      });
      await repository.createReviewItem({ prId, headSha: 'old-head-sha', queue: 'SPLIT_VERDICT' });
      await repository.createReviewItem({ prId, headSha: 'head-sha', queue: 'SPLIT_VERDICT' });
      await repository.createReviewItem({ prId, headSha: 'head-sha', queue: 'SPLIT_VERDICT' });
      await repository.createReviewItem({ prId, queue: 'BLOCKED' });
      await repository.invalidateStaleReviews(prId, 'head-sha');
      const reviewStates = await sql`select head_sha,status from review_items where pr_id=${prId} order by id`;
      expect(reviewStates).toEqual([
        { head_sha: 'old-head-sha', status: 'stale' },
        { head_sha: 'head-sha', status: 'open' },
        { head_sha: null, status: 'stale' },
      ]);
      const firstPlan = await repository.saveMergePlan(repoId, {
        order: [1],
        batches: [[1]],
        rationale: { 1: 'first plan' },
      });
      planIds.push(firstPlan);
      await repository.createReviewItem({ planId: firstPlan, queue: 'PLAN' });
      const secondPlan = await repository.saveMergePlan(repoId, {
        order: [1],
        batches: [[1]],
        rationale: { 1: 'updated plan' },
      });
      planIds.push(secondPlan);
      expect(await sql`select status from merge_plans where id=${firstPlan}`).toMatchObject([
        { status: 'STALE' },
      ]);
      expect(await sql`select status,resolution from review_items where plan_id=${firstPlan}`)
        .toMatchObject([{ status: 'stale', resolution: 'PLAN_SUPERSEDED' }]);
      expect(await repository.saveWebhook(deliveryId, 'pull_request', { action: 'opened' })).toBe(true);
      expect(await repository.saveWebhook(deliveryId, 'pull_request', { action: 'opened' })).toBe(false);
    } finally {
      await sql`delete from webhook_deliveries where delivery_id=${deliveryId}`;
      const reviewIds = await sql`select id from review_items where pr_id=${prId}`;
      for (const review of reviewIds) {
        await sql`delete from audit_log where entity='review_item' and entity_id=${String(review.id)}`;
      }
      const planReviews = planIds.length
        ? await sql`select id from review_items where plan_id in ${sql(planIds)}`
        : [];
      for (const review of planReviews) {
        await sql`delete from audit_log where entity='review_item' and entity_id=${String(review.id)}`;
      }
      for (const planId of planIds) {
        await sql`delete from audit_log where entity='merge_plan' and entity_id=${planId}`;
      }
      await sql`delete from review_items where plan_id in ${sql(planIds)}`;
      await sql`delete from merge_plans where repo_id=${repoId}`;
      await sql`delete from review_items where pr_id=${prId}`;
      await sql`delete from pull_requests where id=${prId}`;
      await sql`delete from repositories where id=${repoId}`;
    }
  });

  it('serializes repository work across independent database connections', async () => {
    const key = `integration-${randomUUID()}`;
    const order: string[] = [];
    let releaseFirst!: () => void;
    let signalStarted!: () => void;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const firstStarted = new Promise<void>(resolve => { signalStarted = resolve; });

    const first = withRepositoryLock(key, async () => {
      order.push('first-start');
      signalStarted();
      await firstGate;
      order.push('first-end');
    });
    await firstStarted;
    const second = withRepositoryLock(key, async () => {
      order.push('second-start');
      order.push('second-end');
    });
    await delay(50);
    expect(order).toEqual(['first-start']);

    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual(['first-start', 'first-end', 'second-start', 'second-end']);
  });

  it('keeps LLM cost and token budgets across store instances and concurrent calls', async () => {
    const repoId = `llm-budget-${randomUUID()}`;
    const firstStore = new PostgresLlmBudget();
    const secondStore = new PostgresLlmBudget();
    let providerCalls = 0;

    try {
      const call = (store: PostgresLlmBudget) => store.execute(
        repoId,
        0.1,
        1000,
        async () => {
          providerCalls++;
          await delay(50);
          return { value: 'provider response', tokens: 100, cost: 0.06 };
        },
      );
      const outcomes = await Promise.all([call(firstStore), call(secondStore)]);
      expect(outcomes.filter(result => result.exceededBudget)).toHaveLength(1);
      expect(providerCalls).toBe(2);

      const restartedStore = new PostgresLlmBudget();
      await expect(
        restartedStore.execute(repoId, 0.1, 1000, async () => {
          providerCalls++;
          return { value: 'must not run', tokens: 1, cost: 0.001 };
        }),
      ).rejects.toBeInstanceOf(Error);
      expect(providerCalls).toBe(2);
    } finally {
      await sql`delete from llm_usage where repo_id=${repoId}`;
    }
  });
});

afterAll(async () => {
  if (enabled) await sql.end();
});
