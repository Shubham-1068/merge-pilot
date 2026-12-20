"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { DndContext, type DragEndEvent, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core"
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  Activity, AlertCircle, ArrowUpRight, Check, Clock3, FileCode2, GitMerge,
  GitPullRequest, GripVertical, History, Inbox, ListChecks, Loader2, LogOut, Pause,
  Play, RefreshCw, Search, Settings2, ShieldCheck,
} from "lucide-react"
import { queueApi, ApiError } from "@/lib/merge-queue/api"
import type {
  ActivityEvent, CanonicalQueueConfig, PullRequestDetailResponse, QueueData,
  QueuePullRequest, Repository, ReviewItem,
} from "@/lib/merge-queue/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "sonner"

type Panel = "queue" | "review" | "activity" | "settings"
type PendingAction =
  | { kind: "reject"; item: ReviewItem }
  | { kind: "merge"; item: ReviewItem }
  | { kind: "approve-plan"; item: ReviewItem }
  | { kind: "merge-pr"; prId: string; number: number; title: string }
  | { kind: "pause" | "resume" | "replan" }
type RescoreProgress = {
  repoId: string
  startedAt: number
  basePlanId: string | null
  basePlanVersion: number | null
  phase: "queued" | "complete"
}

const READY_STATUSES = new Set(["AUTO_MERGE_APPROVED", "MERGING", "MERGED"])
const REVIEW_STATUSES = new Set(["RECEIVED", "CLASSIFIED", "ANALYZING", "AWAITING_REVIEW", "BLOCKED", "STALE"])

const navigation: { id: Panel; label: string; icon: typeof Inbox }[] = [
  { id: "queue", label: "Queue", icon: Inbox },
  { id: "review", label: "Review", icon: ListChecks },
  { id: "activity", label: "Activity", icon: History },
  { id: "settings", label: "Settings", icon: Settings2 },
]

