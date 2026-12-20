# Frontend-to-Backend Wiring Instructions

This is the implementation brief for wiring the existing premade dashboard in `frontend/` to the existing backend in `backend/`. This file is the integration contract and implementation instruction; there is no separate `frontend/frontend.md` specification to depend on. Preserve the existing UI and adapt its data/authentication layer to the backend contract below. Do not scaffold a replacement dashboard, move the app out of `frontend/`, or invent endpoints, response fields, or successful behavior that the backend does not implement.

## 1. Goal and boundaries

Connect the existing PR Merge Queue dashboard to the REST API described below.

- Work in the existing Next.js app at `frontend/`. Keep its routes, layout, styling, and reusable UI components unless a small change is required for correct integration.
- Do not replace the premade UI with a newly scaffolded app. Keep the app at the `frontend/` root.
- Make the data-access, authentication, and API-contract changes in that existing app. Backend application changes are out of scope unless explicitly authorized; the PR-management endpoints below were added with user authorization.
- Do not move, rewrite, or add business logic to `backend/` as part of this frontend task.
- Read verdicts, classifications, categories, positions, statuses, reasons, rules, and sequencing from the API. Do not calculate them in the browser.
- Do not call GitHub's API from browser components. The backend calls GitHub for repository/PR data.
- Keep OAuth access tokens server-side. Do not put a GitHub access token in a `NEXT_PUBLIC_*` environment variable, browser storage, HTML, or client-side JavaScript.
- Keep dry-run behavior visible. A maintainer action is not proof that a merge succeeded; report success only after the backend returns a confirmed success response.
- Implement loading, empty, retryable error, unauthorized, non-maintainer, stale-review, and unavailable-backend states.
- Do not build unsupported features as if they work. The currently missing backend features are listed in Section 12.

## 2. Existing project locations and local development

The workspace has these relevant paths:

```text
backend/
  src/api/server.ts
  src/domain/
  src/application/
  src/adapters/
  docs/
  package.json
  .env.example
  docker-compose.yml
frontend/
  app/
  components/
  components/merge-queue/app.tsx
  lib/merge-queue/api.ts
  lib/merge-queue/types.ts
  mocks/handlers.ts
  package.json
wire.md
```

The existing frontend is a Next.js 14 App Router application using React 18, TypeScript, Tailwind, TanStack Query, `@dnd-kit` for ordering, Monaco for config editing, and MSW mocks. Its `app/page.tsx` and `app/dashboard/page.tsx` already render the merge queue UI through `components/merge-queue/app.tsx` and the existing dashboard layout. Preserve that experience; do not create a second app or a replacement set of dashboard pages.

Keep backend DTOs separate from UI-facing view models in `lib/merge-queue/api.ts` and `lib/merge-queue/types.ts`. Centralize typed mapping there rather than fabricating missing API data in UI components. Keep `mocks/handlers.ts` aligned with the backend contract.

The current `package.json` uses pnpm (`pnpm-lock.yaml`). Use the existing package manager and dependencies. Do not add a new UI framework or scaffold tooling.

The backend API defaults to `http://localhost:3000`. Start its dependencies and apply the database schema from the backend working directory:

```powershell
cd E:\pj1\backend
docker compose up -d
npm run db:migrate
npm run dev
```

Run the backend worker in another terminal:

```powershell
cd E:\pj1\backend
npm run worker
```

The backend needs its GitHub App, webhook, and `NVIDIA_API_KEY` settings for real PR processing. The NVIDIA key must remain server-side in `backend/.env`; never expose it through frontend environment variables. The maintainer login allowlist is configured by `GITHUB_MAINTAINER_LOGINS` as comma-separated GitHub logins. The current defaults leave live merging disabled (`GLOBAL_KILL_SWITCH=true`) and configuration dry-run enabled. Do not weaken either safeguard for frontend development.

Use server-only frontend environment variables such as:

```dotenv
BACKEND_API_URL=http://localhost:3000
AUTH_SECRET=<generate-a-unique-secret>
AUTH_GITHUB_ID=<GitHub-OAuth-client-id>
AUTH_GITHUB_SECRET=<GitHub-OAuth-client-secret>
```

Keep the real values outside source control. Configure the GitHub OAuth callback URL for the frontend deployment. Do not prefix `BACKEND_API_URL` or OAuth secrets with `NEXT_PUBLIC_`. Deploy the Next.js server and backend so the Next.js server can reach the backend URL.

For frontend development and verification, work from:

```powershell
cd E:\pj1\frontend
pnpm dev
```

The frontend dev script uses port `3001` so the backend can use its default port `3000`. MSW is enabled only with the explicit development flag `NEXT_PUBLIC_ENABLE_MOCK_API=true`; mock mode is read-only. Production must never silently use mocks.

## 3. Required authentication and request topology

### 3.1 Backend authentication contract

All routes beginning with `/repos`, `/reviews`, and `/prs` require:

```http
Authorization: Bearer <GitHub user OAuth access token>
```

The backend calls GitHub `GET https://api.github.com/user` for the supplied token and checks the returned login against `GITHUB_MAINTAINER_LOGINS`.

Backend authentication responses:

| HTTP | Meaning | Frontend behavior |
|---|---|---|
| `401` | Missing/invalid bearer token, or GitHub says the token is invalid | Start/restart sign-in; do not retry automatically forever |
| `403` | Authenticated GitHub user is not in the backend allowlist | Show an access-denied page; do not offer dashboard actions |
| `503` | Allowlist is empty or GitHub identity could not be verified | Show a service/configuration error with a bounded retry |

Do not implement an independent frontend allowlist that disagrees with the backend. A successful GitHub login is not enough: the backend's allowlist decision is authoritative.

### 3.2 Use a same-origin Next.js BFF

The backend does not register CORS middleware. Therefore, do not have browser components call `http://localhost:3000` directly. Use Next.js Route Handlers (or equivalent server-only BFF functions):

1. The browser calls a same-origin Next.js route such as `/api/backend/repos`.
2. The Next.js server reads the authenticated user's server-side session.
3. The server obtains the GitHub OAuth access token from that session.
4. The server calls `BACKEND_API_URL` with `Authorization: Bearer <token>`.
5. The Next.js server returns the backend JSON and status to the browser.

Keep the GitHub token in an encrypted/server-managed session or secure server-side token store. Use `HttpOnly`, `Secure` in production, and appropriate `SameSite` cookie settings for the session. Never forward cookies from the browser to the backend or expose the GitHub token in a response.

The existing login pages are UI only; the current frontend dependencies do not include an OAuth/session implementation. Wire the existing sign-in experience to a real GitHub OAuth flow and secure server-side session. Request only the GitHub identity scope needed to call `/user` (normally `read:user`); repository access is provided to the backend by its GitHub App. If OAuth credentials are not configured, show a clear sign-in/configuration error. Do not substitute a hardcoded maintainer token or skip backend authentication.

### 3.3 Shared backend API client

Implement a server-only API helper that:

- Joins `BACKEND_API_URL` and a relative backend path safely.
- Sends `Accept: application/json`.
- Sends `Authorization: Bearer <session GitHub token>` for protected backend routes.
- Sends `Content-Type: application/json` only when a request has a JSON body.
- Preserves the backend HTTP status and JSON error body; do not return a success-shaped fallback for errors.
- Reads `x-correlation-id` from backend responses and includes it in server logs/error details when useful.
- Does not retry mutations automatically. A retry of a merge/review mutation could repeat a user action.
- Uses bounded retries only for safe reads and transient network/`503` errors. Do not retry `401`, `403`, `404`, `409`, or validation errors automatically.

Expose only the frontend operations the dashboard needs through same-origin Next.js Route Handlers. These handlers must use a fixed allowlist of backend paths/methods; do not create an unrestricted URL-forwarding proxy. The browser-facing helper in `lib/merge-queue/api.ts` should call these same-origin handlers, never the backend host directly. Keep OAuth token retrieval and backend authorization headers in server-only code.

The backend's usual error response is:

```json
{ "error": "Human-readable message" }
```

Some endpoints return `{ "valid": false, "errors": [...] }` for validation errors. The webhook endpoint is machine-to-machine and must never be proxied from the dashboard.

### 3.4 Replace the existing placeholder API contract

The current `lib/merge-queue/api.ts` and `mocks/handlers.ts` do not represent the backend API. Correct these differences rather than preserving the placeholder requests:

| Existing placeholder behavior | Required backend integration |
|---|---|
| Browser-side `NEXT_PUBLIC_API_BASE_URL` points directly to the API | Browser calls same-origin BFF routes; only server code reads `BACKEND_API_URL` and attaches the GitHub bearer token |
| `GET /repos/:id/reviews?queue=current` | Use `queue=PLAN`, `SPLIT_VERDICT`, or `BLOCKED`, and `status=open` |
| Reorder uses a fabricated `plan-${repoId}` review ID and string PR IDs | Use the actual plan review item ID and the exact integer PR-number order from the active plan |
| Approve/reject sends decision JSON bodies | Send no request body to `/reviews/:id/approve` or `/reject` |
| `GET /prs/:id` is typed as a PR object | It returns `{ pr, analyses }`; `pr` is camelCase domain data and analyses are raw snake_case rows |
| Config validation sends `{ content: string }` and expects string errors | Parse YAML/JSON/XML text in the UI, then send the parsed canonical JSON object; handle `{ valid, errors }` |
| Config save, gate-by-gate decisions, and reopen are simulated | Those operations are not backend endpoints; disable or explain them instead of calling mock-only routes |
| Activity uses an `outcome` query parameter | The real endpoint has no filter; filter the bounded response locally |

Preserve the current component-facing UI models if useful, but make them honest projections of backend responses. Keep the raw API DTOs and mapper separate. Do not map fake values into the view model (for example, do not report an approver verdict, avatar, overlap, or persisted config that the backend did not return).

MSW may remain for local UI development and tests only. Update its route shapes and responses to match this guide, and use an explicit development/test flag rather than treating a missing browser-visible API URL as permission to use mocks. Never use mock data in a production build or present mock mutations as persisted backend changes.

### 3.5 Mapping backend DTOs into the existing dashboard

