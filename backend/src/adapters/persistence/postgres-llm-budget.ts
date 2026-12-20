import type { LlmBudgetPort } from '../../ports/index.js';
import { LlmBudgetExceededError } from '../../shared/errors.js';
import { sql } from './postgres-repo.js';

export class PostgresLlmBudget implements LlmBudgetPort {
  async execute<T>(
    repoId: string,
    budget: number,
    tokenBudget: number,
    operation: () => Promise<{ value: T; tokens: number; cost: number }>,
  ): Promise<{ value: T; tokens: number; cost: number; exceededBudget: boolean }> {
    return sql.begin(async transaction => {
      await transaction`
        select pg_advisory_xact_lock(hashtext(${`llm-budget:${repoId}`}), hashtext('pr-merge-queue'))
      `;
      const [usage] = await transaction`
        select coalesce(sum(cost), 0)::float as cost,
               coalesce(sum(tokens), 0)::bigint as tokens
        from llm_usage
        where repo_id = ${repoId}
      `;
      const currentCost = Number(usage?.cost ?? 0);
      const currentTokens = Number(usage?.tokens ?? 0);
      if (currentCost >= budget || currentTokens >= tokenBudget) {
        throw new LlmBudgetExceededError();
      }

      const result = await operation();
      await transaction`
        insert into llm_usage(repo_id, tokens, cost)
        values(${repoId}, ${result.tokens}, ${result.cost})
      `;
      return {
        ...result,
        exceededBudget: currentCost + result.cost > budget || currentTokens + result.tokens > tokenBudget,
      };
    });
  }
}
