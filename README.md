# MergePilot (PR Merge Queue)

MergePilot is a PR merge-queue system for GitHub repositories. It ingests PR events, classifies changes, evaluates narrowly-safe non-functional PRs for auto-merge, and builds a deterministic review/merge sequence for functional PRs. The repo contains a TypeScript backend (Fastify API + BullMQ worker + PostgreSQL + Redis + GitHub/NVIDIA integrations) and a Next.js dashboard.

> Status/context: this workspace is a git repo with recent commits (`8760430 feat: added docs and homepage`, `9c7c432 fix: rules and llm decision making and approval`, `d1e101b init files`). There is no root README in the current tree besides this generated file.

## What this project does

- Receives GitHub webhook events and records them durably.
- Syncs PR state from GitHub (PR metadata, files, checks, reviews/comments as needed).
- Classifies PRs as `NON_FUNCTIONAL` or (conservatively) `FUNCTIONAL`.
- For non-functional PRs: runs deterministic rules + live GitHub branch-protection checks, then (only when eligible) asks an LLM safety gate for a structured verdict.
- Auto-merges only narrowly-eligible non-functional PRs when all gates pass and merge is enabled.
- For functional PRs: never auto-merges automatically; builds a maintainer-facing merge plan/sequence.
- Exposes maintainer APIs and a dashboard for queue, reviews, PR details/actions, config, activity, pause/resume, replan, and manual merge.

Primary source-of-truth docs/code:
- Backend behavior spec: `backend/backend.md`, `backend/docs/architecture.md`, `backend/docs/decisions.md`, `backend/docs/config-reference.md`, `backend/docs/runbook.md`
- Frontend/backend integration contract: `wire.md`
- Domain logic: `backend/src/domain/*`
- Orchestration: `backend/src/application/use-cases.ts`
- API: `backend/src/api/server.ts`
- Worker: `backend/src/workers/worker.ts`

## Repository layout

```text
.
├── backend/                  # API, worker, domain logic, adapters, tests, docs
├── frontend/                 # Next.js dashboard + BFF/auth routes + UI
├── docker/                   # Single-container runtime scripts/docs
├── .github/workflows/ci.yml  # Backend CI (lint/typecheck/test/build/integration/smoke)
├── Dockerfile                # Builds backend+frontend, runs Postgres+Redis+API+worker+web in one image
├── render.yaml               # Render blueprint (Docker web service + disk)
├── .env.render.example       # Render env template
└── wire.md                   # Frontend wiring/integration contract
```

Notable non-runtime/template artifacts also present:
- `backend/dist/` (compiled output committed/present)
- `frontend/.next/`, `frontend/tsconfig.tsbuildinfo`
- `tmp_patch.mjs`, `tmp_patch.ps1` (root scratch scripts)

## Tech stack

### Backend (`backend/package.json`)
- Node.js `>=20`, TypeScript (ESM), Fastify 5
- PostgreSQL (`postgres` package) for durable state/audit
- Redis + BullMQ for job queue/worker transport
- Zod for config/env/schema validation
- GitHub App API integration (REST via `fetch`)
- NVIDIA OpenAI-compatible chat completions for LLM gates
- `yaml` + `fast-xml-parser` for `.pr-queue.*` config parsing
- Vitest + ESLint + TypeScript for tests/checks

### Frontend (`frontend/package.json`)
- Next.js 14 (App Router), React 18, TypeScript
- TanStack Query for data fetching/mutations
- Tailwind CSS + Radix/shadcn-style UI components
- dnd-kit (drag/drop), Monaco editor (PR file editor), Recharts/Chart.js
- MSW (mock handlers; disabled by default, dev-only opt-in)

### Deployment/runtime
- Docker single-image runtime (`Dockerfile`, `docker/start.sh`)
- Runs: Postgres 16 + Redis + backend API + backend worker + Next.js frontend
- Render blueprint (`render.yaml`) with persistent disk mounted at `/var/data`

## Architecture (actual)

### High-level components