export default function MergeQueueApp({ initialPanel = "queue" }: { initialPanel?: Panel }) {
  const [panel, setPanel] = useState<Panel>(initialPanel)
  const [repoId, setRepoId] = useState("")
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [rescoreProgress, setRescoreProgress] = useState<RescoreProgress | null>(null)
  const [progressClock, setProgressClock] = useState(Date.now())
  const router = useRouter()
  const queryClient = useQueryClient()
  const repos = useQuery({ queryKey: ["repos"], queryFn: queueApi.getRepos })

  useEffect(() => {
    if (!repoId && repos.data?.length) setRepoId(repos.data[0].id)
    if (repoId && repos.data && !repos.data.some((repository) => repository.id === repoId)) {
      setRepoId(repos.data[0]?.id ?? "")
    }
  }, [repoId, repos.data])

  const repo = repos.data?.find((item) => item.id === repoId)
  const queue = useQuery({
    queryKey: ["queue", repoId],
    queryFn: () => queueApi.getQueue(repoId),
    enabled: !!repoId,
    refetchInterval: rescoreProgress?.repoId === repoId && rescoreProgress.phase === "queued" ? 2_000 : 15_000,
  })
  const autoMerges = useQuery({
    queryKey: ["auto-merges", repoId],
    queryFn: () => queueApi.getAutoMerges(repoId),
    enabled: !!repoId,
    refetchInterval: rescoreProgress?.repoId === repoId && rescoreProgress.phase === "queued" ? 2_000 : 15_000,
  })
  const reviews = useQuery({
    queryKey: ["reviews", repoId],
    queryFn: () => queueApi.getReviews(repoId),
    enabled: !!repoId,
    refetchInterval: rescoreProgress?.repoId === repoId && rescoreProgress.phase === "queued" ? 2_000 : 15_000,
  })
  const config = useQuery({
    queryKey: ["config", repoId],
    queryFn: () => queueApi.getConfig(repoId),
    enabled: !!repoId,
  })
  const activity = useQuery({
    queryKey: ["activity", repoId],
    queryFn: () => queueApi.getActivity(repoId),
    enabled: !!repoId,
  })

  const refreshRepository = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["repos"] }),
    queryClient.invalidateQueries({ queryKey: ["queue", repoId] }),
    queryClient.invalidateQueries({ queryKey: ["auto-merges", repoId] }),
    queryClient.invalidateQueries({ queryKey: ["reviews", repoId] }),
    queryClient.invalidateQueries({ queryKey: ["activity", repoId] }),
  ])
  const actionMutation = useMutation({
    mutationFn: async (action: PendingAction) => {
      if (action.kind === "approve-plan") {
        return queueApi.approveReview(action.item.id)
      }
      if (action.kind === "reject") return queueApi.rejectReview(action.item.id)
      if (action.kind === "merge") {
        if (!action.item.prId) throw new Error("This review item is not associated with a pull request.")
        return queueApi.approveReview(action.item.id)
      }
      if (action.kind === "merge-pr") return queueApi.merge(action.prId)
      if (action.kind === "pause") return queueApi.pause(repoId)
      if (action.kind === "resume") return queueApi.resume(repoId)
      return queueApi.replan(repoId)
    },
    retry: false,
    onMutate: (action) => {
      if (action.kind === "replan") {
        setRescoreProgress({
          repoId,
          startedAt: Date.now(),
          basePlanId: queue.data?.plan.id ?? null,
          basePlanVersion: queue.data?.plan.version ?? null,
          phase: "queued",
        })
      }
    },
    onSuccess: async (result, action) => {
      await refreshRepository()
      if (action.kind === "merge-pr" && (!("merged" in result) || result.merged !== true)) {
        toast.error("The backend did not confirm that the pull request merged.")
        return
      }
      setPendingAction(null)
      const messages: Record<PendingAction["kind"], string> = {
        reject: "Review rejected",
        merge: "Merge attempt confirmed",
        "approve-plan": "Plan approved",
        "merge-pr": "Pull request merged",
        pause: "Repository queue paused",
        resume: "Repository queue resumed",
        replan: "Rescore queued. Progress is shown above the queue.",
      }
      toast.success(messages[action.kind])
    },
    onError: async (error, action) => {
      if (action.kind === "replan") setRescoreProgress(null)
      await Promise.all([
        refreshRepository(),
        ...(action.kind === "merge-pr"
          ? [queryClient.invalidateQueries({ queryKey: ["pr", action.prId] })]
          : action.kind === "merge" && action.item.prId
            ? [queryClient.invalidateQueries({ queryKey: ["pr", action.item.prId] })]
            : []),
      ])
      setPendingAction(null)
      if (error instanceof ApiError && error.status === 409) {
        toast.error(`The review is stale or the merge was not confirmed. The latest queue is being refreshed. ${error.message}`)
      } else {
        toast.error(error instanceof Error ? error.message : "The action failed.")
      }
    },
  })
  useEffect(() => {
    if (!rescoreProgress || rescoreProgress.phase !== "queued") return
    const interval = window.setInterval(() => setProgressClock(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [rescoreProgress?.phase, rescoreProgress?.startedAt])
  useEffect(() => {
    if (
      !rescoreProgress ||
      rescoreProgress.phase !== "queued" ||
      rescoreProgress.repoId !== repoId
    ) return
    const plan = queue.data?.plan
    if (!plan?.id) return
    const changed = plan.id !== rescoreProgress.basePlanId ||
      (plan.version !== null && rescoreProgress.basePlanVersion !== null &&
        plan.version > rescoreProgress.basePlanVersion)
    if (changed) setRescoreProgress((current) =>
      current?.startedAt === rescoreProgress.startedAt ? { ...current, phase: "complete" } : current,
    )
  }, [
    queue.data?.plan.id,
    queue.data?.plan.version,
    repoId,
    rescoreProgress?.basePlanId,
    rescoreProgress?.basePlanVersion,
    rescoreProgress?.phase,
    rescoreProgress?.repoId,
    rescoreProgress?.startedAt,
  ])
  useEffect(() => {
    if (!rescoreProgress || rescoreProgress.phase !== "complete") return
    const timeout = window.setTimeout(() => {
      setRescoreProgress((current) =>
        current?.startedAt === rescoreProgress.startedAt ? null : current,
      )
    }, 5_000)
    return () => window.clearTimeout(timeout)
  }, [rescoreProgress?.phase, rescoreProgress?.startedAt])
  const selectedPanelTitle = navigation.find((item) => item.id === panel)?.label ?? "Queue"
  const planReview = reviews.data?.find((item) =>
    item.queue === "PLAN" &&
    item.status === "open" &&
    item.planId !== null &&
    item.planId === queue.data?.plan.id,
  )

  if (repos.isError) {
    return <AccessState error={repos.error} onRetry={() => repos.refetch()} />
  }
  if (repos.isLoading) return <LoadingState />
  if (!repos.data?.length) return <EmptyState title="No repositories are available." detail="The backend returned no repositories for this maintainer." />
  if (!repoId || !repo) return <LoadingState />

  const authError = [queue.error, reviews.error, config.error, activity.error]
    .find((error) => error instanceof ApiError && [401, 403, 503].includes(error.status))
  if (authError) return <AccessState error={authError} onRetry={() => { void refreshRepository() }} />

  return (
    <div className="w-full space-y-6 text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground"><GitMerge className="size-5" /></div>
          <div>
            <p className="text-sm text-muted-foreground">Maintainer console</p>
            <h1 className="text-xl font-semibold">{repo.fullName} <span className="text-muted-foreground">/ {selectedPanelTitle}</span></h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="repository-picker">Repository</label>
          <select
            id="repository-picker"
            className="h-10 max-w-64 rounded-md border bg-card px-3 text-sm"
            value={repoId}
            onChange={(event) => setRepoId(event.target.value)}
          >
            {repos.data?.map((item) => <option value={item.id} key={item.id}>{item.fullName}</option>)}
          </select>
          {repo.paused && <Badge variant="outline"><Pause className="mr-1 size-3" />Paused</Badge>}
          {process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_ENABLE_MOCK_API === "true" &&
            <Badge variant="destructive">Mock data · read only</Badge>}
          <Button asChild variant="outline" size="sm" className="ml-1">
            <a href="/api/auth/signout"><LogOut className="mr-2 size-4" />Sign out</a>
          </Button>
        </div>
      </header>

      <nav className="flex flex-wrap gap-2 border-b pb-3" aria-label="Merge queue sections">
        {navigation.map(({ id, label, icon: Icon }) => (
          <Button key={id} size="sm" variant={panel === id ? "secondary" : "ghost"} onClick={() => setPanel(id)}>
            <Icon className="mr-2 size-4" />{label}
            {id === "review" && reviews.data && <span className="ml-2 rounded-full bg-background px-2 py-0.5 text-xs">{reviews.data.filter((item) => item.status === "open").length}</span>}
          </Button>
        ))}
      </nav>

      {rescoreProgress?.repoId === repoId && (
        <RescoreProgressPanel progress={rescoreProgress} now={progressClock} />
      )}

      {config.data?.merge?.dryRun === true && (
        <div className="flex items-center gap-3 rounded-md border bg-secondary px-4 py-3 text-sm text-secondary-foreground">
          <ShieldCheck className="size-4 shrink-0" />
          <p><strong>Dry run is enabled.</strong> Explicit maintainer merge actions still invoke a real backend merge attempt.</p>
        </div>
      )}

      {panel === "queue" && (
        queue.isLoading ? <LoadingState /> : queue.isError ? <ErrorState message={queue.error} onRetry={() => queue.refetch()} /> :
          <QueuePanel
            repo={repo}
            data={queue.data}
            autoMerges={autoMerges.data ?? []}
            reviews={reviews.data ?? []}
            reviewsError={reviews.error}
            onReviewsRetry={() => reviews.refetch()}
            activity={activity.data ?? []}
            activityLoading={activity.isLoading}
            activityError={activity.error}
            planReview={planReview}
            isRescoring={rescoreProgress?.repoId === repoId && rescoreProgress.phase === "queued"}
            onSelectPr={(id) => router.push(`/pull-requests/${encodeURIComponent(id)}`)}
            onConfirm={setPendingAction}
            onRefresh={() => { void refreshRepository() }}
            onActivityRetry={() => activity.refetch()}
            onQueueRetry={() => queue.refetch()}
          />
      )}
      {panel === "review" && (
        reviews.isLoading ? <LoadingState /> : reviews.isError ? <ErrorState message={reviews.error} onRetry={() => reviews.refetch()} /> :
          <ReviewPanel
            items={reviews.data ?? []}
            onSelectPr={(id) => router.push(`/pull-requests/${encodeURIComponent(id)}`)}
            onConfirm={setPendingAction}
          />
      )}
      {panel === "activity" && (
        activity.isLoading ? <LoadingState /> : activity.isError ? <ErrorState message={activity.error} onRetry={() => activity.refetch()} /> :
          <ActivityPanel events={activity.data ?? []} />
      )}
      {panel === "settings" && <SettingsPanel repoId={repoId} config={config.data} isLoading={config.isLoading} error={config.error} onRetry={() => config.refetch()} />}

      <ConfirmAction
        action={pendingAction}
        busy={actionMutation.isPending}
        onCancel={() => setPendingAction(null)}
        onConfirm={() => pendingAction && actionMutation.mutate(pendingAction)}
      />
    </div>
  )
}

function QueuePanel({
  repo, data, autoMerges, reviews, reviewsError, onReviewsRetry, activity, activityLoading,
  activityError, planReview, isRescoring, onSelectPr, onConfirm, onRefresh, onActivityRetry,
  onQueueRetry,
}: {
  repo: Repository
  data: QueueData | undefined
  autoMerges: QueuePullRequest[]
  reviews: ReviewItem[]
  reviewsError: unknown
  onReviewsRetry: () => void
  activity: ActivityEvent[]
  activityLoading: boolean
  activityError: unknown
  planReview?: ReviewItem
  isRescoring: boolean
  onSelectPr: (id: string) => void
  onConfirm: (action: PendingAction) => void
  onRefresh: () => void
  onActivityRetry: () => void
  onQueueRetry: () => void
}) {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<"all" | "ready" | "review">("all")
  const [editingOrder, setEditingOrder] = useState(false)
  const [order, setOrder] = useState<number[]>([])
  const [reorderError, setReorderError] = useState("")
  const rowElements = useRef(new Map<number, HTMLDivElement>())
  const rowPositions = useRef(new Map<number, number>())
  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const plan = data?.plan
  const pullRequests = data?.pullRequests ?? []
  const byNumber = new Map(pullRequests.map((pr) => [pr.number, pr]))
  const batchList = plan?.batches ?? []
  const allPlanNumbers = plan?.orderedPrNumbers ?? []
  const orderSignature = allPlanNumbers.join(",")
  const reorderedNumbers = editingOrder ? order : allPlanNumbers
  const orderedPullRequests = filter === "ready"
    ? autoMerges
    : reorderedNumbers.map((number) => byNumber.get(number)).filter((pr): pr is QueuePullRequest => !!pr)
  const readyCount = autoMerges.length
  const reviewCount = reviews.filter((item) => item.status === "open").length
  const searchTerm = search.trim().toLowerCase()
  const visibleNumbers = new Set(
    orderedPullRequests
      .filter((pr) => (filter === "ready" || matchesFilter(pr, filter, reviews)) && `${pr.number} ${pr.title} ${pr.author}`.toLowerCase().includes(searchTerm))
      .map((pr) => pr.number),
  )
  const visiblePullRequests = orderedPullRequests.filter((pr) => visibleNumbers.has(pr.number))
  useLayoutEffect(() => {
    const previous = rowPositions.current
    const next = new Map<number, number>()
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    rowElements.current.forEach((element, number) => {
      const top = element.getBoundingClientRect().top
      const oldTop = previous.get(number)
      next.set(number, top)
      if (reduceMotion || oldTop === undefined || Math.abs(oldTop - top) < 1) return
      element.style.transform = `translateY(${oldTop - top}px)`
      window.requestAnimationFrame(() => {
        element.style.transform = "translateY(0)"
      })
      element.addEventListener("transitionend", () => {
        element.style.transform = ""
      }, { once: true })
    })
    rowPositions.current = next
  }, [orderSignature])
  const waitingMinutes = pullRequests.reduce((sum, pr) => {
    if (!pr.createdAt) return sum
    return sum + Math.max(0, Date.now() - new Date(pr.createdAt).getTime())
  }, 0)
  const averageWait = pullRequests.some((pr) => pr.createdAt)
    ? Math.round(waitingMinutes / pullRequests.filter((pr) => pr.createdAt).length / 60_000)
    : null
  const planReorderItem = planReview
  const reorder = useMutation({
    mutationFn: () => {
      if (!planReorderItem) throw new Error("There is no open plan review to reorder.")
      return queueApi.reorder(planReorderItem.id, order)
    },
    retry: false,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["queue", repo.id] }),
        queryClient.invalidateQueries({ queryKey: ["reviews", repo.id] }),
      ])
      setEditingOrder(false)
      setReorderError("")
      toast.success("Plan order saved")
    },
    onError: async (error) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["queue", repo.id] }),
        queryClient.invalidateQueries({ queryKey: ["reviews", repo.id] }),
      ])
      setReorderError(error instanceof Error ? error.message : "The backend rejected the proposed order.")
    },
  })

  const beginReorder = () => {
    setOrder([...allPlanNumbers])
    setReorderError("")
    setEditingOrder(true)
  }
  const handleDragEnd = (event: DragEndEvent, batch: QueuePullRequest[]) => {
    if (!event.over || event.active.id === event.over.id) return
    const batchNumbers = batch.map((pr) => pr.number)
    const from = order.indexOf(Number(event.active.id))
    const to = order.indexOf(Number(event.over.id))
    if (from < 0 || to < 0 || !batchNumbers.includes(order[from]) || !batchNumbers.includes(order[to])) return
    setOrder(arrayMove(order, from, to))
    setReorderError("")
  }
  const startPlanOrder = () => {
    if (!planReview) {
      toast.error("No open plan review is available for this plan.")
      return
    }
    beginReorder()
  }
  const pauseAction = repo.paused ? "resume" : "pause"

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeading eyebrow="Recommended merge order" title="Merge queue" description="Queue status and sequencing are read from the backend." />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={onRefresh}><RefreshCw className="mr-2 size-4" />Refresh</Button>
          <Button variant="outline" disabled={isRescoring} onClick={() => onConfirm({ kind: "replan" })}><RefreshCw className="mr-2 size-4" />{isRescoring ? "Rescoring…" : "Rescore queue"}</Button>
          <Button variant="outline" onClick={() => onConfirm({ kind: pauseAction })}>
            {repo.paused ? <Play className="mr-2 size-4" /> : <Pause className="mr-2 size-4" />}{repo.paused ? "Resume" : "Pause"}
          </Button>
          {planReview && <Button onClick={() => onConfirm({ kind: "approve-plan", item: planReview })}><Check className="mr-2 size-4" />Approve plan</Button>}
        </div>
      </div>

      {plan?.status && <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-muted-foreground">Plan status</span><Badge variant="secondary">{plan.status}</Badge>{plan.version !== null && <span className="text-muted-foreground">Version {plan.version}</span>}{plan.createdAt && <span className="text-muted-foreground">Created {formatTime(plan.createdAt)}</span>}</div>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Auto-merge approved" value={readyCount} detail="from backend history" icon={<Check className="size-4" />} />
        <MetricCard label="Open review items" value={reviewCount} detail="all review queues" icon={<AlertCircle className="size-4" />} />
        <MetricCard label="Average wait" value={averageWait === null ? "Unavailable" : formatDuration(averageWait)} detail="only where creation time exists" icon={<Clock3 className="size-4" />} />
        <MetricCard label="Pull requests" value={pullRequests.length} detail={`${batchList.length} planned batches`} icon={<GitPullRequest className="size-4" />} />
      </div>
      {Boolean(reviewsError) && <ErrorState message={reviewsError} onRetry={onReviewsRetry} />}

      {planReview && filter !== "ready" && <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-primary/20 bg-primary/5 px-4 py-3">
        <p className="text-sm">An open plan review is available. Reorder submits the complete PR-number order; approval is a separate action.</p>
        <Button size="sm" variant="outline" onClick={editingOrder ? () => setEditingOrder(false) : startPlanOrder}>{editingOrder ? "Cancel reorder" : "Edit order"}</Button>
      </div>}
      {editingOrder && filter !== "ready" && <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-3 text-sm">
        <span>Drag pull requests within their current batch.</span>
        <Button size="sm" onClick={() => reorder.mutate()} disabled={reorder.isPending || order.length !== allPlanNumbers.length || new Set(order).size !== allPlanNumbers.length}>
          {reorder.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}Save order
        </Button>
        {reorderError && <p role="alert" className="basis-full text-destructive">{reorderError}</p>}
      </div>}
      {reorder.isPending && <InlineProgress label="Saving your order and refreshing the queue…" />}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,0.75fr)]">
        <Card>
          <CardHeader className="gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><CardTitle className="text-lg">In the queue</CardTitle><p className="mt-1 text-sm text-muted-foreground">{filter === "ready" ? "Auto-approved and merged PRs from backend history." : "Plan order and PR status reflect the latest backend response."}</p></div>
              <div className="relative"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a pull request" aria-label="Search pull requests" className="w-full pl-9 sm:w-56" /></div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <div className="flex gap-1" role="group" aria-label="Filter pull requests">
                {(["all", "ready", "review"] as const).map((value) => <Button key={value} size="sm" variant={filter === value ? "secondary" : "ghost"} onClick={() => setFilter(value)}>{filterLabel(value)}</Button>)}
              </div>
              {plan?.createdAt && <span className="text-xs text-muted-foreground">Plan created {formatTime(plan.createdAt)}</span>}
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            {filter === "ready" && !autoMerges.length ? <EmptyState title="No auto-approved pull requests." detail="Approved and merged PRs appear here after the backend records an AUTO_MERGE decision." /> :
              filter !== "ready" && !plan?.id ? <EmptyState title="No current merge plan." detail="A plan will appear after the backend worker processes the repository queue." /> :
              filter !== "ready" && !pullRequests.length ? <EmptyState title="No open pull requests." detail="The backend returned no pull requests for this queue." /> :
              !visibleNumbers.size ? <EmptyState title="No pull requests match this view." detail="Try another filter or clear the search." /> :
              filter === "ready"
                ? <div className="flex flex-col gap-2">{visiblePullRequests.map((pr) => <div key={pr.id} className="queue-flip-row"><SortablePrRow pr={pr} editable={false} onSelect={() => onSelectPr(pr.id)} /></div>)}</div>
                : <div className="flex flex-col gap-5">
                    {batchList.map((batch) => {
                      const numberOrder = editingOrder
                        ? reorderedNumbers.filter((number) => batch.pullRequests.some((pr) => pr.number === number))
                        : batch.pullRequests.map((pr) => pr.number)
                      const rows = numberOrder
                        .map((number) => byNumber.get(number))
                        .filter((pr): pr is QueuePullRequest => !!pr && visibleNumbers.has(pr.number))
                      if (!rows.length) return null
                      return <section key={batch.id}>
                        <h2 className="mb-2 text-sm font-semibold">{batch.label}</h2>
                        {editingOrder
                          ? <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(event) => handleDragEnd(event, rows)}>
                              <SortableContext items={rows.map((pr) => String(pr.number))} strategy={verticalListSortingStrategy}>
                                <div className="flex flex-col gap-2">{rows.map((pr) => <div key={pr.id} ref={(element) => { if (element) rowElements.current.set(pr.number, element); else rowElements.current.delete(pr.number) }} className="queue-flip-row"><SortablePrRow pr={pr} editable onSelect={() => onSelectPr(pr.id)} /></div>)}</div>
                              </SortableContext>
                            </DndContext>
                          : <div className="flex flex-col gap-2">{rows.map((pr) => <div key={pr.id} ref={(element) => { if (element) rowElements.current.set(pr.number, element); else rowElements.current.delete(pr.number) }} className="queue-flip-row"><SortablePrRow pr={pr} editable={false} onSelect={() => onSelectPr(pr.id)} /></div>)}</div>}
                      </section>
                    })}
                  </div>}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-xs text-muted-foreground">
              <span>{filter === "ready" ? `${autoMerges.length} auto-approved pull requests` : `${pullRequests.length} pull requests returned`}</span>
              <Button variant="ghost" size="sm" onClick={onQueueRetry}>Refresh queue</Button>
            </div>
          </CardContent>
        </Card>
        <aside className="flex min-w-0 flex-col gap-5">
          <Card>
            <CardHeader className="pb-3"><CardTitle className="text-base">Queue status</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <p>Repository: <strong>{repo.fullName}</strong></p>
              <p>Default branch: <strong>{repo.defaultBranch || "Unavailable"}</strong></p>
              <p>Open reviews: <strong>{reviews.filter((item) => item.status === "open").length}</strong></p>
              <p className="text-xs text-muted-foreground">The dashboard does not calculate merge safety, overlap, or sequencing.</p>
            </CardContent>
          </Card>
          <ActivityCard events={activity.slice(0, 4)} loading={activityLoading} error={activityError} onRetry={onActivityRetry} />
        </aside>
      </div>
    </div>
  )
}

