import type {
  ActivityAuditRow,
  ActivityEvent,
  CanonicalQueueConfig,
  ConfigValidationResponse,
  PullRequestDetailResponse,
  PullRequestDetailsResponse,
  PullRequestFileContent,
  QueueData,
  QueuePlan,
  QueuePullRequest,
  QueuePullRequestRow,
  QueueResponse,
  Repository,
  RepositoryRow,
  ReviewItem,
  ReviewItemRow,
  ReviewQueue,
} from "./types"

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly correlationId?: string,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

async function request<T>(path: string, init?: RequestInit, acceptedStatuses: number[] = []): Promise<T> {
  if (
    process.env.NODE_ENV === "development" &&
    process.env.NEXT_PUBLIC_ENABLE_MOCK_API === "true" &&
    init?.method &&
    init.method !== "GET" &&
    !path.endsWith("/config/validate")
  ) {
    throw new ApiError("Mock mode is read-only; no backend change was made.", 501)
  }
  const headers = new Headers(init?.headers)
  headers.set("Accept", "application/json")
  if (init?.body !== undefined) headers.set("Content-Type", "application/json")
  const response = await fetch(`/api/backend${path}`, {
    ...init,
    headers,
    cache: "no-store",
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok && !acceptedStatuses.includes(response.status)) {
    const body = isRecord(payload) ? payload : {}
    throw new ApiError(
      typeof body.error === "string" ? body.error : `Request failed (${response.status})`,
      response.status,
      response.headers.get("x-correlation-id") ?? undefined,
    )
  }
  return payload as T
}

const repoPath = (repoId: string) => `/repos/${encodeURIComponent(repoId)}`
const reviewPath = (reviewId: string) => `/reviews/${encodeURIComponent(reviewId)}`
const prPath = (prId: string) => `/prs/${encodeURIComponent(prId)}`

function mapRepository(row: RepositoryRow): Repository {
  return {
    id: row.id,
    owner: row.owner,
    name: row.name,
    fullName: `${row.owner}/${row.name}`,
    defaultBranch: row.default_branch,
    paused: row.paused,
  }
}

function mapQueuePr(row: QueuePullRequestRow, plan: QueueResponse["plan"]): QueuePullRequest {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    author: row.author,
    headSha: row.head_sha,
    baseBranch: row.base_branch,
    batch: row.batch,
    position: row.position,
    category: row.category ?? "FUNCTIONAL",
    status: row.status ?? "RECEIVED",
    positionReason: plan?.rationale[String(row.number)],
    filesChanged: Array.isArray(row.changed_files) ? row.changed_files.length : 0,
    changedFiles: Array.isArray(row.changed_files) ? row.changed_files.map((f: any) => String(f.path ?? f ?? "")) : [],
    linesChanged: row.additions + row.deletions,
    createdAt: row.created_at ?? undefined,
    ciStatus: row.ci_status,
    mergeableState: row.mergeable_state,
  }
}

function mapQueue(response: QueueResponse): QueueData {
  const pullRequests = response.pullRequests.map((row) => mapQueuePr(row, response.plan))
  const byNumber = new Map(pullRequests.map((pr) => [pr.number, pr]))
  const batchNumbers = response.plan?.batches ?? []
  const batches = batchNumbers.map((numbers, index) => ({
    id: `batch-${index + 1}`,
    label: `Batch ${index + 1}`,
    pullRequests: numbers.map((number) => byNumber.get(number)).filter((pr): pr is QueuePullRequest => !!pr),
  }))
  const assigned = new Set(batchNumbers.flat())
  const unassigned = pullRequests.filter((pr) => pr.batch === null || !assigned.has(pr.number))
  if (unassigned.length) {
    batches.push({ id: "unassigned", label: "Not in the current plan", pullRequests: unassigned })
  }
  const plan: QueuePlan = {
    id: response.plan?.id ?? null,
    version: response.plan?.version ?? null,
    status: response.plan?.status ?? null,
    createdAt: response.plan?.created_at ?? null,
    orderedPrNumbers: response.plan?.ordered_pr_ids ?? [],
    batches,
  }
  return { plan, pullRequests }
}

function mapActivity(row: ActivityAuditRow): ActivityEvent {
  return {
    id: row.id,
    actor: row.actor,
    action: row.action,
    entity: row.entity,
    entityId: row.entity_id,
    before: row.before,
    after: row.after,
    createdAt: row.created_at,
  }
}