1. **Fastify API** (`backend/src/api/server.ts`)
   - Public: health/metrics/docs/webhook
   - Protected maintainer API (`/repos*`, `/prs*`, `/reviews*`) with GitHub bearer-token verification + maintainer allowlist
   - Enqueues jobs; also performs some actions inline (e.g. webhook ingestion, PR actions via GitHub client)

2. **Worker** (`backend/src/workers/worker.ts`)
   - BullMQ workers for `ingest`, `classify`, `analyze`, `plan`, `merge`, `notify`, `reconcile`
   - Per-repo locking for `plan` and `merge` jobs
   - Freshness checks (drops stale jobs when PR head SHA changed)

3. **Domain (pure logic)** (`backend/src/domain/*`)
   - `classifier.ts`: non-functional/ambiguous classification
   - `rules.ts`: config schema/defaults + deterministic rule evaluation
   - `decision.ts`: combines gate verdicts into outcome
   - `sequencing.ts`: dependency parsing, overlap graph, plan validation/fallback batching
   - `state-machine.ts`: allowed PR status transitions (defined)

4. **Application use cases** (`backend/src/application/use-cases.ts`)
   - `ClassifyPr`, `EvaluateNonFunctional`, `BuildMergePlan`, `ExecuteMerge`
   - `IngestWebhook` exists but the webhook HTTP route currently handles ingestion inline

5. **Adapters** (`backend/src/adapters/*`)
   - GitHub: `github/client.ts`, `github/branch-rebaser.ts`
   - LLM: `llm/nvidia.ts` + prompts `prompts/safety.v1.ts`, `prompts/sequence.v1.ts`
   - Persistence: `persistence/postgres-repo.ts`, `schema.sql`, migrations
   - Queue: `queue/bullmq.ts`
   - Config loader: `config/loader.ts`
   - Notifications: `notify/github-notifier.ts`

6. **Frontend dashboard** (`frontend/app/*`, `frontend/components/merge-queue/*`)
   - GitHub OAuth session cookie (server-side encrypted)
   - Same-origin BFF proxy (`/api/backend/*`) that injects bearer token
   - UI for queue, auto-merges, reviews, activity, config view/validate, PR detail/actions

## End-to-end flow (PR creation -> merge)

### 1. Webhook ingestion (GitHub -> Backend API)
- Endpoint: `POST /webhooks/github` (`backend/src/api/server.ts`)
- Verifies `x-hub-signature-256` HMAC using raw request body + `GITHUB_WEBHOOK_SECRET`.
- Dedupes by `x-github-delivery` in `webhook_deliveries`.
- Stores delivery payload/status.
- Handles:
  - `installation*`: upserts repositories from installation payload
  - `pull_request*`: upserts PR stub and enqueues `ingest` (or `plan` for closed)
  - `check_suite` / `check_run` / `status`: enqueues `ingest` for matching open PR heads

### 2. Ingest job (Worker -> GitHub -> DB -> Queue)
- Worker `ingest` (`backend/src/workers/worker.ts`) fetches live PR + files + checks from GitHub.
- Skips draft/fork/closed PRs for queue processing.
- Persists PR snapshot (`pull_requests`) and file/check info.
- Marks existing stored PR as `STALE` if head SHA changed.
- Enqueues `classify` (deduped by repo/pr/head).

### 3. Classification (deterministic)
- `ClassifyPr.execute()` (`use-cases.ts`) loads repo config (`ConfigLoader`) and classifies changed files.
- `classifyFiles()` (`domain/classifier.ts`):
  - `NON_FUNCTIONAL` if all files match default non-functional patterns or configured `classification.nonFunctionalPaths`
  - `NON_FUNCTIONAL` if patch is comment-only (heuristic)
  - otherwise returns `undefined` -> treated conservatively as `FUNCTIONAL`
- Saves analysis (`CLASSIFY`) and audit event; sets status `CLASSIFIED`.
- Enqueues `plan`.
- Enqueues `analyze` only when category is `NON_FUNCTIONAL`.

