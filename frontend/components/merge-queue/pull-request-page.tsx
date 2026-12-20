"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, ArrowUpRight, GitBranch, GitCommitHorizontal, GitMerge, Loader2, RefreshCw, Save } from "lucide-react"
import { queueApi, ApiError } from "@/lib/merge-queue/api"
import type { PullRequestDetailsResponse } from "@/lib/merge-queue/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { toast } from "sonner"

type ConfirmAction = "merge" | "close" | "reopen" | "draft" | "ready" | "update-branch" | "rebase"
type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT"

export default function PullRequestPage({ prId }: { prId: string }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [labels, setLabels] = useState("")
  const [assignees, setAssignees] = useState("")
  const [reviewers, setReviewers] = useState("")
  const [teams, setTeams] = useState("")
  const [milestone, setMilestone] = useState("")
  const [comment, setComment] = useState("")
  const [reviewBody, setReviewBody] = useState("")
  const [reviewEvent, setReviewEvent] = useState<ReviewEvent>("COMMENT")
  const [selectedFile, setSelectedFile] = useState("")
  const [fileContent, setFileContent] = useState("")

  const details = useQuery({
    queryKey: ["pr-details", prId],
    queryFn: () => queueApi.getPrDetails(prId),
    refetchInterval: 30_000,
  })
  const data = details.data
  const pr = data?.pr

  useEffect(() => {
    if (!data) return
    setTitle(data.pr.title)
    setBody(data.pr.body ?? "")
    setLabels((data.pr.labels ?? []).join(", "))
    setAssignees((data.pr.assignees ?? []).join(", "))
    setReviewers((data.pr.requestedReviewers ?? []).join(", "))
    setTeams((data.pr.requestedTeams ?? []).join(", "))
    setMilestone(data.pr.milestone ? String(data.pr.milestone.number) : "")
  }, [data])

  const file = useQuery({
    queryKey: ["pr-file", prId, selectedFile],
    queryFn: () => queueApi.getPrFile(prId, selectedFile),
    enabled: !!selectedFile,
  })
  useEffect(() => {
    if (file.data) setFileContent(file.data.content)
  }, [file.data])

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["pr-details", prId] }),
      queryClient.invalidateQueries({ queryKey: ["pr", prId] }),
      queryClient.invalidateQueries({ queryKey: ["queue"] }),
      queryClient.invalidateQueries({ queryKey: ["reviews"] }),
      queryClient.invalidateQueries({ queryKey: ["activity"] }),
      queryClient.invalidateQueries({ queryKey: ["pr-file", prId] }),
    ])
  }

  const metadataMutation = useMutation({
    mutationFn: () => queueApi.updatePrMetadata(prId, { title, body }),
    retry: false,
    onSuccess: async () => { await refresh(); toast.success("Pull request description saved.") },
    onError: (error) => toast.error(errorText(error)),
  })
  const labelsMutation = useMutation({
    mutationFn: () => queueApi.updatePrLabels(prId, splitValues(labels)),
    retry: false,
    onSuccess: async () => { await refresh(); toast.success("Labels saved.") },
    onError: (error) => toast.error(errorText(error)),
  })
  const peopleMutation = useMutation({
    mutationFn: () => queueApi.updatePrPeople(prId, {
      assignees: splitValues(assignees),
      reviewers: splitValues(reviewers),
      teams: splitValues(teams),
      milestone: milestone.trim() ? Number(milestone) : null,
    }),
    retry: false,
    onSuccess: async () => { await refresh(); toast.success("People and milestone saved.") },
    onError: (error) => toast.error(errorText(error)),
  })
  const commentMutation = useMutation({
    mutationFn: () => queueApi.addPrComment(prId, comment),
    retry: false,
    onSuccess: async () => { setComment(""); await refresh(); toast.success("Comment added.") },
    onError: (error) => toast.error(errorText(error)),
  })
  const reviewMutation = useMutation({
    mutationFn: () => queueApi.submitPrReview(prId, reviewBody, reviewEvent),
    retry: false,
    onSuccess: async () => { setReviewBody(""); await refresh(); toast.success("Review submitted.") },
    onError: (error) => toast.error(errorText(error)),
  })
  const fileMutation = useMutation({
    mutationFn: () => {
      if (!file.data) throw new Error("Reload the file before saving.")
      return queueApi.updatePrFile(prId, selectedFile, fileContent, file.data.headSha)
    },
    retry: false,
    onSuccess: async () => { await refresh(); toast.success("File committed to the pull request branch.") },
    onError: (error) => toast.error(errorText(error)),
  })
  const actionMutation = useMutation({
    mutationFn: async (action: ConfirmAction) => {
      if (action === "merge") return queueApi.merge(prId)
      if (action === "rebase") return queueApi.updatePrBranch(prId, pr!.headSha, "rebase")
      if (action === "update-branch") return queueApi.updatePrBranch(prId, pr!.headSha, "merge")
      return queueApi.updatePrLifecycle(prId, action)
    },
    retry: false,
    onSuccess: async (_result, action) => {
      setConfirmAction(null)
      await refresh()
      toast.success(action === "merge" ? "Merge completed." : action === "rebase" ? "Rebase requested." : "Pull request updated.")
    },
    onError: async (error) => { setConfirmAction(null); await refresh(); toast.error(errorText(error)) },
  })

  if (details.isLoading) return <PageState message="Loading pull request…" />
  if (details.isError) return <PageError error={details.error} onRetry={() => details.refetch()} />
  if (!data || !pr) return <PageState message="Pull request not found." />

  const open = pr.state === "open"
  const fork = pr.fork
  const active = metadataMutation.isPending || labelsMutation.isPending || peopleMutation.isPending ||
    commentMutation.isPending || reviewMutation.isPending || fileMutation.isPending || actionMutation.isPending
  const githubUrl = `https://github.com/${data.repository.owner}/${data.repository.name}/pull/${pr.number}`

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" onClick={() => router.back()}><ArrowLeft className="mr-2 size-4" />Back</Button>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void refresh()}><RefreshCw className="mr-2 size-4" />Refresh</Button>
          <Button asChild variant="outline"><a href={githubUrl} target="_blank" rel="noreferrer">Open on GitHub<ArrowUpRight className="ml-2 size-4" /></a></Button>
          {open && <Button onClick={() => setConfirmAction("merge")} disabled={active}><GitMerge className="mr-2 size-4" />Merge</Button>}
        </div>
      </div>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={open ? "secondary" : "destructive"}>{pr.state}</Badge>
          <Badge variant="outline">{pr.draft ? "Draft" : "Ready for review"}</Badge>
          <Badge variant="outline">CI {pr.ciStatus}</Badge>
          <Badge variant="outline">{pr.mergeableState}</Badge>
          {pr.category && <Badge>{pr.category.replaceAll("_", " ")}</Badge>}
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">#{pr.number} {pr.title}</h1>
        <p className="text-sm text-muted-foreground">
          {data.repository.owner}/{data.repository.name} · opened by {pr.author} · {pr.headBranch ?? "head branch unavailable"} → {pr.baseBranch}
        </p>
        <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
          <span>{pr.changedFiles.length} files changed</span>
          <span>+{pr.additions} / −{pr.deletions}</span>
          <code>head {pr.headSha.slice(0, 12)}</code>
          <code>base {pr.baseSha.slice(0, 12)}</code>
        </div>
      </header>

      <div className="flex flex-wrap gap-2 rounded-lg border p-3">
        {open && (pr.draft
          ? <Button variant="outline" disabled={active} onClick={() => setConfirmAction("ready")}>Mark ready for review</Button>
          : <Button variant="outline" disabled={active} onClick={() => setConfirmAction("draft")}>Convert to draft</Button>)}
        {open
          ? <Button variant="outline" disabled={active} onClick={() => setConfirmAction("close")}>Close PR</Button>
          : <Button variant="outline" disabled={active} onClick={() => setConfirmAction("reopen")}>Reopen PR</Button>}
        {open && !fork && <>
          <Button variant="outline" disabled={active} onClick={() => setConfirmAction("update-branch")}><GitBranch className="mr-2 size-4" />Update branch</Button>
          <Button variant="destructive" disabled={active} onClick={() => setConfirmAction("rebase")}>Rebase branch</Button>
        </>}
        {fork && <span className="self-center text-xs text-muted-foreground">Branch updates and direct file edits are unavailable for fork PRs.</span>}
      </div>

      <Tabs defaultValue="overview">
        <TabsList className="flex h-auto flex-wrap">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="files">Files changed ({pr.changedFiles.length})</TabsTrigger>
          <TabsTrigger value="commits">Commits ({data.commits.length})</TabsTrigger>
          <TabsTrigger value="checks">Checks ({data.checks.length})</TabsTrigger>
          <TabsTrigger value="reviews">Reviews & comments</TabsTrigger>
          <TabsTrigger value="manage">Edit & manage</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(280px,0.8fr)]">
          <div className="space-y-5">
            <Card><CardHeader><CardTitle className="text-base">Description</CardTitle></CardHeader><CardContent><p className="whitespace-pre-wrap text-sm leading-6">{pr.body || "No description."}</p></CardContent></Card>
            <AnalysisSection data={data} />
          </div>
          <Card><CardHeader><CardTitle className="text-base">Pull request details</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
            <DetailRow label="Author" value={pr.author} />
            <DetailRow label="Head branch" value={pr.headBranch ?? "Unavailable"} />
            <DetailRow label="Base branch" value={pr.baseBranch} />
            <DetailRow label="Merge status" value={pr.mergeableState} />
            <DetailRow label="Category" value={pr.category ?? "Unclassified"} />
            <DetailRow label="Labels" value={(pr.labels ?? []).join(", ") || "None"} />
            <DetailRow label="Assignees" value={(pr.assignees ?? []).join(", ") || "None"} />
            <DetailRow label="Requested reviewers" value={[...(pr.requestedReviewers ?? []), ...(pr.requestedTeams ?? [])].join(", ") || "None"} />
            <DetailRow label="Milestone" value={pr.milestone?.title ?? "None"} />
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="files" className="mt-5 space-y-4">
          {pr.changedFiles.length === 0 ? <EmptyCard message="GitHub returned no changed files." /> : pr.changedFiles.map((changed) => (
            <Card key={changed.path} id={`file-${encodeURIComponent(changed.path)}`}>
              <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
                <div className="min-w-0"><CardTitle className="break-all font-mono text-sm">{changed.path}</CardTitle><p className="mt-1 text-xs text-muted-foreground">{changed.status} · +{changed.additions} / −{changed.deletions}</p></div>
                {!fork && open && <Button size="sm" variant="outline" onClick={() => setSelectedFile(changed.path)}>Edit file</Button>}
              </CardHeader>
              <CardContent>{changed.patch
                ? <pre className="max-h-[32rem] overflow-auto rounded-md bg-muted p-4 text-xs leading-5">{changed.patch}</pre>
                : <p className="text-sm text-muted-foreground">GitHub did not return a patch for this file. Open the PR on GitHub to view it.</p>}</CardContent>
            </Card>
          ))}
          {selectedFile && <Card>
            <CardHeader><CardTitle className="break-all font-mono text-sm">Editing {selectedFile}</CardTitle><p className="text-xs text-muted-foreground">Saving creates a commit directly on the PR branch. The current head SHA is checked before saving.</p></CardHeader>
            <CardContent className="space-y-3">
              {file.isLoading ? <PageState message="Loading file…" /> : file.isError ? <PageError error={file.error} onRetry={() => file.refetch()} /> :
                <Textarea aria-label="Pull request file content" value={fileContent} onChange={(event) => setFileContent(event.target.value)} rows={18} className="font-mono text-xs" />}
              <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setSelectedFile("")}>Cancel</Button><Button disabled={!file.data || fileMutation.isPending || !open} onClick={() => fileMutation.mutate()}><Save className="mr-2 size-4" />Commit edit</Button></div>
            </CardContent>
          </Card>}
        </TabsContent>

        <TabsContent value="commits" className="mt-5">
          <Card><CardHeader><CardTitle className="text-base">Commits</CardTitle></CardHeader><CardContent className="divide-y">
            {!data.commits.length ? <p className="py-4 text-sm text-muted-foreground">No commits returned.</p> : data.commits.map((commit) => <div key={commit.sha} className="flex gap-3 py-4 first:pt-0 last:pb-0">
              <GitCommitHorizontal className="mt-1 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1"><p className="whitespace-pre-wrap break-words text-sm">{commit.message}</p><p className="mt-1 text-xs text-muted-foreground">{commit.author} · {formatDate(commit.date)}</p></div><code className="text-xs">{commit.sha.slice(0, 8)}</code>
            </div>)}
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="checks" className="mt-5">
          <Card><CardHeader><CardTitle className="text-base">Checks on {pr.headSha.slice(0, 12)}</CardTitle></CardHeader><CardContent className="divide-y">
            {!data.checks.length ? <p className="py-4 text-sm text-muted-foreground">No check runs are currently attached to this commit.</p> : data.checks.map((check) => <div key={check.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div><p className="text-sm font-medium">{check.name}</p><p className="text-xs text-muted-foreground">{check.status}{check.conclusion ? ` · ${check.conclusion}` : ""}</p></div>
              {check.detailsUrl && <a className="text-sm text-primary hover:underline" href={check.detailsUrl} target="_blank" rel="noreferrer">Details<ArrowUpRight className="ml-1 inline size-3" /></a>}
            </div>)}
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="reviews" className="mt-5 grid gap-5 xl:grid-cols-2">
          <div className="space-y-5">
            <Card><CardHeader><CardTitle className="text-base">Reviews</CardTitle></CardHeader><CardContent className="space-y-4">
              {!data.reviews.length ? <p className="text-sm text-muted-foreground">No reviews returned.</p> : data.reviews.map((review) => <div key={review.id} className="rounded-md border p-3">
                <div className="flex justify-between gap-3"><strong className="text-sm">{review.user}</strong><Badge variant="outline">{review.state}</Badge></div>
                {review.body && <p className="mt-2 whitespace-pre-wrap text-sm">{review.body}</p>}
                <p className="mt-2 text-xs text-muted-foreground">{review.submittedAt ? formatDate(review.submittedAt) : "Pending"}</p>
              </div>)}
            </CardContent></Card>
            <Card><CardHeader><CardTitle className="text-base">Inline review comments</CardTitle></CardHeader><CardContent className="space-y-3">
              {!data.reviewComments.length ? <p className="text-sm text-muted-foreground">No inline review comments returned.</p> : data.reviewComments.map((item) => <div key={item.id} className="rounded-md border p-3">
                <p className="font-mono text-xs">{item.path}{item.line === null ? "" : `:${item.line}`}</p><p className="mt-1 text-sm">{item.user} · {formatDate(item.createdAt)}</p><p className="mt-2 whitespace-pre-wrap text-sm">{item.body}</p>
              </div>)}
            </CardContent></Card>
          </div>
          <div className="space-y-5">
            <Card><CardHeader><CardTitle className="text-base">Conversation comments</CardTitle></CardHeader><CardContent className="space-y-3">
              {!data.comments.length ? <p className="text-sm text-muted-foreground">No comments returned.</p> : data.comments.map((item) => <div key={item.id} className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">{item.user} · {formatDate(item.createdAt)}</p><p className="mt-2 whitespace-pre-wrap text-sm">{item.body}</p>
              </div>)}
            </CardContent></Card>
            {open && <Card><CardHeader><CardTitle className="text-base">Add a comment</CardTitle></CardHeader><CardContent className="space-y-3">
              <Textarea value={comment} onChange={(event) => setComment(event.target.value)} rows={4} aria-label="Comment" />
              <div className="flex justify-end"><Button disabled={!comment.trim() || commentMutation.isPending} onClick={() => commentMutation.mutate()}>{commentMutation.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}Comment</Button></div>
            </CardContent></Card>}
            {open && <Card><CardHeader><CardTitle className="text-base">Submit a review</CardTitle></CardHeader><CardContent className="space-y-3">
              <select aria-label="Review action" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={reviewEvent} onChange={(event) => setReviewEvent(event.target.value as ReviewEvent)}>
                <option value="COMMENT">Comment</option><option value="APPROVE">Approve</option><option value="REQUEST_CHANGES">Request changes</option>
              </select>
              <Textarea value={reviewBody} onChange={(event) => setReviewBody(event.target.value)} rows={4} aria-label="Review body" />
              <div className="flex justify-end"><Button disabled={!reviewBody.trim() || reviewMutation.isPending} onClick={() => reviewMutation.mutate()}>{reviewMutation.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}Submit review</Button></div>
            </CardContent></Card>}
          </div>
        </TabsContent>

        <TabsContent value="manage" className="mt-5 grid gap-5 xl:grid-cols-2">
          <Card><CardHeader><CardTitle className="text-base">Edit title and description</CardTitle></CardHeader><CardContent className="space-y-3">
            <label className="block space-y-1 text-sm"><span>Title</span><Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={256} /></label>
            <label className="block space-y-1 text-sm"><span>Description</span><Textarea value={body} onChange={(event) => setBody(event.target.value)} rows={10} /></label>
            <div className="flex justify-end"><Button disabled={!title.trim() || metadataMutation.isPending} onClick={() => metadataMutation.mutate()}><Save className="mr-2 size-4" />Save metadata</Button></div>
          </CardContent></Card>
          <div className="space-y-5">
            <Card><CardHeader><CardTitle className="text-base">Labels</CardTitle><p className="text-xs text-muted-foreground">Comma-separated labels. Saving replaces the complete label set.</p></CardHeader><CardContent className="space-y-3">
              <Input value={labels} onChange={(event) => setLabels(event.target.value)} aria-label="Labels" placeholder="bug, priority:high" />
              <div className="flex justify-end"><Button disabled={labelsMutation.isPending} onClick={() => labelsMutation.mutate()}>Save labels</Button></div>
            </CardContent></Card>
            <Card><CardHeader><CardTitle className="text-base">People and milestone</CardTitle><p className="text-xs text-muted-foreground">Use GitHub logins, team slugs, and a milestone number; leave milestone blank to clear it.</p></CardHeader><CardContent className="space-y-3">
              <Field label="Assignees" value={assignees} onChange={setAssignees} placeholder="login, another-login" />
              <Field label="Requested reviewers" value={reviewers} onChange={setReviewers} placeholder="login, another-login" />
              <Field label="Requested teams" value={teams} onChange={setTeams} placeholder="team-slug" />
              <Field label="Milestone number" value={milestone} onChange={setMilestone} placeholder="e.g. 3" />
              <div className="flex justify-end"><Button disabled={peopleMutation.isPending || (!!milestone.trim() && (!Number.isInteger(Number(milestone)) || Number(milestone) < 1))} onClick={() => peopleMutation.mutate()}>Save people</Button></div>
            </CardContent></Card>
          </div>
        </TabsContent>
      </Tabs>

      <ConfirmDialog action={confirmAction} busy={actionMutation.isPending} onClose={() => setConfirmAction(null)} onConfirm={() => confirmAction && actionMutation.mutate(confirmAction)} />
    </div>
  )
}

