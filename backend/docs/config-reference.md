# Configuration reference

Place `.pr-queue.yml`, `.pr-queue.json`, or `.pr-queue.xml` at repository root. The loader also checks `.github/.pr-queue.*` as organization-level fallback and merges defaults, organization, then repository settings. Repository rules append to inherited rules and protected paths always union with built-ins.

Supported keys are `classification.nonFunctionalPaths`, `autoMerge.rules` (`id`, `action`, `match`), `protected.paths`, `merge.method`, `merge.requireChecksGreen`, `merge.minApprovals`, `merge.dryRun`, `llm.models.safety`, `llm.models.sequencing`, and `llm.minConfidence`. Rule matches support path globs, file/line limits, authors, labels, CI, and `allowUnknownChecks`. Evaluation uses protected paths first, then deny, allow, and default deny. Only GitHub's `dirty` merge state is rejected as a conflict. Other merge states do not block the merge attempt by themselves, but the app still enforces rules, CI, protected paths, branch protection, and current-head checks. It does not relabel those states as `clean`; GitHub's merge API remains authoritative, and rejected attempts go to human review. Legacy `allowConflicts` config is accepted for compatibility but cannot override a `dirty` state.

```yaml
classification:
  nonFunctionalPaths: ["**/*.md", "docs/**", "LICENSE"]
autoMerge:
  rules:
    - id: docs-only
      action: ALLOW
      match: { paths: ["**/*.md", "docs/**"], maxFiles: 10, maxLinesChanged: 200, allowUnknownChecks: true }
protected:
  paths: [".github/workflows/**", "CODEOWNERS", "**/*.env*", "**/Dockerfile", "**/*lock*", "migrations/**", "src/auth/**"]
merge:
  method: squash
  requireChecksGreen: true
  minApprovals: 1
  dryRun: true
llm:
  models:
    safety: "nvidia/nemotron-3.5-bolt-e4b"
    sequencing: "nvidia/nemotron-3.5-bolt-e4b"
  minConfidence: 0.8
```

The LLM gateway uses NVIDIA's OpenAI-compatible `https://integrate.api.nvidia.com/v1/chat/completions` endpoint. Set `NVIDIA_API_KEY` in the backend environment; it is sent only in the `Authorization: Bearer` header. The built-in model is configured as `nvidia/nemotron-3.5-bolt-e4b`, whose NVIDIA Build page currently lists a free endpoint; the adapter sends NVIDIA's required `stg/nvidia/nemotron-3.5-bolt-e4b` model ID to the standalone gateway. Its optional thinking mode is disabled for the short sequencing and safety tasks. Provider requests time out after 45 seconds and are not retried. Timeout messages identify whether the client was waiting for response headers or reading the response body. Model availability and quotas are account-specific; choose an available model in NVIDIA Build and set its ID under `llm.models.safety` or `llm.models.sequencing` as appropriate.

NVIDIA responses include input/output token usage. Set `NVIDIA_INPUT_USD_PER_MILLION_TOKENS` and `NVIDIA_OUTPUT_USD_PER_MILLION_TOKENS` to the rates for your selected model for estimated-cost budgets to reflect its pricing; they default to `0` because rates vary by model and account. `LLM_BUDGET_USD_PER_REPO` applies to these estimates. `LLM_TOKEN_BUDGET_PER_REPO` remains an independent usage cap. All provider requests share a Redis-backed limiter configured by `NVIDIA_REQUESTS_PER_MINUTE` (default `1`) across workers.

The built-in `merge.dryRun` default is `false`; an explicit repository or organization setting of `true` keeps that repository in dry-run mode. Live merges also require `GLOBAL_KILL_SWITCH=false`; its environment default remains `true` so new installations start disabled. The built-in allow rules remain narrow, and unmatched PRs are denied.

For non-functional PRs, the safety LLM runs once only after deterministic rules and GitHub branch protection pass. Its request includes only changed-file paths and patches, with a 2,000-character context ceiling and a 48-token output cap. Missing/oversized diffs skip the call and go to human review. Provider errors, invalid output, rejection, or confidence below `llm.minConfidence` also fail closed to review. All NVIDIA requests share a Redis-backed limiter configured by `NVIDIA_REQUESTS_PER_MINUTE` (default `1`) across workers; analyze jobs are attempted once. These controls reduce request pressure but cannot guarantee avoiding provider rate limits or quota exhaustion. The built-in docs-only rule permits `unknown` CI status for README/docs/license/contributing-only changes; `pending` and `failing` checks still reject. `unknown` can also mean check data could not be retrieved, so GitHub branch protection remains authoritative and may still block the merge. `merge.minApprovals` applies only when a maintainer explicitly merges a functional PR; it is not an extra approval gate for non-functional auto-merge. Rules rejection blocks the PR; rule evaluation errors go to human review. The sequence model ranks functional PRs only; an empty functional queue is saved as an empty plan without making an empty-input LLM request.