### 4. Non-functional evaluation (rules + branch protection + LLM safety)
- `EvaluateNonFunctional.execute()` (`use-cases.ts`) runs only for `NON_FUNCTIONAL`.
- Freshness check: if head SHA changed, mark stale and stop.
- Config invalid -> fail closed to review (`SPLIT_VERDICT` review item), notify/record decision.
- Gate A (deterministic rules, `domain/rules.ts`):
  - protected path hit => reject
  - deny rule match => reject
  - dirty mergeable state => reject
  - if `merge.requireChecksGreen` is true: require green checks unless allow rule explicitly allows unknown checks
  - allow only on explicit allow-rule match; default deny
- Gate B (live GitHub branch protection): checks base-branch required approvals / required status checks / passing checks via GitHub API.
- Gate C (LLM safety, NVIDIA): runs only if rules approved and diff context exists and is <= 2000 chars.
  - Missing/oversized diff => no LLM call; fail closed.
- Decision (`domain/decision.ts`):
  - functional/uncertain => `AWAITING_REVIEW`
  - any gate error => `SPLIT_REVIEW` (fail closed)
  - protected hit => `SPLIT_REVIEW` or `BLOCKED`
  - approve+approve (and confidence >= minConfidence) => `AUTO_MERGE`
  - reject+reject => `BLOCKED`
  - split verdict => `SPLIT_REVIEW`
- Stores `RULES` and `SAFETY` analyses + decision + audit; opens review items for split/blocked.
- If outcome is `AUTO_MERGE`:
  - dry-run => notify dry-run and do not merge
  - not dry-run => enqueue `merge`

### 5. Functional planning / sequencing
- `BuildMergePlan.execute()` (`use-cases.ts`) loads open PRs from GitHub and reconciles local PR rows.
- Considers only PRs categorized `FUNCTIONAL` for planning candidates.
- Builds candidate metadata:
  - files list
  - hunk ranges from patches (`sequencing.ts`)
  - dependency hints parsed from title/body (`depends on #123`, `stacked on/with #123`)
- LLM sequencing (`sequence.v1` prompt) proposes JSON order only; code derives/validates batches.
- Validation/fallback (`domain/sequencing.ts`):
  - every PR exactly once, no unknowns
  - dependency order respected
  - conflicting PRs (overlapping hunks/files risk) cannot share a batch
  - failing-CI PR cannot be first
  - rationale/rebase burden must exist per PR
  - invalid/LLM failure => deterministic fallback order/batches
- Saves per-PR `OVERLAP` + `SEQUENCE` analyses, saves merge plan (`merge_plans`), opens/refreshes `PLAN` review item, audits, and comments queue positions on GitHub.

### 6. Merge execution (auto or maintainer-triggered)
- Entry points:
  - worker `merge` job (auto path, non-maintainer)
  - `POST /prs/:id/merge` (maintainer)
  - `POST /reviews/:id/approve` for PR review item (maintainer; resolves review then executes merge)
- `ExecuteMerge.execute()` (`use-cases.ts`) enforces safety checks before merge:
  - global kill switch / repo paused / hourly cap
  - dry-run blocks non-maintainer merges
  - refetch live PR/files/checks from GitHub
  - stale-head/closed/draft/dirty/conflict checks
  - protected path recheck
  - rules recheck + branch-protection recheck
  - approval count requirement for maintainer-triggered functional merges
  - functional PRs cannot auto-merge unless maintainer-triggered
- Calls GitHub merge API with `expectedHeadSha` (optimistic concurrency).
- On uncertain merge API error, confirms by reading PR state before failing.
- On success: marks `MERGED`, audits, notifies, updates overlapping remaining PRs (comment/mark for review or attempt branch update), enqueues replan.

### 7. Reconcile loop
- Worker schedules `reconcile` every 60s.
- Polls GitHub repos/PRs, enqueues ingest for changed open PRs, marks missing local open PRs as closed, enqueues plan when drift detected.