function AnalysisSection({ data }: { data: PullRequestDetailsResponse }) {
  const analyses = data.analyses
    .filter((item) => item.head_sha === data.pr.headSha)
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
  return <Card><CardHeader>
    <div><CardTitle className="text-base">Merge Pilot analysis</CardTitle><p className="mt-1 text-xs text-muted-foreground">Current PR head · newest analysis first</p></div>
  </CardHeader><CardContent className="space-y-3">
    {!analyses.length ? <p className="text-sm text-muted-foreground">No analysis is available for this PR head.</p> : analyses.map((item) => <div key={item.id} className="rounded-md border p-3">
      <div className="flex flex-wrap justify-between gap-2"><strong className="text-sm">{item.kind === "SAFETY" && item.model === "not_called" ? "SAFETY · SKIPPED" : item.kind}</strong><span className="text-xs text-muted-foreground">{item.model === "not_called" ? "Not run (rules rejected or diff unavailable/too large)" : item.model ?? "Model unavailable"} · {item.prompt_version ?? "Prompt version unavailable"} · {new Date(item.created_at).toLocaleString()}</span></div>
      <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(item.result, null, 2)}</pre>
    </div>)}
  </CardContent></Card>
}

function ConfirmDialog({ action, busy, onClose, onConfirm }: {
  action: ConfirmAction | null
  busy: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  const copy = confirmationCopy(action)
  return <AlertDialog open={!!action} onOpenChange={(open) => !open && onClose()}>
    {action && <AlertDialogContent><AlertDialogHeader>
      <AlertDialogTitle>{copy.title}</AlertDialogTitle>
      <AlertDialogDescription>{copy.description}</AlertDialogDescription>
    </AlertDialogHeader><AlertDialogFooter>
      <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
      <AlertDialogAction disabled={busy} onClick={(event) => { event.preventDefault(); onConfirm() }} className={copy.danger ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : undefined}>
        {busy && <Loader2 className="mr-2 size-4 animate-spin" />}{copy.confirm}
      </AlertDialogAction>
    </AlertDialogFooter></AlertDialogContent>}
  </AlertDialog>
}

function confirmationCopy(action: ConfirmAction | null) {
  if (action === "merge") return { title: "Merge this pull request?", description: "The backend will run its merge safety checks and then attempt a real GitHub merge.", confirm: "Merge pull request", danger: true }
  if (action === "rebase") return { title: "Rebase and rewrite this branch?", description: "The backend will rebase this same-repository branch onto the latest base. This changes commit SHAs and can invalidate existing approvals or checks. The push is guarded by the current head SHA.", confirm: "Rebase branch", danger: true }
  if (action === "update-branch") return { title: "Update the pull request branch?", description: "GitHub will update the PR branch with the latest base-branch changes using its configured update behavior.", confirm: "Update branch", danger: false }
  if (action === "close") return { title: "Close this pull request?", description: "The pull request will be closed on GitHub.", confirm: "Close pull request", danger: true }
  if (action === "reopen") return { title: "Reopen this pull request?", description: "The pull request will be reopened on GitHub.", confirm: "Reopen pull request", danger: false }
  if (action === "draft") return { title: "Convert this pull request to draft?", description: "Review requests and merge readiness may change.", confirm: "Convert to draft", danger: false }
  if (action === "ready") return { title: "Mark this pull request ready?", description: "GitHub will mark the pull request ready for review.", confirm: "Mark ready", danger: false }
  return { title: "", description: "", confirm: "Confirm", danger: false }
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder: string }) {
  return <label className="block space-y-1 text-sm"><span>{label}</span><Input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} /></label>
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-3 border-b pb-2 last:border-0 last:pb-0"><span className="text-muted-foreground">{label}</span><span className="text-right font-medium">{value}</span></div>
}

function PageState({ message }: { message: string }) {
  return <Card><CardContent className="py-12 text-center text-sm text-muted-foreground">{message}</CardContent></Card>
}

function PageError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return <Card><CardContent className="space-y-3 py-12 text-center"><p role="alert" className="text-sm text-destructive">{errorText(error)}</p>{error instanceof ApiError && error.correlationId && <p className="text-xs text-muted-foreground">Correlation ID: {error.correlationId}</p>}<Button variant="outline" onClick={onRetry}>Retry</Button></CardContent></Card>
}

function EmptyCard({ message }: { message: string }) {
  return <Card><CardContent className="py-8 text-sm text-muted-foreground">{message}</CardContent></Card>
}

function splitValues(value: string) {
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))]
}

function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date)
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "The request failed."
}
