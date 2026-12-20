export type PrCategory = "FUNCTIONAL" | "NON_FUNCTIONAL"
export type PrStatus =
  | "RECEIVED"
  | "CLASSIFIED"
  | "ANALYZING"
  | "AUTO_MERGE_APPROVED"
  | "MERGING"
  | "MERGED"
  | "AWAITING_REVIEW"
  | "BLOCKED"
  | "STALE"
  | "CLOSED"
export type ReviewQueue = "PLAN" | "SPLIT_VERDICT" | "BLOCKED"
export type ReviewStatus = "open" | "stale" | "resolved"
export type GateVerdict = "APPROVE" | "REJECT" | "ERROR"

export interface RepositoryRow {
  id: string
  github_repo_id: string
  owner: string
  name: string
  default_branch: string
  status: string
  paused: boolean
}

export interface QueuePlanRow {
  id: string
  version: number
  ordered_pr_ids: number[]
  batches: number[][]
  rationale: Record<string, string>
  status: string
  created_at: string
}

export interface QueuePullRequestRow {
  id: string
  repo_id: string
  number: number
  head_sha: string
  base_sha: string
  author: string
  title: string
  state: string
  category: PrCategory
  changed_files: unknown[]
  additions: number
  deletions: number
  ci_status: string
  mergeable_state: string
  status: PrStatus
  created_at?: string | null
  position: number | null
  batch: number | null
  body?: string | null
  labels?: string[]
  base_branch?: string
  draft?: boolean
  category_source?: string
}

export interface QueueResponse {
  plan: QueuePlanRow | null
  pullRequests: QueuePullRequestRow[]
}

export interface ReviewItemRow {
  id: string
  pr_id: string | null
  plan_id: string | null
  head_sha: string | null
  queue: ReviewQueue
  status: ReviewStatus
  resolution: string | null
  resolved_by: string | null
  resolved_at: string | null
}

export interface ChangedFile {
  path: string
  status: string
  additions: number
  deletions: number
  patch?: string
}

export interface PullRequestDomain {
  id: string
  repoId: string
  number: number
  headSha: string
  baseSha: string
  headBranch?: string
  baseBranch: string
  author: string
  title: string
  body: string | null
  labels: string[]
  assignees?: string[]
  milestone?: { number: number; title: string } | null
  requestedReviewers?: string[]
  requestedTeams?: string[]
  createdAt: string
  fork: boolean
  state: string
  draft: boolean
  category: PrCategory
  categorySource: string
  changedFiles: ChangedFile[]
  additions: number
  deletions: number
  ciStatus: string
  mergeableState: string
  status: PrStatus
}

export interface AnalysisRow {
  id: string
  pr_id: string
  head_sha: string
  kind: string
  result: unknown
  model: string | null
  prompt_version: string | null
  tokens: number | null
  cost: string | null
  latency_ms: number | null
  created_at: string
}

export interface PullRequestDetailResponse {
  pr: PullRequestDomain
  analyses: AnalysisRow[]
}

export interface PullRequestCommit {
  sha: string
  message: string
  author: string
  date: string
}

export interface PullRequestReview {
  id: number
  user: string
  state: string
  body: string
  submittedAt: string | null
}

export interface PullRequestComment {
  id: number
  user: string
  body: string
  createdAt: string
}

export interface PullRequestReviewComment {
  id: number
  user: string
  path: string
  line: number | null
  body: string
  createdAt: string
}

export interface PullRequestCheck {
  id: number
  name: string
  status: string
  conclusion: string | null
  detailsUrl: string | null
}

export interface PullRequestDetailsResponse extends PullRequestDetailResponse {
  repository: {
    id: string
    owner: string
    name: string
    defaultBranch: string
  }
  commits: PullRequestCommit[]
  reviews: PullRequestReview[]
  comments: PullRequestComment[]
  reviewComments: PullRequestReviewComment[]
  checks: PullRequestCheck[]
}

export interface PullRequestFileContent {
  path: string
  content: string
  sha: string | null
  headSha: string
  status: string
}

export interface ActivityAuditRow {
  id: string
  actor: string
  action: string
  entity: string
  entity_id: string
  before: unknown
  after: unknown
  created_at: string
}

export interface CanonicalQueueConfig {
  classification?: { nonFunctionalPaths?: string[] }
  autoMerge?: {
    rules?: Array<{
      id: string
      action: string
      match: Record<string, unknown>
    }>
  }
  protected?: { paths?: string[] }
  merge?: {
    method?: string
    requireChecksGreen?: boolean
    minApprovals?: number
    dryRun?: boolean
  }
  llm?: {
    models?: Record<string, string>
    minConfidence?: number
  }
  [key: string]: unknown
}

export interface ConfigValidationError {
  code: string
  path: Array<string | number>
  message: string
}

export interface ConfigValidationResponse {
  valid: boolean
  config?: CanonicalQueueConfig
  errors?: ConfigValidationError[]
}

export interface Repository {
  id: string
  owner: string
  name: string
  fullName: string
  defaultBranch: string
  paused: boolean
}

export interface QueuePullRequest {
  id: string
  number: number
  title: string
  author: string
  headSha: string
  baseBranch?: string
  batch: number | null
  position: number | null
  category: PrCategory
  status: PrStatus
  positionReason?: string
  filesChanged: number
  linesChanged: number
  changedFiles: string[]
  createdAt?: string
  ciStatus: string
  mergeableState: string
}

export interface QueueBatch {
  id: string
  label: string
  pullRequests: QueuePullRequest[]
}

export interface QueuePlan {
  id: string | null
  version: number | null
  status: string | null
  createdAt: string | null
  orderedPrNumbers: number[]
  batches: QueueBatch[]
}

export interface QueueData {
  plan: QueuePlan
  pullRequests: QueuePullRequest[]
}

export interface ReviewItem {
  id: string
  prId: string | null
  planId: string | null
  queue: ReviewQueue
  status: ReviewStatus
  pr?: PullRequestDetailResponse | null
}

export interface ActivityEvent {
  id: string
  actor: string
  action: string
  entity: string
  entityId: string
  before: unknown
  after: unknown
  createdAt: string
}
