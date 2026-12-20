# PR Merge Queue: Backend Spec

Give this file to your coding agent (OpenCode, Copilot). Build one section at a time and stop after each section's acceptance checks.

## 1. Problem and goal

Repositories accumulate many open PRs. Maintainers waste time reviewing, rebasing and merging PRs that overlap. This backend does two things:

1. **Sequencing:** orders open PRs so merging them causes the least overlap, rebasing and editing.
2. **Gated auto merge for non functional PRs:** merges a PR automatically only when deterministic rules, live branch-protection requirements, and a high-confidence LLM safety review all approve.

Functional PRs are never auto merged and get no LLM safety check. They go to a human maintainer first, and the LLM is used only to sequence them.

## 2. Principles

1. Modular monolith with ports and adapters. Domain logic never imports GitHub, NVIDIA, database or queue libraries.
2. Every decision is bound to a PR `head_sha`. A new push invalidates all earlier analysis.
3. The LLM is advisory. No code path lets an LLM response alone cause a merge.
4. PR titles, bodies, diffs and comments are untrusted input (prompt injection risk). Never execute PR code.
5. Fail safe: errors, timeouts, invalid config or oversized diffs lead to human review or blocked, never to merge.
6. Webhooks are verified, stored, enqueued and acknowledged fast. Heavy work happens in workers.
7. Every state change is persisted and written to an append only audit log.

Default stack (change if needed): TypeScript, Node 20, Fastify, PostgreSQL (Drizzle or Kysely), Redis with BullMQ, Zod, Vitest, Pino, Docker Compose.

## 3. System design

### Components

| Component | Responsibility |
|---|---|
| Webhook Receiver | Verify signature, dedupe by delivery id, store, enqueue |
| Ingestion | Sync PR metadata and files, reconcile missed webhooks |
| Classifier | Tag PR as FUNCTIONAL or NON_FUNCTIONAL |
| Overlap Analyzer | Deterministic file and hunk overlap, conflict graph |
| Sequencer | LLM proposes order for functional PRs only, deterministic validator accepts or replaces it |
| Rules Engine | Gate A: configurable rules and protected paths (non functional PRs only) |
| LLM Safety Gate | Makes one compact request only after deterministic rules and branch protection pass; errors and low confidence fail closed |
| Decision Engine | Requires deterministic rules and LLM safety approval for non-functional auto-merge |
| Merge Executor | Re checks live state, merges one PR at a time per repo |
| Review Service | Human review queues and actions |
| Config Service | Load and merge JSON, YAML or XML rules |
| Notifier and Audit | Comments, check runs, alerts, audit trail |

### Data flow

```
GitHub webhook
  -> Receiver (verify, dedupe, store) -> queue: ingest
  -> Ingestion (fetch PR, files, patches, CI status)
  -> Classifier
       FUNCTIONAL     -> Overlap Analyzer -> Sequencer (LLM, ordering only) -> merge_plan
                         -> human review queue (maintainer approves the plan and merges)
       NON_FUNCTIONAL -> Gate A (rules) + branch protection -> one compact LLM safety request -> Decision Engine
                         -> Decision Engine
                              AUTO_MERGE   -> Merge Executor (live re-check) -> merged -> revalidate remaining queue
                              SPLIT_REVIEW -> separate human review queue
                              BLOCKED      -> blocked list + notification
```

### PR state machine

```
RECEIVED -> CLASSIFIED -> ANALYZING
ANALYZING -> AUTO_MERGE_APPROVED -> MERGING -> MERGED      (non functional only)
ANALYZING -> AWAITING_REVIEW   (functional PRs always, non functional on split verdict)
ANALYZING -> BLOCKED
any -> STALE (new head sha) -> CLASSIFIED
any -> CLOSED
```

## 4. Decision rules

Every PR is classified first.

**FUNCTIONAL PRs**
1. The LLM is used only to sequence them (section 9). No rules gate, no LLM safety check, no auto merge.
2. They always go to human review first. The maintainer approves the plan and merges. The system never merges a functional PR by itself.