function ReviewPanel({ items, onSelectPr, onConfirm }: {
  items: ReviewItem[]
  onSelectPr: (id: string) => void
  onConfirm: (action: PendingAction) => void
}) {
  const [tab, setTab] = useState("decision")
  const selected = items.filter((item) => item.status === "open" && (tab === "blocked" ? item.queue === "BLOCKED" : item.queue !== "BLOCKED"))
  const staleItems = items.filter((item) => item.status === "stale")
  return <div className="flex flex-col gap-6">
    <PageHeading eyebrow="Maintainer decisions" title="Review" description="Approve or reject whole review items. Backend analysis cards are informational only." />
    {staleItems.length > 0 && <Card><CardHeader><CardTitle className="text-base">Stale reviews</CardTitle></CardHeader><CardContent className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">These items were invalidated by a newer PR head or plan and cannot be acted on.</p>
      {staleItems.map((item) => {
        const prId = item.prId
        return <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
          <span>{item.pr?.pr.title ?? `Plan ${item.planId ?? ""}`}</span><Badge variant="outline">STALE</Badge>
          {item.pr && prId && <Button size="sm" variant="ghost" onClick={() => onSelectPr(prId)}>Details</Button>}
        </div>
      })}
    </CardContent></Card>}
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList><TabsTrigger value="decision">Needs decision</TabsTrigger><TabsTrigger value="blocked">Blocked</TabsTrigger></TabsList>
      <TabsContent value={tab} className="mt-5">
        {!selected.length
          ? <EmptyState title={tab === "blocked" ? "No open blocked reviews." : "No open review decisions."} detail="Review items are read from the backend." />
          : <div className="flex flex-col gap-4">{selected.map((item) => <ReviewCard key={item.id} item={item} onSelect={onSelectPr} onConfirm={onConfirm} />)}</div>}
      </TabsContent>
    </Tabs>
  </div>
}