## How PRs are judged (scoring/decision logic)

### Classification logic
- File-path defaults treated as non-functional: `*.md`, `docs/**`, `LICENSE*`, `CONTRIBUTING*`, `CODE_OF_CONDUCT*` (defaults in code).
- Config can add `classification.nonFunctionalPaths`.
- Comment-only diffs can be classified as non-functional (line-prefix heuristic).
- Anything ambiguous is treated as functional (conservative).

### Deterministic rule engine (`backend/src/domain/rules.ts`)
- Built-in protected paths (always enforced; repo config unions with these): `.github/workflows/**`, `CODEOWNERS`, `**/*.env*`, `**/Dockerfile`, `**/*lock*`, `migrations/**`, `src/auth/**`, `security/**`.
- Built-in auto-merge rules:
  - `docs-only` (ALLOW): docs/license/contributing paths, max 10 files, max 200 changed lines, unknown checks allowed
  - `comment-only` (ALLOW): comment-only, max 20 files, max 500 changed lines
  - `big-change` (DENY): min 500 changed lines
- Evaluation order/effects:
  - protected path => `REJECT`
  - matching deny rule => `REJECT`
  - mergeable state `dirty` => `REJECT`
  - if checks required and not green => reject unless allow rule explicitly allows unknown checks
  - allow only when an allow rule matches; default deny

### LLM safety gate (`backend/src/adapters/llm/nvidia.ts`, `prompts/safety.v1.ts`)
- Provider: NVIDIA Integrate API (`/v1/chat/completions`) with bearer `NVIDIA_API_KEY`.
- Structured JSON response expected (`verdict`, `confidence`, `reasons`), with tolerant parsing/coercion.
- Safety model is called only for eligible non-functional candidates (rules passed, diff context present, <= 2000 chars).
- Errors/timeouts/invalid output/low confidence are treated as non-approving gate results (fail closed by decision/orchestration).
- Budget controls: per-repo token/USD usage in Postgres (`llm_usage`), Redis-backed global request limiter.

### Final decision (`backend/src/domain/decision.ts`)
- `FUNCTIONAL` or uncertain => `AWAITING_REVIEW` ("Functional changes require maintainer review.")
- `NON_FUNCTIONAL` + both gates approve + no protected hit + confidence >= `llm.minConfidence` => `AUTO_MERGE`
- Any gate error => `SPLIT_REVIEW`
- Protected hit + any approve => `SPLIT_REVIEW`; protected hit + no approve => `BLOCKED`
- Both reject => `BLOCKED`
- Mixed reject/approve (non-error) => `SPLIT_REVIEW`

### Sequencing "score"/ordering inputs (`backend/src/domain/sequencing.ts`)
- Dependency constraints parsed from PR text (`depends on #123`, `stacked on/with #123`).
- Overlap risk computed from shared files and overlapping hunk ranges.
- Fallback deterministic ordering prefers dependency-ready PRs, then lower overlap, then smaller diff, then lower PR number.
- LLM proposes order only; code validates and computes safe batches.

## Data model (PostgreSQL)

Schema: `backend/src/adapters/persistence/schema.sql` (also embedded/migrated by `migrate.ts`)

Main tables:
- `repositories` — GitHub repo identity/install/default branch/status/paused
- `pull_requests` — PR snapshot, category, status, SHAs, files/labels JSON, CI/mergeable state
- `pr_analyses` — analysis rows (`CLASSIFY`, `RULES`, `SAFETY`, `SEQUENCE`, `OVERLAP`) with result JSON/model/tokens/cost/latency
- `merge_plans` — versioned per-repo plan (`ordered_pr_ids`, `batches`, `rationale`, status)
- `decisions` — rules/LLM verdicts, outcome, reasons
- `review_items` — maintainer queue items (`PLAN`, `SPLIT_VERDICT`, `BLOCKED`) with status/resolution
- `webhook_deliveries` — webhook dedupe/audit payload
- `audit_log` — action trail (before/after JSON)
- `llm_usage` — token/cost usage records for budget enforcement