The current UI types in `lib/merge-queue/types.ts` are mock-oriented view models, not backend DTOs. Either revise those types or build a single explicit mapper. Use only fields present in the backend response:

| Existing UI concept | Backend source and mapping rule |
|---|---|
| Repository selector | Map `id`, `owner`, and `name` from `GET /repos`; `fullName` may be composed as `owner/name`. The API does not return a `maintainer` boolean; authorization comes from the authenticated BFF request. |
| Queue plan | Map the raw `plan` plus `pullRequests` from `/queue`. Handle `plan: null`. Use backend `status`, `created_at`, `batches`, `ordered_pr_ids`, `rationale`, `position`, and `batch`; do not invent plan statuses or reorder locally. |
| PR row/detail | Queue PR rows are snake_case; `/prs/:id` returns `{ pr, analyses }`, with `pr` camelCase. Keep the database PR ID distinct from the GitHub PR number. `changedFiles.length`, `additions`, and `deletions` can supply size display. |
| Category/status | Preserve the backend values (`FUNCTIONAL`, `NON_FUNCTIONAL`, and the `PrStatus` values in Section 6). Convert to lowercase only as a presentation adapter if existing components require it. |
| Position reason | Use `plan.rationale[String(pr.number)]` when present. Do not synthesize sequencing reasons. |
| Rules/AI verdict cards | Read current-head `RULES` and `SAFETY` analysis results when they exist. The API does not provide per-gate mutation actions; do not make those cards appear independently actionable. Do not show analyses from an older `head_sha` as current. |
| Decision/outcome | Use returned PR `status`, review `queue/status`, or recorded activity as appropriate. `/prs/:id` does not return a dedicated final-decision object. Do not infer a final verdict from missing analysis or display an invented `finalOutcome`. |
| Avatar, branch, update time, summary | These fields are not all supplied by the backend contract. Render only fields that are present; make UI fields optional or replace their display with an honest unavailable state. Never fill them with mock defaults. |
| Overlap list | Show only overlap details present in a current-head `OVERLAP` analysis result. No dedicated relation/list API exists. |
| Review cards | `/reviews` rows contain identifiers and review state, not embedded PR title/author/verdicts. Join them with `/queue` or `/prs/:id` data. A `PLAN` review is plan-level and may not have `pr_id`. |
| Activity/timeline | Map raw audit `action`, `actor`, `entity`, `entity_id`, `before`, `after`, and `created_at`. Action values are not guaranteed to match the mock's five `ActivityEvent.type` literals. Show a safe action summary rather than fabricating a normalized outcome. |
| Config editor | `GET /config` returns the canonical config object, not `{ content, dryRun, autoMerge }`. Serialize the object for editing and derive read-only displays from that config. Validation is not a save operation. |

If a current component requires a field the backend does not provide, change the view model/component to make the field optional or omit that element. Do not create mock values in the production mapper to satisfy required UI fields.

## 4. API base paths and public endpoints

There is no API version prefix. Use the backend base URL plus the exact paths below.

| Method | Path | Auth | Purpose / response |
|---|---|---|---|
| `GET` | `/health` | Public | `{ "status": "ok" }`. Liveness only; it does not prove Postgres, Redis, GitHub, or the worker are healthy. |
| `GET` | `/metrics` | Public | Prometheus text format. Do not use this as a dashboard JSON API. |
| `GET` | `/docs` | Public | Swagger UI for the backend's generated OpenAPI document. |
| `GET` | `/docs/json` | Public | Generated OpenAPI JSON. Useful during development, but its response schemas are currently mostly `unknown`; see Section 10. |
| `POST` | `/webhooks/github` | GitHub HMAC signature, not user OAuth | GitHub webhook receiver. Never call it from the frontend. |

Protected API calls must be made through the authenticated Next.js server layer in Section 3.

## 5. Protected endpoint inventory

### 5.1 Repositories

#### `GET /repos`

Returns an array of raw repository rows, ordered by owner and name. The current response uses database-style snake_case keys:

```json
[
  {
    "id": "12",
    "github_repo_id": "123456789",
    "owner": "example-owner",
    "name": "example-repo",
    "default_branch": "main",
    "status": "active",
    "paused": false
  }
]
```

Treat IDs as strings in frontend types. PostgreSQL `BIGINT` values are serialized as strings by the current driver. Use `id` for all backend `:id` route parameters; do not substitute `github_repo_id`.

#### `GET /repos/:id/queue`

Returns the current latest plan and open PR rows:

```json
{
  "plan": {
    "id": "45",
    "version": 3,
    "ordered_pr_ids": [21, 22],
    "batches": [[21], [22]],
    "rationale": {
      "21": "Lower overlap with the rest of the queue.",
      "22": "Depends on #21."
    },
    "status": "PROPOSED",
    "created_at": "2026-12-19T10:00:00.000Z"
  },
  "pullRequests": [
    {
      "id": "987654321",
      "repo_id": "12",
      "number": 21,
      "head_sha": "abc123",
      "base_sha": "def456",
      "author": "contributor",
      "title": "Update documentation",
      "state": "open",
      "category": "FUNCTIONAL",
      "changed_files": [],
      "additions": 10,
      "deletions": 2,
      "ci_status": "green",
      "mergeable_state": "clean",
      "status": "AWAITING_REVIEW",
      "position": 1,
      "batch": 1
    }
  ]
}
```