function ReviewCard({ item, onSelect, onConfirm }: {
  item: ReviewItem
  onSelect: (id: string) => void
  onConfirm: (action: PendingAction) => void
}) {
  const pr = item.pr?.pr
  const planReview = item.queue === "PLAN"
  return <Card><CardContent className="p-5">
    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2"><Badge variant="secondary">{item.queue}</Badge><Badge variant="outline">{item.status}</Badge></div>
        <p className="text-base font-semibold">{planReview ? `Plan ${item.planId ?? ""}` : pr?.title ?? "Pull request detail unavailable"}</p>
        {pr && <p className="mt-1 text-xs text-muted-foreground">{pr.author} · #{pr.number} · {pr.category}</p>}
      </div>
      {pr && <Button variant="outline" size="sm" onClick={() => onSelect(pr.id)}>Details<ArrowUpRight className="ml-2 size-4" /></Button>}
    </div>
    {item.queue === "BLOCKED" && <div className="mt-4 rounded-md border border-destructive/20 bg-destructive/5 p-4">
      <p className="text-sm font-medium">Blocked review</p>
      <p className="mt-1 text-sm text-muted-foreground">Reopen is not supported by the backend API.</p>
    </div>}
    {item.pr && <CurrentAnalysisList detail={item.pr} />}
    {item.queue !== "BLOCKED" && <div className="mt-4 flex flex-wrap gap-2">
      {planReview
        ? <>
            <Button variant="outline" onClick={() => onConfirm({ kind: "reject", item })}>Reject plan</Button>
            <Button onClick={() => onConfirm({ kind: "approve-plan", item })}>Approve plan</Button>
          </>
        : <>
            <Button variant="outline" onClick={() => onConfirm({ kind: "reject", item })}>Reject</Button>
            <Button onClick={() => onConfirm({ kind: "merge", item })}>Approve and merge</Button>
          </>}
    </div>}
  </CardContent></Card>
}

function ActivityPanel({ events }: { events: ActivityEvent[] }) {
  const [filter, setFilter] = useState("all")
  const [search, setSearch] = useState("")
  const filtered = events.filter((event) => {
    const haystack = `${event.action} ${event.entity} ${event.actor} ${event.entityId} ${JSON.stringify(event.after ?? "")} ${JSON.stringify(event.before ?? "")}`.toLowerCase()
    const matchesFilter = filter === "all" ? true : haystack.includes(filter)
    const term = search.trim().toLowerCase()
    const matchesSearch = !term || haystack.includes(term)
    return matchesFilter && matchesSearch
  })
  return <div className="flex flex-col gap-6">
    <PageHeading eyebrow="Audit log" title="Activity" description="A bounded, newest-first audit feed. Search and filters apply to the 500 events returned by the backend." />
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter activity">
        {[["all", "All"], ["merge", "Merge"], ["review", "Review"], ["blocked", "Blocked"], ["plan", "Plan"], ["config", "Config"]].map(([value, label]) =>
          <Button key={value} size="sm" variant={filter === value ? "default" : "outline"} onClick={() => setFilter(value)}>{label}</Button>)}
      </div>
      <div className="relative w-full sm:w-72">
        <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
        <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search activity..." aria-label="Search activity" className="pl-9" />
      </div>
    </div>
    <p className="text-xs text-muted-foreground">{filtered.length} of {events.length} events shown</p>
    {!filtered.length ? <EmptyState title="No matching activity." detail="Try a different filter or search term." /> :
      <Card><CardContent className="p-5"><div className="flex flex-col">{filtered.map((event, index) => <ActivityRow key={event.id} event={event} last={index === filtered.length - 1} />)}</div></CardContent></Card>}
  </div>
}

function SettingsPanel({ repoId, config, isLoading, error, onRetry }: {
  repoId: string
  config: CanonicalQueueConfig | undefined
  isLoading: boolean
  error: unknown
  onRetry: () => void
}) {
  const [draft, setDraft] = useState("")
  const [draftObj, setDraftObj] = useState<CanonicalQueueConfig | null>(null)
  const [validation, setValidation] = useState<{ valid: boolean; errors: string[] } | null>(null)
  const [parseError, setParseError] = useState("")
  const [mode, setMode] = useState<"visual" | "json">("visual")
  useEffect(() => {
    if (config) {
      setDraft(JSON.stringify(config, null, 2))
      setDraftObj(config)
      setParseError("")
      setValidation(null)
    }
  }, [config, repoId])
  const validate = useMutation({
    mutationFn: (candidate: CanonicalQueueConfig) => queueApi.validateConfig(repoId, candidate),
    retry: false,
    onSuccess: (result) => {
      const errors = (result.errors ?? []).map((item) => `${item.path.join(".")}: ${item.message}`)
      setValidation({ valid: result.valid, errors })
    },
    onError: (reason) => toast.error(reason instanceof Error ? reason.message : "Configuration validation failed."),
  })
  const applyObject = (next: CanonicalQueueConfig) => {
    setDraftObj(next)
    setDraft(JSON.stringify(next, null, 2))
    setValidation(null)
    setParseError("")
  }
  const applyJson = (value: string) => {
    setDraft(value)
    setValidation(null)
    try {
      const parsed: unknown = JSON.parse(value)
      if (!isRecord(parsed)) { setParseError("Configuration must be a JSON object."); setDraftObj(null); return }
      setParseError("")
      setDraftObj(parsed as CanonicalQueueConfig)
    } catch (reason) {
      setParseError(reason instanceof Error ? reason.message : "Invalid JSON.")
      setDraftObj(null)
    }
  }
  const setField = (path: string[], value: unknown) => {
    const base: any = structuredClone(draftObj ?? config ?? {})
    let cur: any = base
    for (let i = 0; i < path.length - 1; i++) { cur[path[i]] = { ...(cur[path[i]] ?? {}) }; cur = cur[path[i]] }
    cur[path[path.length - 1]] = value
    applyObject(base)
  }
  const get = (path: string[], fallback: any = undefined) => {
    let cur: any = draftObj ?? config
    for (const key of path) cur = cur?.[key]
    return cur ?? fallback
  }
  const protectedPaths = Array.isArray(get(["protected","paths"], [])) ? get(["protected","paths"], []) as string[] : []
  const nonFunctionalPaths = Array.isArray(get(["classification","nonFunctionalPaths"], [])) ? get(["classification","nonFunctionalPaths"], []) as string[] : []
  const rules = Array.isArray(get(["autoMerge","rules"], [])) ? get(["autoMerge","rules"], []) as any[] : []

  return <div className="flex flex-col gap-6">
    <PageHeading eyebrow="Rules and safety" title="Settings" description="Review and validate the canonical backend configuration. Use the visual editor or raw JSON. Validation does not save changes." />
    {isLoading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={onRetry} /> : config && <>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(280px,0.8fr)]">
        <Card>
          <CardHeader className="gap-4 border-b">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base"><FileCode2 className="size-4" />Validate configuration</CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">Edit visually or in raw JSON. Both views stay in sync.</p>
              </div>
              <div className="flex gap-1">
                <Button size="sm" variant={mode === "visual" ? "secondary" : "ghost"} onClick={() => setMode("visual")}>Visual editor</Button>
                <Button size="sm" variant={mode === "json" ? "secondary" : "ghost"} onClick={() => setMode("json")}>Raw JSON</Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-5">
            {mode === "visual" ? <div className="flex flex-col gap-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-sm">
                  <span className="font-medium">Merge method</span>
                  <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={String(get(["merge","method"], "squash"))} onChange={(e) => setField(["merge","method"], e.target.value)}>
                    {["merge","squash","rebase"].map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                  <span className="text-xs text-muted-foreground">How approved PRs are merged.</span>
                </label>
                <label className="flex flex-col gap-1.5 text-sm">
                  <span className="font-medium">Minimum approvals</span>
                  <Input type="number" min={0} value={Number(get(["merge","minApprovals"], 0))} onChange={(e) => setField(["merge","minApprovals"], Number(e.target.value || 0))} />
                  <span className="text-xs text-muted-foreground">Required for functional PRs.</span>
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex items-center justify-between gap-3 rounded-md border p-3">
                  <div><p className="text-sm font-medium">Require green checks</p><p className="text-xs text-muted-foreground">Block merge when checks fail.</p></div>
                  <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={Boolean(get(["merge","requireChecksGreen"], false))} onChange={(e) => setField(["merge","requireChecksGreen"], e.target.checked)} />
                </label>
                <label className="flex items-center justify-between gap-3 rounded-md border p-3">
                  <div><p className="text-sm font-medium">Dry run</p><p className="text-xs text-muted-foreground">Evaluate without merging.</p></div>
                  <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={Boolean(get(["merge","dryRun"], false))} onChange={(e) => setField(["merge","dryRun"], e.target.checked)} />
                </label>
              </div>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">LLM minimum confidence</span>
                <Input type="number" min={0} max={1} step={0.01} value={Number(get(["llm","minConfidence"], 0))} onChange={(e) => setField(["llm","minConfidence"], Number(e.target.value || 0))} />
                <span className="text-xs text-muted-foreground">Value between 0 and 1.</span>
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">Protected paths</span>
                <Textarea rows={5} className="font-mono text-xs" value={protectedPaths.join("\n")} onChange={(e) => setField(["protected","paths"], e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))} placeholder="One path/glob per line" />
                <span className="text-xs text-muted-foreground">One path or glob per line. These are treated as sensitive.</span>
              </label>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">Non-functional paths</span>
                <Textarea rows={4} className="font-mono text-xs" value={nonFunctionalPaths.join("\n")} onChange={(e) => setField(["classification","nonFunctionalPaths"], e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))} placeholder="One path/glob per line" />
                <span className="text-xs text-muted-foreground">One path or glob per line.</span>
              </label>
              <div className="rounded-md border bg-muted/30 p-3">
                <p className="text-sm font-medium">Auto-merge rules</p>
                <p className="mt-1 text-xs text-muted-foreground">{rules.length ? `${rules.length} rule(s) configured. Edit full rule details in Raw JSON.` : "No rules returned."}</p>
                {rules.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{rules.map((r: any, i: number) => <Badge key={String(r.id ?? i)} variant="secondary" className="font-mono">{String(r.id ?? `rule-${i + 1}`)} · {String(r.action ?? "unknown")}</Badge>)}</div>}
              </div>
            </div>
            : <div>
                <Textarea value={draft} onChange={(event) => applyJson(event.target.value)} rows={24} className="font-mono text-xs" aria-label="Configuration JSON draft" />
                <p className="mt-2 text-xs text-muted-foreground">Edits here update the visual editor when the JSON is valid.</p>
              </div>}
            {parseError && <p role="alert" className="mt-3 text-sm text-destructive">{parseError}</p>}
            {validation && <div className={`mt-3 rounded-md border p-3 text-sm ${validation.valid ? "border-emerald-600/30 bg-emerald-600/5" : "border-destructive/30 bg-destructive/5"}`}>
              <p className="font-medium">{validation.valid ? "Configuration is valid." : "Configuration errors"}</p>
              {validation.errors.map((message, index) => <p key={`${index}-${message}`} className="mt-1 text-muted-foreground">{message}</p>)}
            </div>}
            <div className="mt-4 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">Validates against backend rules only. No save endpoint.</p>
              <Button disabled={validate.isPending} onClick={() => {
                try {
                  const candidate: unknown = JSON.parse(draft)
                  if (!isRecord(candidate)) { setParseError("Configuration must be a JSON object."); return }
                  setParseError(""); validate.mutate(candidate as CanonicalQueueConfig)
                } catch (reason) { setParseError(reason instanceof Error ? reason.message : "Invalid JSON.") }
              }}>{validate.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}Validate draft</Button>
            </div>
          </CardContent>
        </Card>
        <div className="flex flex-col gap-5">
          <Card><CardHeader><CardTitle className="text-base">Current values</CardTitle></CardHeader><CardContent className="flex flex-col gap-3 text-sm">
            <p>Method: <strong>{String(get(["merge","method"], "Unavailable"))}</strong></p>
            <p>Require green checks: <strong>{displayBoolean(get(["merge","requireChecksGreen"]))}</strong></p>
            <p>Functional PR minimum approvals: <strong>{String(get(["merge","minApprovals"], "Unavailable"))}</strong></p>
            <p>Dry run: <strong>{displayBoolean(get(["merge","dryRun"]))}</strong></p>
            <p className="text-xs text-muted-foreground">This approval count applies to functional PRs. Non-functional auto-merge skips this app-level approval gate, but GitHub branch protection can still require approvals. Settings are read only here.</p>
          </CardContent></Card>
          <Card><CardHeader><CardTitle className="text-base">Protected paths</CardTitle></CardHeader><CardContent>
            {protectedPaths.length
              ? <div className="flex flex-wrap gap-2">{protectedPaths.map((path) => <Badge key={path} variant="secondary" className="font-mono">{path}</Badge>)}</div>
              : <p className="text-sm text-muted-foreground">No protected paths were returned.</p>}
          </CardContent></Card>
        </div>
      </div>
    </>}
  </div>
}