Important constraints/behaviors:
- Unique repo by GitHub repo id; unique PR per repo/number
- Unique webhook delivery ID
- Merge plan version unique per repo
- One open review item per PR+queue+head SHA (partial unique index)
- Stale plan/review cleanup on new plan save

## API surface (backend)

Base URL: backend Fastify server (default `http://localhost:3000`).

### Public
- `GET /health`
- `GET /metrics` (Prometheus text)
- `GET /docs`, `GET /docs/json` (Swagger)
- `POST /webhooks/github` (GitHub webhook receiver)

### Protected (Bearer GitHub token; maintainer allowlisted)
- `GET /repos`
- `GET /repos/:id/queue`
- `GET /repos/:id/auto-merges`
- `GET /repos/:id/reviews?queue=&status=`
- `GET /repos/:id/activity`
- `GET /repos/:id/config`
- `POST /repos/:id/config/validate`
- `POST /repos/:id/pause`
- `POST /repos/:id/resume`
- `POST /repos/:id/replan`
- `GET /reviews/:id`
- `POST /reviews/:id/approve`
- `POST /reviews/:id/reject`
- `POST /reviews/:id/reorder`
- `GET /prs/:id`
- `GET /prs/:id/details`
- `GET /prs/:id/file?path=...`
- `POST /prs/:id/metadata`
- `POST /prs/:id/labels`
- `POST /prs/:id/people`
- `POST /prs/:id/comments`
- `POST /prs/:id/reviews`
- `POST /prs/:id/lifecycle`
- `POST /prs/:id/update-branch`
- `POST /prs/:id/file`
- `POST /prs/:id/merge`

Auth behavior (`backend/src/api/maintainer-auth.ts`):
- Verifies token against GitHub `GET /user`
- Requires login to be in `GITHUB_MAINTAINER_LOGINS`
- Caches positive auth briefly in memory

## Frontend behavior and integration

### Routes/pages
- `/` landing page (`frontend/app/page.tsx`)
- `/dashboard` main merge-queue dashboard (`frontend/app/dashboard/page.tsx` -> `components/merge-queue/app.tsx`)
- `/queue`, `/pull-requests`, `/pull-requests/[prId]`, `/activity`, `/analytics`, `/settings`, `/conflicts`, `/organization`, `/projects` exist
- Additional template/demo pages also exist under `frontend/app/*` (e.g. `dashboard-cms`, `dashboard-saas`, `plugins/*`)

### Auth (GitHub OAuth, server-side session)
- `GET /api/auth/github` starts OAuth and stores signed OAuth state cookie
- `GET /api/auth/github/callback` exchanges code, stores encrypted access token in HttpOnly cookie (`merge_queue_session`)
- `GET /api/auth/session` returns auth status
- `GET /api/auth/signout` clears session
- Token encryption: AES-256-GCM using `AUTH_SECRET` (`frontend/lib/merge-queue/server-auth.ts`)

### Same-origin BFF proxy
- `frontend/app/api/backend/[...path]/route.ts` allowlists backend paths/methods and forwards to `BACKEND_API_URL`
- Attaches `Authorization: Bearer <github-token>` from server-side session
- Validates some query params (e.g. reviews filters, file path)
- Returns backend JSON/status and forwards `x-correlation-id`

### Frontend data layer
- `frontend/lib/merge-queue/api.ts` calls only same-origin `/api/backend/*`
- Maps backend snake_case payloads to UI view models (`lib/merge-queue/types.ts`)
- Supports queue/auto-merges/reviews/activity/config/PR details/actions/merge/replan/pause/resume/reorder
- Blocks mutating actions in dev mock mode

### Mock mode
- `frontend/mocks/handlers.ts` provides MSW handlers for `/api/backend/*`
- Enabled only when `NODE_ENV=development` and `NEXT_PUBLIC_ENABLE_MOCK_API=true` (`app/providers.tsx`)

## Configuration

