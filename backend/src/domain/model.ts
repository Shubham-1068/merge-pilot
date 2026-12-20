export type Category = 'FUNCTIONAL' | 'NON_FUNCTIONAL';
export type PrStatus = 'RECEIVED' | 'CLASSIFIED' | 'ANALYZING' | 'AUTO_MERGE_APPROVED' | 'MERGING' | 'MERGED' | 'AWAITING_REVIEW' | 'BLOCKED' | 'STALE' | 'CLOSED';
export type Verdict = 'APPROVE' | 'REJECT' | 'ERROR';
export type Outcome = 'AUTO_MERGE' | 'SPLIT_REVIEW' | 'BLOCKED' | 'AWAITING_REVIEW';
export type ReviewQueue = 'PLAN' | 'SPLIT_VERDICT' | 'BLOCKED';
export interface PullRequest { id: string; repoId: string; number: number; headSha: string; baseSha: string; headBranch?:string; baseBranch?:string; author: string; title: string; body?:string; labels?:string[]; assignees?:string[]; milestone?:{number:number;title:string}|null; requestedReviewers?:string[]; requestedTeams?:string[]; createdAt?:string; fork?:boolean; state: 'open'|'closed'; merged?:boolean; draft: boolean; category?: Category; categorySource?: string; changedFiles: ChangedFile[]; additions: number; deletions: number; ciStatus: 'green'|'failing'|'pending'|'unknown'; mergeableState: string; status: PrStatus; }
export interface ChangedFile { path: string; status: string; additions: number; deletions: number; patch?: string; }
export interface PullRequestCommit { sha: string; message: string; author: string; date: string; }
export interface PullRequestReview { id: number; user: string; state: string; body: string; submittedAt: string|null; }
export interface PullRequestComment { id: number; user: string; body: string; createdAt: string; }
export interface PullRequestReviewComment { id: number; user: string; path: string; line: number|null; body: string; createdAt: string; }
export interface PullRequestCheck { id: number; name: string; status: string; conclusion: string|null; detailsUrl: string|null; }
export interface PullRequestCheckSummary { status: 'green'|'failing'|'pending'|'unknown'; checks: PullRequestCheck[]; }
export interface GateResult { verdict: Verdict; reasons: string[]; error?: string; }
export interface Decision { outcome: Outcome; reasons: string[]; }
export interface PlanCandidate { number: number; dependencies: number[]; ciStatus: string; files: string[]; hunks?:Record<string,Array<{start:number;end:number}>>; additions: number; deletions: number; ageHours: number; labels: string[]; author?:string; title?:string; }
