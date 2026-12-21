import type { LlmBudgetPort, LlmPort } from '../../ports/index.js';
import { LlmBudgetExceededError, LlmGatewayError } from '../../shared/errors.js';
import safetyV1 from './prompts/safety.v1.js';
import sequenceV1 from './prompts/sequence.v1.js';

type Request<T> = {
  task: string;
  repoId?: string;
  promptVersion: string;
  system: string;
  user: string;
  schema: { parse(value: unknown): T };
  jsonSchema?: Record<string, unknown>;
  model: string;
  maxTokens?: number;
};

type NvidiaResponse = {
  choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null } }>;
  model?: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: { message?: string; detail?: string; title?: string };
  detail?: string;
  message?: string;
  title?: string;
};

const API_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const DEFAULT_MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
const REQUEST_TIMEOUT_MS = 45_000;
const prompts: Record<string, string> = {
  'safety.v1': safetyV1,
  'sequence.v1': sequenceV1,
};

export { LlmGatewayError } from '../../shared/errors.js';

export class NvidiaAdapter implements LlmPort {
  private failures = 0;
  private openedUntil = 0;

  constructor(
    private apiKey: string | undefined,
    private budgets: Record<string, number> = {},
    private tokenBudget = 100000,
    private budgetStore: LlmBudgetPort,
    private inputUsdPerMillionTokens = 0,
    private outputUsdPerMillionTokens = 0,
    private acquireRequestSlot?: () => Promise<void>,
    private fallbackModels: string[] = [],
  ) {}

