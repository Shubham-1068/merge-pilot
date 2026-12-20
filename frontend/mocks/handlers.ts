import { http } from "msw"
import type { JsonBodyType } from "msw"

const repositories = [{
  id: "12",
  github_repo_id: "123456789",
  owner: "example-owner",
  name: "example-repo",
  default_branch: "main",
  status: "active",
  paused: false,
}]

const pullRequestRow = {
  id: "987654321",
  repo_id: "12",
  number: 21,
  head_sha: "abc123def456",
  base_sha: "def456",
  author: "contributor",
  title: "Update documentation",
  state: "open",
  category: "NON_FUNCTIONAL" as const,
  changed_files: [{ path: "README.md" }],
  additions: 10,
  deletions: 2,
  ci_status: "green",
  mergeable_state: "clean",
  status: "AWAITING_REVIEW" as const,
  position: 1,
  batch: 1,
}

const plan = {
  id: "45",
  version: 3,
  ordered_pr_ids: [21],
  batches: [[21]],
  rationale: { "21": "The backend supplied this sequencing reason." },
  status: "PROPOSED",
  created_at: "2026-12-19T10:00:00.000Z",
}

const reviews = [
  { id: "301", pr_id: null, plan_id: "45", head_sha: null, queue: "PLAN", status: "open", resolution: null, resolved_by: null, resolved_at: null },
  { id: "302", pr_id: "987654321", plan_id: null, head_sha: "abc123def456", queue: "SPLIT_VERDICT", status: "open", resolution: null, resolved_by: null, resolved_at: null },
  { id: "303", pr_id: "987654321", plan_id: null, head_sha: "abc123def456", queue: "BLOCKED", status: "open", resolution: null, resolved_by: null, resolved_at: null },
]

const detail = {
  pr: {
    id: "987654321",
    repoId: "12",
    number: 21,
    headSha: "abc123def456",
    baseSha: "def456",
    baseBranch: "main",
    author: "contributor",
    title: "Update documentation",
    body: "Documentation changes.",
    labels: ["docs"],
    createdAt: "2026-12-19T09:00:00.000Z",
    fork: false,
    state: "open",
    draft: false,
    category: "NON_FUNCTIONAL" as const,
    categorySource: "paths-or-comment-only",
    changedFiles: [{ path: "README.md", status: "modified", additions: 10, deletions: 2 }],
    additions: 10,
    deletions: 2,
    ciStatus: "green",
    mergeableState: "clean",
    status: "AWAITING_REVIEW" as const,
  },
  analyses: [{
    id: "501",
    pr_id: "987654321",
    head_sha: "abc123def456",
    kind: "RULES",
    result: { verdict: "APPROVE", reasons: [] },
    model: null,
    prompt_version: null,
    tokens: null,
    cost: null,
    latency_ms: null,
    created_at: "2026-12-19T10:00:00.000Z",
  }],
}

const config = {
  classification: { nonFunctionalPaths: ["**/*.md", "docs/**"] },
  autoMerge: { rules: [] },
  protected: { paths: [".github/workflows/**", "CODEOWNERS"] },
  merge: { method: "squash", requireChecksGreen: true, minApprovals: 1, dryRun: true },
  llm: { models: {}, minConfidence: 0.8 },
}

const activity = [{
  id: "700",
  actor: "queue-worker",
  action: "plan_created",
  entity: "plan",
  entity_id: "45",
  before: null,
  after: { status: "PROPOSED" },
  created_at: "2026-12-19T10:00:00.000Z",
}]

function json(body: JsonBodyType, init?: ResponseInit) {
  const headers = new Headers(init?.headers)
  headers.set("Content-Type", "application/json")
  return new Response(JSON.stringify(body), { ...init, headers })
}

export const handlers = [
  http.get("*/api/backend/repos", () => json(repositories)),
  http.get("*/api/backend/repos/:id/queue", ({ params }) => String(params.id) === "12"
    ? json({ plan, pullRequests: [pullRequestRow] })
    : json({ error: "Repository not found" }, { status: 404 })),
  http.get("*/api/backend/repos/:id/reviews", ({ params, request }) => {
    if (String(params.id) !== "12") return json({ error: "Repository not found" }, { status: 404 })
    const url = new URL(request.url)
    const queue = url.searchParams.get("queue")
    const status = url.searchParams.get("status") ?? "open"
    return json(reviews.filter((item) => (!queue || item.queue === queue) && item.status === status))
  }),
  http.get("*/api/backend/repos/:id/activity", ({ params }) => String(params.id) === "12"
    ? json(activity)
    : json({ error: "Repository not found" }, { status: 404 })),
  http.get("*/api/backend/repos/:id/config", ({ params }) => String(params.id) === "12"
    ? json(config)
    : json({ error: "Repository not found" }, { status: 404 })),
  http.get("*/api/backend/prs/:id", ({ params }) => String(params.id) === "987654321"
    ? json(detail)
    : json(null)),
  http.post("*/api/backend/repos/:id/config/validate", async ({ request }) => {
    const candidate: unknown = await request.json().catch(() => null)
    return isRecord(candidate)
      ? json({ valid: true, config: candidate })
      : json({ valid: false, errors: [{ code: "invalid_config", path: [], message: "Expected a JSON object." }] }, { status: 422 })
  }),
  http.post("*/api/backend/repos/:id/pause", () => json({ paused: true })),
  http.post("*/api/backend/repos/:id/resume", () => json({ paused: false })),
  http.post("*/api/backend/repos/:id/replan", () => json({ queued: true })),
  http.post("*/api/backend/reviews/:id/approve", () => json({ ok: true })),
  http.post("*/api/backend/reviews/:id/reject", () => json({ ok: true })),
  http.post("*/api/backend/reviews/:id/reorder", () => json({ ok: true })),
  http.post("*/api/backend/prs/:id/merge", ({ params }) => json({ merged: true, prId: String(params.id), headSha: detail.pr.headSha })),
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