The example is illustrative; PR rows are raw database rows and can include additional columns such as `body`, `labels`, `base_branch`, `draft`, and `category_source`. Use these actual snake_case names when consuming this route. `position` and `batch` are 1-based; either can be `null` when the PR is not in the latest plan. PRs present in the plan are sorted by plan position; other PRs follow them, ordered by status and PR number.

Plan `ordered_pr_ids` are GitHub PR numbers despite the column name. Use `pullRequests[].number` to associate an entry with an order/batch. The batch array values are also PR numbers.

### 5.2 Review queue

#### `GET /repos/:id/reviews?queue=PLAN|SPLIT_VERDICT|BLOCKED&status=open`

Both query parameters are optional. `status` defaults to `open`. `queue` accepts `PLAN`, `SPLIT_VERDICT`, or `BLOCKED`. The response is an array of raw `review_items` rows:

```json
[
  {
    "id": "301",
    "pr_id": "987654321",
    "plan_id": null,
    "head_sha": "abc123",
    "queue": "SPLIT_VERDICT",
    "status": "open",
    "resolution": null,
    "resolved_by": null,
    "resolved_at": null
  }
]
```

`pr_id` is the stored GitHub PR database ID (string), not the PR number. `plan_id` is a plan database ID. For display details, fetch `GET /reviews/:id`, `GET /prs/:id`, and/or the repository queue as needed. Do not assume the review list embeds PRs or plan objects.

Stale review items have `status: "stale"` and are not returned by the default `status=open` query. They are invalidated when the PR head changes or a newer plan supersedes them.

#### `GET /reviews/:id`

Returns the raw review-item row, or JSON `null` if it does not exist. A missing item currently returns `200` with `null`, not `404`.

#### `POST /reviews/:id/approve`

No request body.

- For a plan review, marks the plan `APPROVED` and resolves the review item.
- For a PR review item, explicitly invokes the backend merge executor as the authenticated maintainer. On successful confirmed merge it resolves the review item.
- Returns `{ "ok": true }` on success.
- Returns `409` if the merge could not be confirmed; keep the item visible and show the backend error.
- Other merge precondition failures can surface through the backend error handler. Do not display a success toast unless the response is successful.

All destructive actions must be preceded by the frontend `ConfirmDialog`.

#### `POST /reviews/:id/reject`

No request body.

- For a PR review item, sets the PR status to `BLOCKED`.
- For a plan review, sets the plan status to `REJECTED`.
- Resolves the review item and records the authenticated GitHub login in the audit trail.
- Returns `{ "ok": true }` on success.

#### `POST /reviews/:id/reorder`

JSON body:

```json
{ "order": [21, 22] }
```

`order` must contain every planned PR number exactly once, with no unknown or duplicate numbers. Returns `{ "ok": true }` on success. A changed order leaves the plan review item open for the maintainer to approve afterward. Invalid order returns `422` with an error message. The backend checks the submitted list against the plan; the frontend must not silently drop IDs.

### 5.3 Pull-request detail and explicit merge

#### `GET /prs/:id`

`:id` is the stored PR database ID (`pullRequests[].id` or review `pr_id`), not the GitHub PR number. A missing PR currently returns HTTP `200` with JSON `null`.

Returns:

```json
{
  "pr": {
    "id": "987654321",
    "repoId": "12",
    "number": 21,
    "headSha": "abc123",
    "baseSha": "def456",
    "baseBranch": "main",
    "author": "contributor",
    "title": "Update documentation",
    "body": "Description",
    "labels": ["docs"],
    "createdAt": "2026-12-19T10:00:00.000Z",
    "fork": false,
    "state": "open",
    "draft": false,
    "category": "NON_FUNCTIONAL",
    "categorySource": "paths-or-comment-only",
    "changedFiles": [
      {
        "path": "README.md",
        "status": "modified",
        "additions": 10,
        "deletions": 2,
        "patch": "@@ ..."
      }
    ],
    "additions": 10,
    "deletions": 2,
    "ciStatus": "green",
    "mergeableState": "clean",
    "status": "AUTO_MERGE_APPROVED"
  },
  "analyses": [
    {
      "id": "501",
      "pr_id": "987654321",
      "head_sha": "abc123",
      "kind": "SAFETY",
      "result": {
        "verdict": "APPROVE",
        "reasons": [],
        "riskFlags": []
      },
      "model": "provider/model",
      "prompt_version": "safety.v1",
      "tokens": 120,
      "cost": "0.0012",
      "latency_ms": 400,
      "created_at": "2026-12-19T10:00:00.000Z"
    }
  ]
}
```

The `pr` object uses camelCase domain fields. `analyses` are raw database rows and use snake_case. Analysis kinds include `CLASSIFICATION`, `OVERLAP`, `SEQUENCE`, `RULES`, and `SAFETY`. `result` varies by analysis kind; display it as backend-provided data and do not compute a new verdict in the frontend.

#### `GET /prs/:id/details`