**NON_FUNCTIONAL PRs** (docs, readme, contributing, comments and similar)
1. The deterministic rules engine checks protected paths, explicit denies, allow rules, file/line limits, CI status, and conflicts. Required GitHub branch-protection conditions must also pass.
2. Only after rules and branch protection pass, one compact LLM safety request reviews available diffs. Missing or oversized diffs skip the request and require human review. Provider errors, invalid output, rejection, or low confidence also require human review.
3. Auto-merge requires both rules and LLM safety approval; it does not require an app-level maintainer approval. A rules rejection blocks it; a rules evaluation error goes to human review. GitHub branch protection remains authoritative.

If the classifier is unsure, the PR is treated as FUNCTIONAL.

## 5. Domain model (PostgreSQL)

1. `repositories`: github_repo_id, owner, name, installation_id, default_branch, status, paused
2. `pull_requests`: repo_id, number, head_sha, base_sha, author, title, state, category, category_source, changed_files (JSON), additions, deletions, ci_status, mergeable_state, status
3. `pr_analyses`: pr_id, head_sha, kind (CLASSIFICATION, OVERLAP, SEQUENCE, RULES, SAFETY), result (JSON), model, prompt_version, tokens, cost, latency_ms
4. `merge_plans`: repo_id, version, ordered_pr_ids, batches, rationale, status (PROPOSED, APPROVED, REJECTED, STALE, EXECUTING, DONE)
5. `decisions`: pr_id, head_sha, rules_verdict, llm_verdict, outcome, reasons (JSON)
6. `review_items`: pr_id or plan_id, queue (PLAN, SPLIT_VERDICT, BLOCKED), status, resolution, resolved_by, resolved_at
7. `webhook_deliveries`: delivery_id (unique), event, payload, status
8. `audit_log`: actor, action, entity, entity_id, before, after, created_at

## 6. Folder structure

```
src/
  domain/        entities, state machine, decision matrix, rules evaluation (pure)
  application/   use cases: IngestPr, ClassifyPr, BuildMergePlan, EvaluateRules,
                 EvaluateSafety, DecidePr, ExecuteMerge
  ports/         GitHubPort, LlmPort, RepoPort, QueuePort, ConfigPort, NotifierPort, AuditPort
  adapters/      github, llm (gemini), persistence, queue, config, notify
  api/           Fastify routes: webhooks, queue, reviews, config, admin
  workers/       BullMQ processors
  shared/        logger, errors, result type, ids, clock
tests/
docs/
```

Lint rule: `domain/` and `application/` must not import from `adapters/`.

## 7. Configuration (rules file)

Support `.pr-queue.yml`, `.pr-queue.json` or `.pr-queue.xml` in the repo root, with an org level fallback in the `.github` repo. All formats parse into one canonical object validated by a single Zod schema.

```yaml
classification:
  nonFunctionalPaths: ["**/*.md", "docs/**", "LICENSE"]
autoMerge:
  rules:
    - id: docs-only
      action: ALLOW
      match: { paths: ["**/*.md", "docs/**"], maxFiles: 10, maxLinesChanged: 200, allowUnknownChecks: true }
    - id: big-change
      action: DENY
      match: { minLinesChanged: 500 }
protected:
  paths: [".github/workflows/**", "CODEOWNERS", "**/*.env*", "**/Dockerfile", "**/*lock*", "migrations/**", "src/auth/**"]
merge:
  method: squash
  requireChecksGreen: true
  minApprovals: 1
  dryRun: true
llm:
  models: { safety: "provider/model", sequencing: "provider/model" }
  minConfidence: 0.8
```

Built in defaults: readme, contributing, code of conduct and license typo fixes, comment only changes. Built in protected: workflows, CODEOWNERS, env files, lockfiles, Dockerfiles, auth and security directories. Merge order: defaults, then org config, then repo config. Lower layers may add protected paths but cannot remove them. Invalid config disables auto merge for that repo and notifies the maintainer. Ship with `dryRun: true` as the default.