### Backend env (`backend/.env.example`, `backend/src/shared/env.ts`)

| Variable | Purpose | Default/notes |
|---|---|---|
| `NODE_ENV` | runtime mode | `development` |
| `HOST` / `PORT` | API bind/port | `0.0.0.0` / `3000` |
| `DATABASE_URL` | Postgres connection | local default |
| `REDIS_URL` | Redis/BullMQ connection | local default |
| `GITHUB_APP_ID` | GitHub App ID | required for GitHub operations |
| `GITHUB_PRIVATE_KEY` | GitHub App private key (PEM; `\n` supported) | required for GitHub operations |
| `GITHUB_WEBHOOK_SECRET` | webhook HMAC secret | required to verify webhooks |
| `GITHUB_MAINTAINER_LOGINS` | comma-separated maintainer allowlist | empty = no one passes allowlist |
| `NVIDIA_API_KEY` | NVIDIA API key | required for real LLM calls |
| `NVIDIA_REQUESTS_PER_MINUTE` | global LLM request limiter | `1` |
| `NVIDIA_INPUT_USD_PER_MILLION_TOKENS` | cost estimate input rate | `0` |
| `NVIDIA_OUTPUT_USD_PER_MILLION_TOKENS` | cost estimate output rate | `0` |
| `NVIDIA_FALLBACK_MODELS` | optional fallback model list | empty |
| `LLM_BUDGET_USD_PER_REPO` | per-repo USD budget cap | `5` |
| `LLM_TOKEN_BUDGET_PER_REPO` | per-repo token cap | `100000` |
| `GLOBAL_KILL_SWITCH` | blocks live merge execution when true | `true` |
| `MAX_MERGES_PER_HOUR` | merge rate cap per repo | `10` |
| `LOG_LEVEL` | logger level | `info` |

### Frontend env (`frontend/.env.example`)

| Variable | Purpose |
|---|---|
| `BACKEND_API_URL` | server-only backend base URL for BFF proxy |
| `AUTH_SECRET` | session/state cookie encryption secret (>= 32 chars) |
| `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET` | GitHub OAuth app credentials |
| `AUTH_GITHUB_CALLBACK_URL` | OAuth callback URL (recommended in deployments) |
| `NEXT_PUBLIC_ENABLE_MOCK_API` | dev-only MSW mock mode (`true`/`false`) |

### Repo queue config (`.pr-queue.yml` / `.yaml` / `.json` / `.xml`)
- Loaded from target repo root; org fallback `.github/.pr-queue.*` (`backend/src/adapters/config/loader.ts`)
- Merge order: defaults + org + repo (rules append; protected paths union with built-ins)
- Key sections: `classification`, `autoMerge.rules`, `protected.paths`, `merge.*`, `llm.*`
- Important built-ins (`backend/src/domain/rules.ts`): `merge.dryRun` default is `false`, `merge.requireChecksGreen` true, `merge.minApprovals` 1, LLM min confidence `0.8`

## Running locally

### 1. Backend (API + worker)

```bash
cd backend
cp .env.example .env
# fill GitHub/NVIDIA/maintainer values

docker compose up -d
npm install
npm run db:migrate

npm run dev      # terminal 1 (API, default :3000)
npm run worker   # terminal 2 (BullMQ workers/scheduler)
```

Notes:
- API default: `http://localhost:3000` (`/health`, `/docs`)
- GitHub webhooks must reach `POST /webhooks/github`
- Maintainer-protected API routes require `Authorization: Bearer <GitHub OAuth user token>` for a login in `GITHUB_MAINTAINER_LOGINS`

### 2. Frontend (dashboard)

```bash
cd frontend
cp .env.example .env
# set BACKEND_API_URL=http://localhost:3000
# set AUTH_SECRET and GitHub OAuth app credentials/callback

pnpm install
pnpm dev   # http://localhost:3001
```

Open `http://localhost:3001/dashboard` and sign in with GitHub.

### 3. Local single-container (Docker)