Returns the current GitHub PR, current changed-file patches, commits, checks, reviews, conversation comments, inline review comments, repository identity, and analysis rows. This is the live detail-page response; `:id` remains the stored PR database ID.

#### `GET /prs/:id/file?path=...`

Returns `{ "path", "content", "sha", "headSha", "status" }` only for a file in the PR's current changed-file list. The frontend must URL-encode the path query value. Direct file editing is not available for fork PRs.

#### PR management mutations

All mutations below require maintainer authentication and use the GitHub App installation's repository permissions:

| Method and path | Request body | Behavior |
| --- | --- | --- |
| `POST /prs/:id/metadata` | `{ "title"?: string, "body"?: string }` | Edit title and description. |
| `POST /prs/:id/labels` | `{ "labels": string[] }` | Replace the complete label set. |
| `POST /prs/:id/people` | `{ "assignees": string[], "reviewers": string[], "teams": string[], "milestone": number \| null }` | Synchronize assignees, requested reviewers/teams, and milestone. |
| `POST /prs/:id/comments` | `{ "body": string }` | Add a PR conversation comment. |
| `POST /prs/:id/reviews` | `{ "body": string, "event": "APPROVE" \| "REQUEST_CHANGES" \| "COMMENT" }` | Submit a PR review. |
| `POST /prs/:id/lifecycle` | `{ "action": "draft" \| "ready" \| "close" \| "reopen" }` | Change draft/review or open/closed state. |
| `POST /prs/:id/update-branch` | `{ "expectedHeadSha": string, "updateMethod": "merge" \| "rebase" }` | `merge` asks GitHub to update the branch using the repository's configured behavior. `rebase` rebases a same-repository branch onto the latest base and pushes with `--force-with-lease` pinned to `expectedHeadSha`; the UI must require confirmation. Fork PRs cannot be rebased. |
| `POST /prs/:id/file` | `{ "path": string, "content": string, "expectedHeadSha": string }` | Commit a file edit to the PR branch, only if the path is in the PR diff and the head SHA is unchanged. |

`Pull requests: write` is required for PR actions, `Issues: write` for labels/assignees/milestones/comments, and `Contents: write` for file edits and same-repository rebases. GitHub App permission changes must be approved for the installation. A stale head returns `409`; display the error and refresh rather than retrying the mutation automatically.

#### `POST /prs/:id/merge`

No request body. This explicit maintainer action supports functional PRs, which are never auto-merged. It still checks current GitHub state, head SHA, mergeability, checks, protected paths, approvals, branch protection, kill switch, repository pause state, and merge rate limit.

- Success: `{ "merged": true, "prId": "...", "headSha": "..." }`.
- Merge not confirmed: `409` with `{ "error": "Merge could not be confirmed; the pull request remains in review." }`.
- Other failures are returned as error responses; never infer a merge from a button click.

Use the repository queue's PR database ID. This is a POST and must always require confirmation.

### 5.4 Activity

#### `GET /repos/:id/activity`

Returns up to 500 raw audit rows, newest first. Fields include `id`, `actor`, `action`, `entity`, `entity_id`, `before`, `after`, and `created_at`; JSON payloads in `before` and `after` are action-specific.

There is currently no server-side outcome filter or PR-specific activity endpoint. For the frontend's outcome filter, filter the already-loaded bounded result set using `action` and `after` data; do not invent an unsupported query parameter. Keep this filtering presentation-only and explain if older events are outside the 500-row response.

### 5.5 Configuration and repository controls

#### `GET /repos/:id/config`

Returns the canonical merged configuration object. Layers are built-in defaults, organization config, then repository config. Protected default paths are additive and cannot be removed by repository configuration.

Object shape:

```json
{
  "classification": { "nonFunctionalPaths": ["**/*.md", "docs/**", "LICENSE"] },
  "autoMerge": {
    "rules": [
      {
        "id": "docs-only",
        "action": "ALLOW",
        "match": {
          "paths": ["**/*.md", "docs/**"],
          "maxFiles": 10,
          "maxLinesChanged": 200
        }
      }
    ]
  },
  "protected": { "paths": [".github/workflows/**", "CODEOWNERS"] },
  "merge": {
    "method": "squash",
    "requireChecksGreen": true,
    "minApprovals": 1,
    "dryRun": true
  },
  "llm": {
    "models": { "safety": "provider/model", "sequencing": "provider/model" },
    "minConfidence": 0.8
  }
}
```

Actual backend defaults are available in `backend/src/domain/rules.ts`; the API response is authoritative. Config files are loaded from `.pr-queue.yml`, `.pr-queue.yaml`, `.pr-queue.json`, or `.pr-queue.xml` in the repository root, with organization fallback files under `.github/`.

#### `POST /repos/:id/config/validate`

The request body must be a JSON object already parsed into the canonical config shape. The endpoint does **not** parse YAML/XML text submitted as a string.

Valid request response:

```json
{ "valid": true, "config": { "...": "normalized config" } }
```

Invalid request response uses HTTP `422`:

```json
{ "valid": false, "errors": [{ "code": "...", "path": ["..."], "message": "..." }] }
```