function mapReview(row: ReviewItemRow, pr?: PullRequestDetailResponse | null): ReviewItem {
  return {
    id: row.id,
    prId: row.pr_id,
    planId: row.plan_id,
    queue: row.queue,
    status: row.status,
    pr,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export const queueApi = {
  async getRepos() {
    return (await request<RepositoryRow[]>("/repos")).map(mapRepository)
  },
  async getQueue(repoId: string) {
    return mapQueue(await request<QueueResponse>(`${repoPath(repoId)}/queue`))
  },
  async getAutoMerges(repoId: string) {
    return (await request<QueuePullRequestRow[]>(`${repoPath(repoId)}/auto-merges`)).map((row) => mapQueuePr(row, null))
  },
  async getReviews(repoId: string) {
    const queues: ReviewQueue[] = ["PLAN", "SPLIT_VERDICT", "BLOCKED"]
    const statuses = ["open", "stale"] as const
    const lists = await Promise.all(
      queues.flatMap((queue) => statuses.map((status) =>
        request<ReviewItemRow[]>(
          `${repoPath(repoId)}/reviews?queue=${queue}&status=${status}`,
        ),
      )),
    )
    const rows = lists.flat()
    const prIds = [...new Set(rows.flatMap((row) => (row.pr_id ? [row.pr_id] : [])))]
    const details = await Promise.all(
      prIds.map(async (id) => {
        const detail = await request<PullRequestDetailResponse | null>(prPath(id))
        return [id, detail] as const
      }),
    )
    const byId = new Map(details)
    return rows.map((row) => mapReview(row, row.pr_id ? byId.get(row.pr_id) : null))
  },
  async getActivity(repoId: string) {
    return (await request<ActivityAuditRow[]>(`${repoPath(repoId)}/activity`)).map(mapActivity)
  },
  getConfig(repoId: string) {
    return request<CanonicalQueueConfig>(`${repoPath(repoId)}/config`)
  },
  getPr(prId: string) {
    return request<PullRequestDetailResponse | null>(prPath(prId))
  },
  getPrDetails(prId: string) {
    return request<PullRequestDetailsResponse>(`${prPath(prId)}/details`)
  },
  getPrFile(prId: string, path: string) {
    return request<PullRequestFileContent>(`${prPath(prId)}/file?${new URLSearchParams({ path })}`)
  },
  updatePrMetadata(prId: string, changes: { title?: string; body?: string }) {
    return request<{ updated: true }>(`${prPath(prId)}/metadata`, { method: "POST", body: JSON.stringify(changes) })
  },
  updatePrLabels(prId: string, labels: string[]) {
    return request<{ labels: string[] }>(`${prPath(prId)}/labels`, { method: "POST", body: JSON.stringify({ labels }) })
  },
  updatePrPeople(prId: string, people: { assignees: string[]; reviewers: string[]; teams: string[]; milestone: number | null }) {
    return request<{ updated: true }>(`${prPath(prId)}/people`, { method: "POST", body: JSON.stringify(people) })
  },
  addPrComment(prId: string, body: string) {
    return request<{ created: true }>(`${prPath(prId)}/comments`, { method: "POST", body: JSON.stringify({ body }) })
  },
  submitPrReview(prId: string, body: string, event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT") {
    return request<{ submitted: true }>(`${prPath(prId)}/reviews`, { method: "POST", body: JSON.stringify({ body, event }) })
  },
  updatePrLifecycle(prId: string, action: "draft" | "ready" | "close" | "reopen") {
    return request<{ action?: string; state?: string }>(`${prPath(prId)}/lifecycle`, { method: "POST", body: JSON.stringify({ action }) })
  },
  updatePrBranch(prId: string, expectedHeadSha: string, updateMethod: "merge" | "rebase") {
    return request<{ updated: true }>(`${prPath(prId)}/update-branch`, { method: "POST", body: JSON.stringify({ expectedHeadSha, updateMethod }) })
  },
  updatePrFile(prId: string, path: string, content: string, expectedHeadSha: string) {
    return request<{ updated: true }>(`${prPath(prId)}/file`, {
      method: "POST",
      body: JSON.stringify({ path, content, expectedHeadSha }),
    })
  },
  approveReview(reviewId: string) {
    return request<{ ok: true }>(`${reviewPath(reviewId)}/approve`, { method: "POST" })
  },
  rejectReview(reviewId: string) {
    return request<{ ok: true }>(`${reviewPath(reviewId)}/reject`, { method: "POST" })
  },
  reorder(reviewId: string, order: number[]) {
    return request<{ ok: true }>(`${reviewPath(reviewId)}/reorder`, {
      method: "POST",
      body: JSON.stringify({ order }),
    })
  },
  pause(repoId: string) {
    return request<{ paused: true }>(`${repoPath(repoId)}/pause`, { method: "POST" })
  },
  resume(repoId: string) {
    return request<{ paused: false }>(`${repoPath(repoId)}/resume`, { method: "POST" })
  },
  replan(repoId: string) {
    return request<{ queued: true }>(`${repoPath(repoId)}/replan`, { method: "POST" })
  },
  merge(prId: string) {
    return request<{ merged: true; prId: string; headSha: string }>(`${prPath(prId)}/merge`, {
      method: "POST",
      body: JSON.stringify({}),
    })
  },
  validateConfig(repoId: string, config: Record<string, unknown>) {
    return request<ConfigValidationResponse>(`${repoPath(repoId)}/config/validate`, {
      method: "POST",
      body: JSON.stringify(config),
    }, [422])
  },
}