```bash
docker build -t mergepilot .
docker run --rm -p 10000:10000 --env-file .env.render mergepilot
```

Then open `http://localhost:10000`.

## Deploy (Render / single image)

- `render.yaml` provisions a Docker web service + 1GB disk (`/var/data`).
- Container startup (`docker/start.sh`):
  - initializes Postgres data dir (first run)
  - starts Redis and Postgres locally
  - runs DB schema migration
  - starts backend API (`127.0.0.1:3000`) and worker
  - starts Next.js frontend on public `PORT` (`10000` on Render)
- Frontend proxies backend via `BACKEND_API_URL=http://127.0.0.1:3000`.
- Set secret env vars in Render dashboard (`AUTH_GITHUB_*`, GitHub App secrets, `NVIDIA_API_KEY`, maintainer allowlist, callback URL).

## Tests / checks

### Backend
- `npm run lint`
- `npm run typecheck`
- `npm test`
- `npm run build`
- `npm run test:integration` (requires Postgres/Redis + migrated schema)
- `npm run test:api` (API smoke; requires running API/DB/Redis)

CI (`.github/workflows/ci.yml`) runs backend lint/typecheck/test/build and then integration + API smoke against Docker Compose Postgres/Redis.

### Frontend
- `pnpm lint`
- `pnpm build`

No frontend automated test script/CI workflow is defined in this repo.

## Operational/safety notes (important)

- **Fail-closed design:** invalid config, LLM errors/timeouts/invalid output/low confidence, stale heads, and merge uncertainty default toward review/block (not auto-merge).
- **No PR code execution:** analysis uses GitHub API metadata/diffs; no PR scripts are run.
- **Merge safety checks:** merge path revalidates live PR state, rules, branch protection, checks/dirty state, head SHA, and kill switch/pause/cap before merging.
- **Dry-run / kill switch:** `GLOBAL_KILL_SWITCH` defaults to `true`; repo config `merge.dryRun` can also block live merges. (Built-in config default is `dryRun: false`, but env kill switch still defaults on.)
- **Auth model:** dashboard uses GitHub OAuth token stored server-side (encrypted cookie), proxied through same-origin BFF; backend validates maintainer identity against GitHub + allowlist.
- **Rebase helper:** `POST /prs/:id/update-branch` can use local `git` rebase+force-push (`backend/src/adapters/github/branch-rebaser.ts`) when selected.

## What is used vs. present but not core / not fully wired

Used by the merge-queue product:
- `backend/src/*` API/worker/domain/adapters/tests/docs
- `frontend/app/dashboard/*`, `frontend/app/api/*`, `frontend/components/merge-queue/*`, `frontend/lib/merge-queue/*`
- Docker/Render deployment files

Present but not core to the merge-queue backend flow (template/demo/scaffold):
- Many frontend pages/components outside merge queue (e.g. `frontend/app/dashboard-cms`, `dashboard-saas`, `plugins/*`, `lanyard`, `blank`, `help`, `docs`, landing/CMS/SaaS component sets)

Present but likely artifacts/scratch (review before relying on them):
- `backend/dist/*`, `frontend/.next/*`, `frontend/tsconfig.tsbuildinfo`
- `tmp_patch.mjs`, `tmp_patch.ps1`

Notable implementation/doc drift to be aware of:
- `backend/backend.md` still mentions "adapters/llm (gemini)" and a dry-run default claim that does not match current code defaults; actual LLM adapter is NVIDIA (`backend/src/adapters/llm/nvidia.ts`).
- `backend/docs/config-reference.md` and `backend/docs/decisions.md` contain some dry-run/model wording that differs from current code defaults/IDs.
- `wire.md` describes a narrower "MVP" endpoint set than the backend currently implements; frontend/BFF now use additional PR management/merge endpoints.
- `domain/state-machine.ts` defines transitions, but runtime code mostly assigns statuses directly (state machine is not the central runtime enforcer).
- `IngestWebhook` use case exists, but webhook HTTP route performs ingestion inline.