function RescoreProgressPanel({ progress, now }: { progress: RescoreProgress; now: number }) {
  const complete = progress.phase === "complete"
  const elapsedSeconds = Math.max(0, Math.floor((now - progress.startedAt) / 1_000))
  const elapsed = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, "0")}:${String(elapsedSeconds % 60).padStart(2, "0")}`
  return (
    <div role="status" aria-live="polite" className="rounded-lg border border-primary/30 bg-primary/5 p-4">
      <div className="flex items-start gap-3">
        <Activity className={`mt-0.5 size-5 shrink-0 ${complete ? "text-primary" : "text-primary animate-pulse"}`} />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{complete ? "Queue rescored" : "Rescoring queue"}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {complete
              ? "The updated plan is ready and the queue order has refreshed."
              : "Request accepted. Waiting for the worker to prepare a fresh plan."}
          </p>
          <div
            role="progressbar"
            aria-label="Queue rescore progress"
            aria-valuetext={complete ? "Complete" : "Waiting for an updated plan"}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={complete ? 100 : undefined}
            className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
          >
            <div className={`h-full rounded-full bg-primary ${complete ? "w-full" : "queue-progress-indicator"}`} />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Elapsed {elapsed} · The worker queue and model response time vary; no reliable ETA is available.
          </p>
        </div>
      </div>
    </div>
  )
}

function InlineProgress({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite" className="basis-full text-sm text-muted-foreground">
      <p>{label}</p>
      <div role="progressbar" aria-label={label} aria-valuetext="In progress" className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="queue-progress-indicator h-full rounded-full bg-primary" />
      </div>
    </div>
  )
}

function CurrentAnalysisList({ detail }: { detail: PullRequestDetailResponse }) {
  const analyses = detail.analyses.filter((analysis) => analysis.head_sha === detail.pr.headSha)
  if (!analyses.length) return <p className="mt-4 text-sm text-muted-foreground">No current-head analysis results are available.</p>
  return <div className="mt-4 grid gap-3 sm:grid-cols-2">{analyses.map((analysis) => <div key={analysis.id} className="rounded-md border p-3">
    <div className="flex items-center justify-between gap-2"><strong className="text-sm">{analysis.kind}</strong><span className="text-xs text-muted-foreground">Current head</span></div>
    <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">{JSON.stringify(analysis.result, null, 2)}</pre>
  </div>)}</div>
}

function ActivityCard({ events, loading, error, onRetry }: { events: ActivityEvent[]; loading: boolean; error: unknown; onRetry: () => void }) {
  return <Card><CardHeader className="pb-3"><div className="flex items-start justify-between"><CardTitle className="text-base">Recent activity</CardTitle><History className="size-4 text-muted-foreground" /></div></CardHeader><CardContent className="pt-0">
    {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={onRetry} /> : !events.length ? <p className="text-sm text-muted-foreground">No recent activity returned.</p> :
      <div className="flex flex-col">{events.map((event) => <div key={event.id} className="border-t py-3 first:border-t-0">
        <p className="text-sm font-medium">{event.action}</p><p className="mt-1 text-xs text-muted-foreground">{event.actor} · {event.entity} {event.entityId} · {formatTime(event.createdAt)}</p>
      </div>)}</div>}
    {loading === false && !events.length && <Button className="mt-3" variant="outline" size="sm" onClick={onRetry}>Retry</Button>}
  </CardContent></Card>
}

function ActivityRow({ event, last }: { event: ActivityEvent; last: boolean }) {
  return <div className={`flex gap-4 py-4 ${last ? "" : "border-b"}`}>
    <div className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><Activity className="size-4" /></div>
    <div className="min-w-0 flex-1">
      <div className="flex flex-col justify-between gap-1 sm:flex-row sm:items-center"><p className="text-sm"><span className="font-medium">{event.actor}</span> · {event.action}</p><span className="text-xs text-muted-foreground">{formatTime(event.createdAt)}</span></div>
      <p className="mt-1 text-sm text-muted-foreground">{event.entity} {event.entityId}</p>
      {event.after !== null && event.after !== undefined && <details className="mt-2"><summary className="cursor-pointer text-xs text-muted-foreground">Audit details</summary><pre className="mt-2 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-xs">{JSON.stringify(event.after, null, 2)}</pre></details>}
    </div>
  </div>
}

function SortablePrRow({ pr, editable, onSelect }: { pr: QueuePullRequest; editable: boolean; onSelect: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: String(pr.number), disabled: !editable })
  return <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`rounded-lg border bg-card ${isDragging ? "z-10 shadow-lg" : ""}`}>
    <div className="flex items-start gap-3 p-4">
      {editable && <button {...attributes} {...listeners} aria-label={`Reorder pull request ${pr.number}`} className="mt-1 cursor-grab touch-none text-muted-foreground"><GripVertical className="size-4" /></button>}
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold">{pr.position ?? "–"}</span>
      <button onClick={onSelect} className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">#{pr.number}</span><span className="text-sm font-semibold">{pr.title}</span><CategoryBadge category={pr.category} /></div>
        <p className="mt-1 text-xs text-muted-foreground">by <strong className="font-medium text-foreground">{pr.author}</strong>{pr.baseBranch ? ` · base ${pr.baseBranch}` : ""}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Badge variant="outline">{pr.status}</Badge><span>{pr.filesChanged} files · {pr.linesChanged} lines changed</span><span>CI {pr.ciStatus}</span></div>
        {pr.positionReason && <p className="mt-3 text-sm text-muted-foreground">{pr.positionReason}</p>}
      </button>
      <div className="flex shrink-0 flex-col items-end gap-2"><StatusBadge status={pr.status} /><Button variant="ghost" size="icon" aria-label={`Open details for pull request ${pr.number}`} onClick={onSelect}><ArrowUpRight /></Button></div>
    </div>
  </div>
}

function ConfirmAction({ action, busy, onCancel, onConfirm }: {
  action: PendingAction | null
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const info = confirmationCopy(action)
  return <AlertDialog open={!!action} onOpenChange={(open) => !open && onCancel()}>
    {action && <AlertDialogContent><AlertDialogHeader>
      <AlertDialogTitle>{info.title}</AlertDialogTitle>
      <AlertDialogDescription>{info.description}</AlertDialogDescription>
    </AlertDialogHeader><AlertDialogFooter>
      <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
      <AlertDialogAction disabled={busy} onClick={(event) => { event.preventDefault(); onConfirm() }} className={info.danger ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : undefined}>
        {busy && <Loader2 className="mr-2 size-4 animate-spin" />}{info.confirm}
      </AlertDialogAction>
    </AlertDialogFooter></AlertDialogContent>}
  </AlertDialog>
}

function confirmationCopy(action: PendingAction | null) {
  if (!action) return { title: "", description: "", confirm: "Confirm", danger: false }
  if (action.kind === "approve-plan") return { title: "Approve this plan?", description: `Plan ${action.item.planId ?? ""} will be approved by the backend.`, confirm: "Approve plan", danger: false }
  if (action.kind === "merge" || action.kind === "merge-pr") {
    const subject = action.kind === "merge" ? `#${action.item.pr?.pr.number ?? ""} ${action.item.pr?.pr.title ?? "this pull request"}` : `#${action.number} ${action.title}`
    return { title: "Confirm real merge attempt", description: `${subject}. This asks the backend to attempt a real merge; dry-run does not make this manual action harmless.`, confirm: "Confirm merge", danger: true }
  }
  if (action.kind === "reject") return { title: "Reject this review item?", description: action.item.pr?.pr.title ?? `Plan ${action.item.planId ?? ""}`, confirm: "Reject", danger: true }
  if (action.kind === "pause") return { title: "Pause this repository queue?", description: "New PRs will not be processed while the repository is paused.", confirm: "Pause queue", danger: false }
  if (action.kind === "resume") return { title: "Resume this repository queue?", description: "Queue processing will resume for this repository.", confirm: "Resume queue", danger: false }
  return { title: "Rescore the queue?", description: "The backend will retry safety reviews for open non-functional PRs awaiting review, then queue a new merge plan.", confirm: "Rescore queue", danger: false }
}

