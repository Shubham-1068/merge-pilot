import { afterEach, describe, expect, it, vi } from 'vitest';
import { NvidiaAdapter } from '../src/adapters/llm/nvidia.js';
import { LlmGatewayError } from '../src/shared/errors.js';
import type { LlmBudgetPort } from '../src/ports/index.js';

function createBudgetStore(): LlmBudgetPort & { usage: Array<{ repoId: string; tokens: number; cost: number }> } {
  const usage: Array<{ repoId: string; tokens: number; cost: number }> = [];
  return {
    usage,
    async execute(repoId, budget, tokenBudget, operation) {
      const current = usage.filter(row => row.repoId === repoId);
      const currentCost = current.reduce((sum, row) => sum + row.cost, 0);
      const currentTokens = current.reduce((sum, row) => sum + row.tokens, 0);
      if (currentCost >= budget || currentTokens >= tokenBudget) {
        throw new Error('Budget already exceeded');
      }
      const result = await operation();
      usage.push({ repoId, tokens: result.tokens, cost: result.cost });
      return {
        ...result,
        exceededBudget:
          currentCost + result.cost > budget || currentTokens + result.tokens > tokenBudget,
      };
    },
  };
}

const request = {
  task: 'sequencing',
  repoId: 'repo-1',
  promptVersion: 'sequence.v1',
  system: 'Return a result.',
  user: 'Untrusted PR content',
  schema: {
    parse(value: unknown) {
      if (!value || typeof value !== 'object' || !('order' in value)) {
        throw new Error('order is required');
      }
      return value as { order: number[] };
    },
  },
  jsonSchema: {
    type: 'object',
    additionalProperties: false,
    properties: { order: { type: 'array', items: { type: 'integer' } } },
    required: ['order'],
  },
  model: 'nvidia/nemotron-3.5-bolt-e4b',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('NVIDIA adapter', () => {
  it('uses the NVIDIA chat completions API and accounts for returned token usage', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({
        model: 'nvidia/nemotron-3.5-bolt-e4b',
        choices: [{ message: { content: '{"order":[1,2]}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 15, total_tokens: 25 },
      }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetcher);
    const budget = createBudgetStore();
    const llm = new NvidiaAdapter('test-key', { '*': 1 }, 100, budget, 0.5, 3);

    await expect(llm.complete(request)).resolves.toMatchObject({
      value: { order: [1, 2] },
      model: 'nvidia/nemotron-3.5-bolt-e4b',
      tokens: 25,
      cost: 0.00005,
    });
    expect(budget.usage).toEqual([{ repoId: 'repo-1', tokens: 25, cost: 0.00005 }]);

    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-key');
    expect(url).not.toContain('test-key');
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: 'stg/nvidia/nemotron-3.5-bolt-e4b',
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'llm_response', strict: true, schema: request.jsonSchema },
      },
      chat_template_kwargs: { enable_thinking: false },
      max_tokens: 256,
      stream: false,
    });
    expect(body.messages[1].content).toContain('<untrusted_data>');
  });

  it('does not prefix the model twice when the gateway ID is already normalized', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({
        choices: [{ message: { content: '{"order":[1]}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetcher);
    const llm = new NvidiaAdapter('test-key', {}, 100, createBudgetStore());

    await llm.complete({ ...request, model: 'stg/nvidia/nemotron-3.5-bolt-e4b' });

    const [, init] = fetcher.mock.calls[0]!;
    expect(JSON.parse(String(init?.body)).model).toBe('stg/nvidia/nemotron-3.5-bolt-e4b');
  });

  it('uses compact JSON mode when no provider schema is supplied', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({
        choices: [{ message: { content: '{"order":[1]}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetcher);
    const llm = new NvidiaAdapter('test-key', {}, 100, createBudgetStore());

    await llm.complete({ ...request, jsonSchema: undefined });

    const [, init] = fetcher.mock.calls[0]!;
    const body = JSON.parse(String(init?.body));
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('surfaces NVIDIA JSON error details for non-success responses', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({
        title: 'Not Found',
        detail: 'Function not found for account.',
      }), { status: 404 }),
    );
    vi.stubGlobal('fetch', fetcher);
    const llm = new NvidiaAdapter('test-key', {}, 100, createBudgetStore());

    await expect(llm.complete(request)).rejects.toMatchObject({
      code: 'PROVIDER_FAILURE',
      message: 'NVIDIA HTTP 404: Function not found for account.',
    });
  });

  it('surfaces the HTTP status and short text detail for non-JSON errors', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('Route not found.', { status: 404, headers: { 'Content-Type': 'text/plain' } }),
    );
    vi.stubGlobal('fetch', fetcher);
    const llm = new NvidiaAdapter('test-key', {}, 100, createBudgetStore());

    await expect(llm.complete(request)).rejects.toMatchObject({
      code: 'PROVIDER_FAILURE',
      message: 'NVIDIA HTTP 404: Route not found.',
    });
  });

  it('reports invalid model output separately from provider response failures', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({
        choices: [{ message: { content: 'not JSON' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetcher);
    const llm = new NvidiaAdapter('test-key', {}, 100, createBudgetStore());

    await expect(llm.complete(request)).rejects.toMatchObject({ code: 'INVALID_OUTPUT' });
  });

  it('makes one provider request and does not retry when NVIDIA rate limits the request', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Rate limited.' } }), { status: 429 }),
    );
    vi.stubGlobal('fetch', fetcher);
    const llm = new NvidiaAdapter('test-key', {}, 100, createBudgetStore());

    await expect(llm.complete(request)).rejects.toMatchObject({ code: 'PROVIDER_FAILURE' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('reports an aborted provider request as a timeout and does not retry', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(
      new DOMException('The operation was aborted.', 'AbortError'),
    );
    vi.stubGlobal('fetch', fetcher);
    const llm = new NvidiaAdapter('test-key', {}, 100, createBudgetStore());

    await expect(llm.complete(request)).rejects.toMatchObject({
      code: 'PROVIDER_FAILURE',
      message: 'NVIDIA request timed out after 45000 ms while waiting for response headers.',
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('acquires the shared NVIDIA request slot before sending one provider request', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({
        choices: [{ message: { content: '{"order":[1,2]}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 15, total_tokens: 25 },
      }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetcher);
    const acquireRequestSlot = vi.fn<() => Promise<void>>().mockResolvedValue();
    const llm = new NvidiaAdapter('test-key', {}, 100, createBudgetStore(), 0, 0, acquireRequestSlot);

    await llm.complete(request);

    expect(acquireRequestSlot).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('does not send a provider request when the shared limiter is unavailable', async () => {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const llm = new NvidiaAdapter(
      'test-key',
      {},
      100,
      createBudgetStore(),
      0,
      0,
      async () => { throw new Error('Redis unavailable.'); },
    );

    await expect(llm.complete(request)).rejects.toMatchObject({
      code: 'PROVIDER_FAILURE',
      message: 'NVIDIA request limiter failed; the provider request was not sent.',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('fails closed once the configured token budget is exceeded', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({
        choices: [{ message: { content: '{"order":[1]}' } }],
        usage: { prompt_tokens: 150, completion_tokens: 0, total_tokens: 150 },
      }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetcher);
    const llm = new NvidiaAdapter('test-key', { '*': 1 }, 100, createBudgetStore());

    await expect(llm.complete(request)).rejects.toMatchObject<LlmGatewayError>({
      code: 'BUDGET_EXCEEDED',
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('does not call NVIDIA without an API key', async () => {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const llm = new NvidiaAdapter(undefined, {}, 100, createBudgetStore());

    await expect(llm.complete(request)).rejects.toMatchObject({
      code: 'NOT_CONFIGURED',
      message: 'NVIDIA API key is not configured.',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