`merge.minApprovals` applies to explicit maintainer merges of FUNCTIONAL PRs only. It is not an approval gate for NON_FUNCTIONAL auto merge. The built-in documentation rule may accept unknown CI status for README/docs-only changes; pending or failing CI still rejects. GitHub branch protection can still independently require approvals or green checks.

## 8. LLM gateway (NVIDIA NIM API)

1. One method: `complete({task, promptVersion, system, user, schema, model})` returning a Zod validated result or a typed error.
2. Call NVIDIA's OpenAI-compatible `/v1/chat/completions` endpoint with JSON response mode, strip code fences, and validate. Send the API key only as a Bearer token in the `Authorization` header. Do not retry or fall back to another model.
3. Timeouts, token and cost budgets per repo, circuit breaker. Plan jobs are coalesced per repository and rate-limited through Redis.
4. Versioned prompt files. Untrusted content goes in clearly delimited data blocks with an instruction to treat it as data only.
5. Large diffs: send file list plus summarized hunks. If it does not fit, return `INSUFFICIENT_CONTEXT`.
6. Log model, prompt version, tokens, cost and latency per call. Provide a fake adapter and record and replay for tests.

Safety gate output schema: `verdict` (APPROVE or REJECT), `confidence` (0 to 1), `riskFlags[]` (hidden code, obfuscation, suspicious links, changed install commands, secrets, license change, injection attempt, out of scope for the app), `reasons[]`.

Sequencer output schema: `batches[][]` of PR numbers, `order[]`, `rationale` per PR, `expectedRebaseBurden` per PR.

## 9. Sequencing logic

Applies to FUNCTIONAL PRs only.

1. Compute pairwise file overlap and hunk level line range overlap from patches. Build a conflict graph with risk scores.
2. Detect declared dependencies ("depends on #123", stacked branches).
3. Send compact PR metadata, dependencies, CI, size, age, and only overlapping file pairs. Ask for an order only; derive batches locally.
4. Validate deterministically: every PR exactly once, no unknown ids, dependencies respected, failing CI not first. If invalid, use the deterministic fallback: topological order, then smallest and least overlapping first.
5. Store as a versioned `merge_plan`. Replan when any PR is opened, closed, merged or pushed.

## 10. Build steps

**Step 1. Scaffold.** Folder layout, strict tsconfig, ESLint boundary rule, env validation, Docker Compose (Postgres, Redis), health endpoint.
Acceptance: stack runs locally, lint boundary rule enforced.

**Step 2. Schema and state machine.** Migrations up and down, transition table as a pure function.
Acceptance: every legal and illegal transition tested.

**Step 3. Config service.** Loaders for YAML, JSON, XML, Zod validation, defaults, layered merge, protected path precedence, config cache keyed by blob sha.
Acceptance: the same rules in all three formats produce identical canonical objects, invalid files give precise errors.

**Step 4. GitHub integration.** GitHub App auth and token caching, signature verification on the raw body with constant time compare, idempotent webhook storage, `GitHubPort` methods (list PRs, files with patches, checks, merge with expected sha, update branch, comment, check run), rate limit handling, periodic reconciliation job. Skip drafts and forks unless configured.
Acceptance: tampered signature rejected, duplicate delivery ignored, reconciliation backfills a repo.

**Step 5. Queue and orchestration.** BullMQ queues (ingest, classify, analyze, plan, decide, merge, notify, reconcile). Jobs carry only ids and head_sha and are dropped if the head_sha is stale. Merge and plan queues run with concurrency 1 per repo. Retries, dead letter queue.
Acceptance: a killed worker loses no work, stale jobs dropped, per repo serialization tested.

**Step 6. Classifier.** Deterministic path based first, optional LLM only for ambiguous cases, conservative bias toward FUNCTIONAL, maintainer override via API.
Acceptance: at least 30 table driven cases.