function MetricCard({ label, value, detail, icon }: { label: string; value: ReactNode; detail: string; icon: ReactNode }) {
  return <Card><CardContent className="flex min-h-28 items-start justify-between p-4"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p><p className="mt-2 text-3xl font-semibold tracking-tight">{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></div><span className="grid size-8 place-items-center rounded-md bg-muted text-muted-foreground">{icon}</span></CardContent></Card>
}

function PageHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <div><p className="mb-2 text-sm font-medium text-primary">{eyebrow}</p><h2 className="text-3xl font-semibold tracking-tight">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{description}</p></div>
}

function LoadingState() {
  return <div className="flex min-h-40 items-center justify-center gap-3 text-sm text-muted-foreground"><Loader2 className="size-5 animate-spin" />Loading…</div>
}

function ErrorState({ message, onRetry }: { message: unknown; onRetry: () => void }) {
  const text = errorText(message)
  return <Card><CardContent className="flex flex-col items-center gap-3 py-12 text-center"><AlertCircle className="size-8 text-destructive" /><p className="font-medium">{text}</p>{message instanceof ApiError && message.correlationId && <p className="text-xs text-muted-foreground">Correlation ID: {message.correlationId}</p>}<Button variant="outline" onClick={onRetry}>Retry</Button></CardContent></Card>
}