For the existing config editor, preserve its YAML/JSON/XML text-editing experience where possible. Parse the selected format into a canonical object before calling this endpoint; the current frontend manifest does not include YAML/XML parsers, so add only the parser dependencies needed to keep those formats, or explicitly limit validation to the formats the UI can parse. Show parse errors locally and backend validation errors inline.

#### Repository control actions

| Method/path | Body | Success response | Other behavior |
|---|---|---|---|
| `POST /repos/:id/pause` | None | `{ "paused": true }` | `404` if repository missing |
| `POST /repos/:id/resume` | None | `{ "paused": false }` | `404` if repository missing |
| `POST /repos/:id/replan` | None | `{ "queued": true }` | `404` if repository missing; plan creation is asynchronous |

Require confirmation for pause/resume/replan according to the UX spec. Refresh queue/review data after each successful action.

## 6. Types to define in the frontend

Create frontend-owned TypeScript API types for the currently observed response contract. Keep raw SQL row types distinct from the camelCase PR domain type. Do not claim generated OpenAPI types are complete until the backend exposes concrete response schemas.

Useful literal unions:

```ts
type PrCategory = 'FUNCTIONAL' | 'NON_FUNCTIONAL';
type PrStatus =
  | 'RECEIVED'
  | 'CLASSIFIED'
  | 'ANALYZING'
  | 'AUTO_MERGE_APPROVED'
  | 'MERGING'
  | 'MERGED'
  | 'AWAITING_REVIEW'
  | 'BLOCKED'
  | 'STALE'
  | 'CLOSED';
type GateVerdict = 'APPROVE' | 'REJECT' | 'ERROR';
type DecisionOutcome = 'AUTO_MERGE' | 'SPLIT_REVIEW' | 'BLOCKED' | 'AWAITING_REVIEW';
type ReviewQueue = 'PLAN' | 'SPLIT_VERDICT' | 'BLOCKED';
type CiStatus = 'green' | 'failing' | 'pending' | 'unknown';
```

Define separate response types for:

- `RepositoryRow` (snake_case from `GET /repos`)
- `QueuePlan` and `QueuePullRequestRow` (snake_case PR row plus `position`/`batch`)
- `ReviewItemRow` (snake_case)
- `PullRequestDetail` (camelCase `pr` plus raw analysis rows)
- `ActivityAuditRow` (snake_case audit row with unknown JSON payload)
- `CanonicalQueueConfig`
- API error and config-validation error responses

Use `unknown` for action-specific analysis/audit JSON and narrow it with safe runtime guards before rendering. Do not use `any` for response data.

## 7. Frontend page-to-API wiring

### Queue page

1. Fetch `GET /repos` on load and show a repository selector.
2. Fetch `GET /repos/:id/queue` for the selected repository.
3. Render `plan.ordered_pr_ids`, `plan.batches`, `plan.rationale`, and the queue PR rows. Use backend `position` and `batch`; do not recalculate order.
4. Use `plan.status` and `created_at` for plan status/updated time.
5. Wire Replan to `POST /repos/:id/replan` and refresh data after `{ queued: true }`.
6. Wire pause/resume to `POST /repos/:id/pause` and `/resume`.
7. Drag/drop reorder first finds the real open `PLAN` review item from `GET /repos/:id/reviews?queue=PLAN&status=open`, then posts the complete integer PR-number order to `POST /reviews/:planReviewItemId/reorder`. Keep the plan review open; then offer the separate Approve plan action.
8. Open `/pull-requests/:prDatabaseId` using the PR database ID and fetch `GET /prs/:id/details`.
9. Keep dry-run banner visible whenever the selected repository config has `merge.dryRun === true`.

### Review page

1. Fetch `GET /repos/:id/reviews?queue=SPLIT_VERDICT&status=open` and `...?queue=PLAN&status=open` for Needs decision.
2. Fetch `...?queue=BLOCKED&status=open` for Blocked.
3. For each item use `pr_id` or `plan_id` to fetch the corresponding detail; batch requests where practical.
4. Approve/reject with `POST /reviews/:id/approve` and `/reject`; send no body.
5. Reorder only plan review items with `POST /reviews/:id/reorder` and `{ "order": [...] }`.
6. Treat `409` as a stale item or unconfirmed merge. Refresh the review list and explain the result.
7. A PR can be merged directly with `POST /prs/:id/merge` after confirmation. The API also supports explicit merge via a PR review item's approve action.

### PR detail page

- Use `GET /prs/:id/details` for the live PR and related GitHub data; use `GET /prs/:id` when only the stored PR and analyses are needed.
- Display analysis results/reasons/risk flags as returned. A given analysis may not yet exist or may belong to a prior SHA; match analyses to `pr.headSha` using `analysis.head_sha`.
- Display the short SHA from `pr.headSha`; do not present old-head analysis as current.
- `changedFiles` can contain patches; do not render patch text as trusted HTML.
- Keep write actions behind maintainer authentication and show GitHub permission failures explicitly. Confirm merge, close, and branch-update actions; force-rebase must warn that it changes commit SHAs and can invalidate approvals/checks.
- Direct file edits must use the current PR head SHA and only allow paths returned in its changed-file list. Fork PR file edits are unavailable.
- Build the “Open on GitHub” link from the selected repository's `owner`/`name` and `pr.number`, using `https://github.com/{owner}/{name}/pull/{number}`. No backend route provides this link.
- The backend exposes overlap analysis in analysis rows but has no dedicated overlap-list endpoint. Show only overlap data present in the `OVERLAP` result; do not infer overlap.
- Use repository activity for an audit timeline; it is bounded to 500 rows.