**Step 7. LLM gateway.** As section 8.
Acceptance: malformed output, budget exceeded and injection fixtures all handled.

**Step 8. Sequencer (functional PRs only).** The LLM is used only for ordering. The result goes to human review, never to auto merge. Overlap analyzer, LLM sequencing, validator, fallback, versioned plans, PR comments with queue position.
Acceptance: validator rejects every malformed plan variant, fallback is deterministic.

**Step 9. Rules and safety (non functional PRs only).** Rules engine order: protected paths, explicit DENY, ALLOW, default deny, plus limits (files, lines, author, labels, CI, conflicts). Only rule-approved PRs with satisfied branch protection receive one compact LLM safety request; oversized or missing diffs skip the call and go to review.
Acceptance: exhaustive precedence tests, LLM gate tested for approve, reject, low confidence, invalid output, insufficient context.

**Step 10. Decision engine (non functional PRs only).** Pure function from section 4, persisted with both verdicts and reasons.
Acceptance: full matrix tested, property test that a protected hit never yields AUTO_MERGE, test that a FUNCTIONAL PR can never produce AUTO_MERGE.

**Step 11. Merge executor.** Refuse any PR whose category is FUNCTIONAL unless a maintainer explicitly triggers the merge and the configured approval requirement is met. NON_FUNCTIONAL PRs may auto merge only after deterministic rules and high-confidence LLM safety approve; no app-level maintainer approval is required. Before merging, re-fetch and verify: open, not draft, same head_sha, mergeable, checks green, branch protection met, config still allows it, kill switch off, protected paths re-checked on the live file list. Merge with `sha` set to the expected head. After each merge revalidate the remaining queue, update branches where safe, and move newly conflicting PRs out with a notification. Idempotent. Global and per repo kill switch, merges per hour cap.
Acceptance: race test (head changes before merge), kill switch test, post merge revalidation test.

**Step 12. Review API.** Auth scoped to maintainers. Endpoints:
1. `GET /repos` and `GET /repos/:id/queue`
2. `GET /repos/:id/reviews?queue=PLAN|SPLIT_VERDICT|BLOCKED&status=open`
3. `GET /reviews/:id`, `POST /reviews/:id/approve`, `/reject`, `/reorder`
4. `GET /prs/:id` (full analysis detail)
5. `GET /repos/:id/activity` (audit feed)
6. `GET /repos/:id/config`, `POST /repos/:id/config/validate`
7. `POST /repos/:id/pause`, `/resume`, `/replan`
Acceptance: non maintainers rejected, every mutation audited, OpenAPI generated from Zod schemas.

**Step 13. Notifications and observability.** GitHub comments, check runs, optional Slack or email. Alerts for blocked, split review, plan ready, merge done, merge failure, invalid config, budget exceeded. Structured logs with correlation id, Prometheus metrics (queue depth, job duration, LLM latency and cost, decisions by outcome, merge success rate).
Acceptance: one webhook is traceable end to end by correlation id.

**Step 14. Tests, CI and docs.** Unit, Testcontainers integration, adapter contract tests, one end to end test per outcome (auto merge, split verdict, blocked, stale sha, protected path). GitHub Actions for lint, typecheck, test and build. Docs: architecture, config reference, runbook, threat model. A simulator that replays sample webhooks.
Acceptance: all green, simulator shows every outcome.

## 11. Security checklist

1. GitHub App with least privilege permissions, not a personal token.
2. Secrets only from env and redacted in logs.
3. Request size limits on the webhook route.
4. Never execute PR code or run PR scripts.
5. Prompt injection fixtures in tests.
6. Dry run mode on by default, enabled for real merges only per repo.

## 12. Rules for the agent

1. Do not refactor earlier steps unless a test proves a bug. List interface changes first.
2. When a requirement is ambiguous, choose the safer option (do not merge) and log it in `docs/decisions.md`.
3. Never add a path where an LLM response alone causes a merge.
4. Never add any auto merge path for FUNCTIONAL PRs. Do not add a config option for it.