function AccessState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (error instanceof ApiError && error.status === 401) {
    return <Card><CardContent className="flex flex-col items-center gap-3 py-12 text-center"><ShieldCheck className="size-8 text-primary" /><h2 className="text-lg font-semibold">Sign in required</h2><p className="max-w-md text-sm text-muted-foreground">{error.message}</p><Button asChild><a href="/auth/login">Sign in with GitHub</a></Button></CardContent></Card>
  }
  if (error instanceof ApiError && error.status === 403) {
    return <Card><CardContent className="flex flex-col items-center gap-3 py-12 text-center"><ShieldCheck className="size-8 text-destructive" /><h2 className="text-lg font-semibold">Maintainer access required</h2><p className="max-w-md text-sm text-muted-foreground">The backend did not authorize this GitHub account.</p></CardContent></Card>
  }
  return <ErrorState message={error} onRetry={onRetry} />
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <Card><CardContent className="flex flex-col items-center gap-2 py-12 text-center"><GitPullRequest className="size-8 text-muted-foreground" /><p className="font-medium">{title}</p><p className="max-w-md text-sm text-muted-foreground">{detail}</p></CardContent></Card>
}

function CategoryBadge({ category }: { category: "FUNCTIONAL" | "NON_FUNCTIONAL" }) {
  return <Badge variant={category === "FUNCTIONAL" ? "default" : "secondary"}>{category === "FUNCTIONAL" ? "Functional" : "Non-functional"}</Badge>
}