### Activity page

- Fetch `GET /repos/:id/activity`.
- Sort is already newest-first. Filter by action/outcome locally; there is no query filter today.
- Render `actor`, `action`, `entity`, `entity_id`, `created_at`, and safe summaries from `before`/`after`.
- Treat arbitrary audit JSON as data, not HTML.

### Settings page

- Fetch `GET /repos/:id/config` and display canonical merged config.
- The only config mutation endpoint is validation. Parse YAML/JSON/XML in the frontend and submit a JSON object to `POST /repos/:id/config/validate`.
- Do not show a working Save, Dry run toggle, or Auto merge toggle until the backend has an API to persist those changes. See Section 12.
- Display defaults and protected paths from the returned config; there is no separate defaults endpoint.

## 8. Polling, caching, and mutations

Use TanStack Query for fetching and cache the selected repository ID in the query key:

```text
['repos']
['queue', repositoryId]
['reviews', repositoryId, queue, status]
['pr', prDatabaseId]
['activity', repositoryId]
['config', repositoryId]
```

Poll queue and review lists every 15 seconds. Do not poll OpenAPI, health, or PR details continuously. Refresh/invalidate the selected repository's queue and review queries after mutations. Invalidate config after validation only if your UI replaces its local draft with the canonical response; validation itself does not save config.

Do not automatically retry merge, approve, reject, reorder, pause, resume, or replan POSTs. If a network failure makes a mutation outcome uncertain, refetch the resource before offering another action.

## 9. UI status and behavior mapping

Render backend states without inventing frontend verdicts:

| Backend value | Suggested display |
|---|---|
| `FUNCTIONAL` | Functional |
| `NON_FUNCTIONAL` | Non-functional |
| `AUTO_MERGE_APPROVED` | Approved for auto-merge (not necessarily merged yet) |
| `AWAITING_REVIEW` | Needs maintainer review |
| `BLOCKED` | Blocked |
| `MERGING` | Merge in progress |
| `MERGED` | Merged |
| `STALE` | Reanalysis required |
| `CLOSED` | Closed |
| `AUTO_MERGE` | Automatic merge decision |
| `SPLIT_REVIEW` | Gates disagree; maintainer review |
| `BLOCKED` outcome | Both gates reject / blocked |
| `AWAITING_REVIEW` outcome | Functional or uncertain classification; human review |
| CI `green` / `failing` / `pending` / `unknown` | Display exact backend state with accessible label |

The frontend must not decide whether a PR is safe, functional, mergeable, protected, approved, or in the correct sequence. These are backend decisions.

## 10. OpenAPI and contract verification

The backend Swagger UI is at `/docs`; the OpenAPI JSON is at `/docs/json`. The current route hook emits `unknown` response schemas, so generated client types alone will not provide safe, complete response typing.

Before relying on generated types:

1. Inspect the downloaded `/docs/json` and confirm each needed path and security scheme.
2. Define explicit frontend types from Sections 5 and 6 for untyped responses.
3. Add runtime guards for values used from analysis/audit JSON.
4. Keep API response mapping in one frontend server-side API module, not spread across components.
5. Add mocked API tests for request paths, auth forwarding, query parameters, and error handling.

Do not add a different endpoint name just because it appears in a mock. The backend route inventory in Section 5 is the implemented contract.

## 11. Error handling and security checklist

- `401`: sign-in required or session expired.
- `403`: show access denied for a non-allowlisted login.
- `409`: stale review or merge not confirmed; refresh and explain.
- `422`: show validation/order errors inline.
- `503`: backend cannot verify maintainer identity or allowlist is not configured; show a retryable service/configuration state.
- `404`: repository, review, PR, or plan may no longer exist; refresh the parent list.
- `500`: show a generic failure plus correlation ID; do not display stack traces or credentials.
- Keep OAuth tokens off the client and out of logs.
- Never render PR titles, bodies, patches, audit values, or config as raw HTML.
- Do not call `/webhooks/github` from the frontend.
- Do not offer merge without a confirmation dialog naming the PR and explaining that this triggers a real backend merge attempt.
- Do not assume dry-run prevents manual maintainer-triggered merges; the backend's merge executor allows explicit maintainer actions through its manual path, but the global kill switch and repository pause still block merges.
- Respect the backend's default kill switch and dry-run settings; do not try to turn them off from the UI.

## 12. Backend capabilities the frontend must not fake

These are not currently implemented as frontend-usable backend APIs. Do not fake a successful response or silently store pretend server state:

1. **Config save:** no `POST/PUT /repos/:id/config` endpoint exists. `POST /config/validate` only validates; it does not save, open a PR, or commit a config.
2. **Dry-run / auto-merge toggles:** no API exists to change these settings.
3. **Reopen blocked review:** no `/reviews/:id/reopen` action exists. The review action route currently supports only `approve`, `reject`, and `reorder`.
4. **Per-gate rule/AI actions:** there is no API to approve or reject only one verdict card. Only whole review-item approve/reject actions are supported.
5. **Outcome-filtered activity:** no backend query filter exists; the frontend can filter the bounded response locally.
6. **Current API DTO schemas:** most OpenAPI responses are `unknown`; the frontend needs explicit types until the backend publishes concrete schemas.
7. **Dedicated overlap endpoint:** only available through PR analysis data when present.
8. **Repository onboarding/registration UI:** there is no repository registration route in this API.
9. **Backend CORS:** not configured; use the Next.js server-side BFF pattern.

For unsupported UI actions, either render them read-only/disabled with a short explanation, or request a separate backend implementation. Do not create a mock that looks persisted or mark an action complete when only local state changed.

## 13. Implementation and acceptance checklist

1. Start in `frontend/`. Inspect and retain the existing App Router pages, `Layout`, `MergeQueueApp`, theme, and UI components. Do not scaffold or substitute a new frontend.
2. Update the existing data layer (`lib/merge-queue/api.ts` and `lib/merge-queue/types.ts`) to use this guide's routes, request bodies, and response shapes. Add a centralized mapper from backend DTOs to existing UI view models; do not make UI components fabricate missing API data.
3. Implement real GitHub OAuth and a secure server-side session. The current login UI is not authentication; configure OAuth secrets in the runtime environment and never commit them.
4. Add same-origin Next.js Route Handlers as the BFF. Verify every protected backend request forwards the bearer token only from server code and that handlers expose only the required backend operations.
5. Wire the existing repository selector, queue, review, PR detail, activity, and settings views to the backend routes in this guide. Keep current visual behavior where the API supports it; make unsupported actions read-only/disabled with a clear explanation.
6. Update `mocks/handlers.ts` to model this backend contract exactly. Enable MSW only through an explicit development/test flag; never let missing API configuration cause mock data to appear as production data.
7. Implement 15-second polling for queue/reviews; invalidate affected queries after successful mutations. Add loading, empty, access-denied, backend-unavailable, stale-review, validation, and generic error states.
8. Keep confirmation dialogs for merge/review/pause/replan actions. A confirmed merge must be based on the real backend response, never a mock or optimistic local mutation.
9. Keep unsupported config save/toggles/reopen/per-gate verdict actions visibly unavailable; do not fake persistence or present independent gate verdicts as backend actions.
10. Add or update focused tests for API route mapping, BFF token forwarding, request bodies, status-code handling, stale review refresh, and query invalidation. Do not trigger a live merge in tests.
11. Run the existing frontend commands from its app directory: `pnpm lint`, `pnpm build`, and `pnpm exec tsc --noEmit`. The current package does not define a test or Playwright script; use any existing test runner if present, and do not claim a smoke suite passed if none is configured.
12. Leave backend files unchanged unless a separately approved backend task is required to implement a missing capability from Section 12.

## 14. Communication flow

The browser talks only to the same-origin Next.js BFF. The BFF forwards an authenticated bearer token to the API. The API verifies identity with GitHub, reads persisted state, and returns JSON. Queue processing is asynchronous and is reflected by polling.

<!-- mermaid-checked: every participant uses `participant Id as "Label"`, no \n in aliases/messages/notes, every alt/opt/loop closed by end, no `:` inside any alias -->
~~~mermaid
sequenceDiagram
    participant Browser as "Browser UI"
    participant BFF as "Next.js Server"
    participant API as "Backend REST API"
    participant GitHub as "GitHub User API"
    participant DB as "Postgres"
    participant Redis as "Redis Queue"
    participant Worker as "Backend Worker"

    Browser->>BFF: GET /api/backend/repos
    BFF->>API: GET /repos with bearer token
    API->>GitHub: GET /user to verify token
    GitHub-->>API: GitHub login
    API->>DB: Read allowed repositories
    DB-->>API: Repository rows
    API-->>BFF: 200 JSON repositories
    BFF-->>Browser: Same-origin JSON
    Browser->>BFF: GET /api/backend/repos/12/queue
    BFF->>API: GET /repos/12/queue
    API->>GitHub: Verify bearer token
    API->>DB: Read latest plan and open PRs
    DB-->>API: Plan and PR rows
    API-->>BFF: 200 JSON queue
    BFF-->>Browser: Queue view data
    loop Every 15 seconds
        Browser->>BFF: Refetch queue and reviews
        BFF->>API: Authenticated GET requests
        API-->>BFF: Current queue and review rows
        BFF-->>Browser: Refresh displayed state
    end
    Browser->>BFF: POST /api/backend/prs/987/merge after confirmation
    BFF->>API: Authenticated POST /prs/987/merge
    API->>GitHub: Recheck live PR, head SHA, checks, and merge state
    GitHub-->>API: Current state and merge result
    API->>DB: Persist confirmed result and audit
    API-)Redis: Enqueue a new plan after successful merge
    Redis-)Worker: Deliver plan job
    Worker->>GitHub: Read current open PR data
    Worker->>DB: Persist updated plan
    API-->>BFF: Confirmed merge result or error
    BFF-->>Browser: Show result and refresh queue
~~~