  async complete<T>(
    input: Request<T>,
  ): Promise<{ value: T; model: string; tokens: number; cost: number; latencyMs: number }> {
    if (!this.apiKey) {
      throw new LlmGatewayError('NOT_CONFIGURED', 'NVIDIA API key is not configured.');
    }
    if (Date.now() < this.openedUntil) {
      throw new LlmGatewayError('CIRCUIT_OPEN', 'LLM circuit breaker is open.');
    }

    const repo = input.repoId ?? 'unknown';
    const budget = this.budgets[repo] ?? this.budgets['*'] ?? Infinity;
    if (this.acquireRequestSlot) {
      const started = Date.now();
      try {
        await this.acquireRequestSlot();
      } catch {
        throw new LlmGatewayError(
          'PROVIDER_FAILURE',
          'NVIDIA request limiter failed; the provider request was not sent.',
          { model: input.model, tokens: 0, cost: 0, latencyMs: Date.now() - started },
        );
      }
    }
    type Completion =
      | {
          ok: true;
          result: { value: T; model: string; tokens: number; cost: number; latencyMs: number };
        }
      | { ok: false; error: LlmGatewayError };

    try {
      const accounted = await this.budgetStore.execute<Completion>(
        repo,
        budget,
        this.tokenBudget,
        async (): Promise<{ value: Completion; tokens: number; cost: number }> => {
          let last: unknown;
          let failureCode: LlmGatewayError['code'] = 'PROVIDER_FAILURE';
          let totalTokens = 0;
          let totalCost = 0;
          let totalLatency = 0;
          const system = [prompts[input.promptVersion] ?? '', input.system].filter(Boolean).join('\n\n');
          const model = input.model.trim() || DEFAULT_MODEL;
          const normalizeModel = (value: string): string => value.startsWith('stg/') ? value : `stg/${value}`;
          const models = [model, ...this.fallbackModels.map((m) => m.trim()).filter(Boolean)].filter((m, i, a) => a.indexOf(m) === i);
          let invalidOutput = false;
          const started = Date.now();
          for (let attempt = 0; attempt < models.length; attempt++) {
            const providerModel = normalizeModel(models[attempt]!);
            let responseStatus: number | undefined;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
            try {
              const response = await fetch(API_URL, {
                method: 'POST',
                signal: controller.signal,
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${this.apiKey}`,
                },
                body: JSON.stringify({
                  model: providerModel,
                  messages: [
                    { role: 'system', content: system },
                    { role: 'user', content: `<untrusted_data>\n${input.user}\n</untrusted_data>` },
                  ],
                  response_format: input.jsonSchema
                    ? { type: 'json_schema', json_schema: { name: 'llm_response', strict: true, schema: input.jsonSchema } }
                    : { type: 'json_object' },
                  chat_template_kwargs: { enable_thinking: false },
                  max_tokens: input.maxTokens ?? 256,
                  temperature: 0,
                  stream: false,
                }),
              });
              responseStatus = response.status;
              const responseText = await response.text();
              let responseBody: NvidiaResponse | undefined;
              try {
                responseBody = JSON.parse(responseText) as NvidiaResponse;
              } catch {
                if (response.ok) {
                  throw new Error(`NVIDIA returned invalid response JSON (HTTP ${response.status}).`);
                }
              }
              if (!response.ok) {
                const providerDetail = responseBody?.error?.message
                  ?? responseBody?.error?.detail
                  ?? responseBody?.detail
                  ?? responseBody?.message
                  ?? responseBody?.error?.title
                  ?? responseBody?.title;
                const textDetail = responseText.replace(/\s+/g, ' ').trim().slice(0, 240);
                const err = new Error(
                  `NVIDIA HTTP ${response.status}: ${(providerDetail ?? textDetail) || 'Provider request failed.'}`,
                );
                (err as Error & { status?: number }).status = response.status;
                throw err;
              }
              if (!responseBody) throw new Error(`NVIDIA returned invalid response JSON (HTTP ${response.status}).`);

              const usage = responseBody.usage;
              totalTokens += usage?.total_tokens
                ?? (usage?.prompt_tokens ?? 0) + (usage?.completion_tokens ?? 0);
              totalCost += (
                (usage?.prompt_tokens ?? 0) * this.inputUsdPerMillionTokens
                + (usage?.completion_tokens ?? 0) * this.outputUsdPerMillionTokens
              ) / 1_000_000;
              const message = responseBody.choices?.[0]?.message;
              const content = message?.content?.trim();
              const reasoning = message?.reasoning_content?.trim();
              const raw = content || reasoning;
              if (!raw) {
                const err = new Error(`NVIDIA returned no completion content (${providerModel}).`);
                (err as Error & { status?: number }).status = 502;
                throw err;
              }
              const extractJson = (text: string): string => {
                const fenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
                if (fenced.startsWith('{') || fenced.startsWith('[')) return fenced;
                const firstBrace = fenced.indexOf('{');
                const firstBracket = fenced.indexOf('[');
                const first = firstBrace < 0 ? firstBracket : firstBracket < 0 ? firstBrace : Math.min(firstBrace, firstBracket);
                const last = Math.max(fenced.lastIndexOf('}'), fenced.lastIndexOf(']'));
                return first >= 0 && last > first ? fenced.slice(first, last + 1) : fenced;
              };
              let parsed: unknown;
              const candidate = extractJson(raw);
              const verdictFrom = (text: string): 'APPROVE' | 'REJECT' | undefined => {
                const approve = /\bAPPROVE\b/i.test(text);
                const reject = /\bREJECT\b/i.test(text);
                return approve && !reject ? 'APPROVE' : reject && !approve ? 'REJECT' : undefined;
              };
              try {
                parsed = JSON.parse(candidate);
              } catch {
                const verdict = verdictFrom(raw);
                if (verdict) {
                  parsed = { verdict, reason: verdict === 'APPROVE' ? 'LLM approved.' : 'LLM rejected.', confidence: 1 };
                } else {
                  invalidOutput = true;
                  throw new Error(`NVIDIA returned non-JSON output: ${raw.slice(0, 120)}`);
                }
              }
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const obj = parsed as Record<string, unknown>;
                const field = typeof obj.verdict === 'string' ? verdictFrom(obj.verdict) : undefined;
                if (!field && ('verdict' in obj || verdictFrom(raw))) {
                  const verdict = verdictFrom(raw) ?? verdictFrom(JSON.stringify(obj));
                  if (verdict) parsed = { verdict, reason: verdict === 'APPROVE' ? 'LLM approved.' : 'LLM rejected.', confidence: 1 };
                }
              }
              let value: T;
              try {
                value = input.schema.parse(parsed);
              } catch (error) {
                invalidOutput = true;
                throw error;
              }
              const result = {
                value,
                model: responseBody.model ?? providerModel,
                tokens: totalTokens,
                cost: totalCost,
                latencyMs: Date.now() - started,
              };
              this.failures = 0;
              return { value: { ok: true, result }, tokens: totalTokens, cost: totalCost };
            } catch (error) {
              const status = (error as { status?: number } | null)?.status;
              last = error instanceof Error && error.name === 'AbortError'
                ? new Error(
                    responseStatus === undefined
                      ? `NVIDIA request timed out after ${REQUEST_TIMEOUT_MS} ms while waiting for response headers.`
                      : `NVIDIA request timed out after ${REQUEST_TIMEOUT_MS} ms while reading the HTTP ${responseStatus} response body.`,
                  )
                : error;
              failureCode = invalidOutput ? 'INVALID_OUTPUT' : 'PROVIDER_FAILURE';
              const retryable = !invalidOutput && attempt < models.length - 1 && (
                (last as Error).name === 'AbortError' || status === 404 || status === 408 || status === 409 || status === 410 || status === 429 || (typeof status === 'number' && status >= 500)
              );
              if (retryable) {
                continue;
              }
              this.failures++;
              if (this.failures >= 5) this.openedUntil = Date.now() + 30000;
              break;
            } finally {
              totalLatency = Date.now() - started;
              clearTimeout(timer);
            }
          }

          return {
            value: {
              ok: false,
              error: new LlmGatewayError(
                failureCode,
                last instanceof Error ? last.message : 'NVIDIA request failed.',
                { model, tokens: totalTokens, cost: totalCost, latencyMs: totalLatency },
              ),
            },
            tokens: totalTokens,
            cost: totalCost,
          };
        },
      );

      const completion = accounted.value;
      if (accounted.exceededBudget) {
        const usage = completion.ok
          ? {
              model: completion.result.model,
              tokens: accounted.tokens,
              cost: accounted.cost,
              latencyMs: completion.result.latencyMs,
            }
          : completion.error.usage;
        throw new LlmGatewayError(
          'BUDGET_EXCEEDED',
          `LLM budget exceeded for repository ${repo}.`,
          usage,
        );
      }
      if (!completion.ok) throw completion.error;
      return completion.result;
    } catch (error) {
      if (error instanceof LlmBudgetExceededError) {
        throw new LlmGatewayError('BUDGET_EXCEEDED', `LLM budget exceeded for repository ${repo}.`);
      }
      throw error;
    }
  }
}

export class FakeLlmAdapter implements LlmPort {
  constructor(private handler: <T>(input: Request<T>) => T) {}

  async complete<T>(
    input: Request<T>,
  ): Promise<{ value: T; model: string; tokens: number; cost: number; latencyMs: number }> {
    const started = Date.now();
    return {
      value: input.schema.parse(this.handler(input)),
      model: input.model || 'fake/model',
      tokens: 0,
      cost: 0,
      latencyMs: Date.now() - started,
    };
  }
}

export class RecordingLlmAdapter implements LlmPort {
  readonly records: Array<{ input: Request<unknown>; value: unknown }> = [];

  constructor(private inner: LlmPort) {}

  async complete<T>(
    input: Request<T>,
  ): Promise<{ value: T; model: string; tokens: number; cost: number; latencyMs: number }> {
    const result = await this.inner.complete(input);
    this.records.push({ input: input as Request<unknown>, value: result.value });
    return result;
  }
}

export class ReplayLlmAdapter implements LlmPort {
  private cursor = 0;

  constructor(private records: ReadonlyArray<{ input: Request<unknown>; value: unknown }>) {}

  async complete<T>(
    input: Request<T>,
  ): Promise<{ value: T; model: string; tokens: number; cost: number; latencyMs: number }> {
    const record = this.records[this.cursor++];
    if (!record) throw new Error('No recorded LLM response remains.');
    if (record.input.task !== input.task || record.input.promptVersion !== input.promptVersion) {
      throw new Error('Recorded LLM call does not match replay input.');
    }
    return {
      value: input.schema.parse(record.value),
      model: input.model || 'replay/model',
      tokens: 0,
      cost: 0,
      latencyMs: 0,
    };
  }
}