function StatusBadge({ status }: { status: string }) {
  const destructive = status === "BLOCKED" || status === "CLOSED"
  return <Badge variant={destructive ? "destructive" : status === "AWAITING_REVIEW" ? "outline" : "secondary"}>{status.replaceAll("_", " ")}</Badge>
}

function matchesFilter(pr: QueuePullRequest, filter: "all" | "ready" | "review", reviews: ReviewItem[]) {
  if (filter === "ready") return READY_STATUSES.has(pr.status)
  if (filter === "review") {
    return REVIEW_STATUSES.has(pr.status) || reviews.some((item) => item.status === "open" && item.prId === pr.id && item.queue !== "PLAN")
  }
  return true
}

function filterLabel(filter: "all" | "ready" | "review") {
  return filter === "all" ? "All" : filter === "ready" ? "Auto-merge approved" : "Needs review"
}

function errorText(error: unknown) {
  if (error instanceof ApiError) {
    const hint = error.status === 503 ? "The backend could not verify maintainer access or is unavailable." : ""
    return `${error.message}${hint ? ` ${hint}` : ""}`
  }
  return error instanceof Error ? error.message : "The request failed."
}

function formatTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date)
}

function formatDuration(minutes: number) {
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

function displayBoolean(value: boolean | undefined) {
  return value === undefined ? "Unavailable" : value ? "Yes" : "No"
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
