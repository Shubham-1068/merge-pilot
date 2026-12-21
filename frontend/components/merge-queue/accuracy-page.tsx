"use client"

import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Activity, CheckCircle2, Clock3, Gauge, GitMerge, RefreshCw, ShieldCheck, Target, UserCog, XCircle } from "lucide-react"
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { queueApi } from "@/lib/merge-queue/api"
import type { ActivityEvent, QueuePullRequest, Repository } from "@/lib/merge-queue/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

function useRepo() {
  const repos = useQuery({ queryKey: ["repos"], queryFn: queueApi.getRepos })
  const [repoId, setRepoId] = useState("")
  useEffect(() => { if (!repoId && repos.data?.length) setRepoId(repos.data[0].id) }, [repoId, repos.data])
  const repo = repos.data?.find((r) => r.id === repoId)
  return { repos, repoId, setRepoId, repo }
}
function RepoPicker({ repos, repoId, setRepoId }: { repos: Repository[]; repoId: string; setRepoId: (id: string) => void }) {
  return <Select value={repoId} onValueChange={setRepoId}><SelectTrigger className="w-full sm:w-72"><SelectValue placeholder="Select a repository" /></SelectTrigger><SelectContent>{repos.map((r) => <SelectItem key={r.id} value={r.id}>{r.fullName}</SelectItem>)}</SelectContent></Select>
}

const OUTCOME_COLORS: Record<string, string> = {
  Merged: "#10b981",
  "Auto-approved": "#3b82f6",
  "Awaiting review": "#f59e0b",
  Blocked: "#ef4444",
  Stale: "#71717a",
  "In progress": "#06b6d4",
  Closed: "#6b7280",
  Other: "#94a3b8",
}

function isMaintainerAction(event: ActivityEvent) {
  if (event.actor === "system") return false
  const a = event.action.toUpperCase()
  return a.startsWith("REVIEW_") || a.startsWith("PR_") || a.includes("REPLAN") || a.includes("PAUSE") || a.includes("RESUME") || a.includes("CONFIG") || a.includes("MERGE") && !a.includes("COMPLETED") && !a.includes("FAILED")
}
function isSystemMergeAction(event: ActivityEvent) {
  const a = event.action.toUpperCase()
  return a.includes("MERGE_COMPLETED") || a.includes("AUTO_MERGE") || a === "PR_DECIDED"
}

export function AccuracyPage() {
  const { repos, repoId, setRepoId, repo } = useRepo()
  const queue = useQuery({ queryKey: ["queue", repoId], queryFn: () => queueApi.getQueue(repoId), enabled: !!repoId })
  const autoMerges = useQuery({ queryKey: ["auto-merges", repoId], queryFn: () => queueApi.getAutoMerges(repoId), enabled: !!repoId })
  const reviews = useQuery({ queryKey: ["reviews", repoId], queryFn: () => queueApi.getReviews(repoId), enabled: !!repoId })
  const activity = useQuery({ queryKey: ["activity", repoId], queryFn: () => queueApi.getActivity(repoId), enabled: !!repoId })

  const refetchAll = () => { queue.refetch(); autoMerges.refetch(); reviews.refetch(); activity.refetch() }

  const allPrs = useMemo(() => {
    const map = new Map<string, QueuePullRequest>()
    ;[...(queue.data?.pullRequests ?? []), ...(autoMerges.data ?? [])].forEach((pr) => map.set(pr.id, pr))
    return [...map.values()]
  }, [queue.data, autoMerges.data])

  const events = activity.data ?? []
  const mergedPrs = allPrs.filter((p) => p.status === "MERGED")
  const autoApprovedPrs = allPrs.filter((p) => p.status === "AUTO_MERGE_APPROVED" || p.status === "MERGING")
  const blockedPrs = allPrs.filter((p) => p.status === "BLOCKED")
  const awaitingPrs = allPrs.filter((p) => p.status === "AWAITING_REVIEW")
  const stalePrs = allPrs.filter((p) => p.status === "STALE")
  const inProgressPrs = allPrs.filter((p) => ["RECEIVED", "CLASSIFIED", "ANALYZING"].includes(p.status))

  const mergeCompleted = events.filter((e) => e.action.toUpperCase().includes("MERGE_COMPLETED")).length
  const mergeFailed = events.filter((e) => /MERGE_FAILED|MERGE_PRECONDITION_FAILED/.test(e.action.toUpperCase())).length
  const decided = events.filter((e) => e.action.toUpperCase() === "PR_DECIDED").length
  const totalHandled = mergedPrs.length + blockedPrs.length + awaitingPrs.length + stalePrs.length + autoApprovedPrs.length + inProgressPrs.length
  const successRate = totalHandled > 0 ? (mergedPrs.length / totalHandled) * 100 : 0
  const autoSuccessRate = (mergedPrs.length + autoApprovedPrs.length) > 0 ? (mergedPrs.length / (mergedPrs.length + autoApprovedPrs.length)) * 100 : 0
  const blockRate = totalHandled > 0 ? ((blockedPrs.length + mergeFailed) / Math.max(totalHandled, 1)) * 100 : 0

  const maintainerActions = events.filter(isMaintainerAction).length
  const systemActions = events.filter((e) => e.actor === "system").length
  const automatedMerges = mergeCompleted
  const manualWorkSavedPct = (maintainerActions + automatedMerges) > 0 ? (automatedMerges / (maintainerActions + automatedMerges)) * 100 : 0

  const outcomeData = useMemo(() => {
    const rows = [
      { name: "Merged", value: mergedPrs.length },
      { name: "Auto-approved", value: autoApprovedPrs.length },
      { name: "Awaiting review", value: awaitingPrs.length },
      { name: "Blocked", value: blockedPrs.length },
      { name: "Stale", value: stalePrs.length },
      { name: "In progress", value: inProgressPrs.length },
    ].filter((r) => r.value > 0)
    return rows
  }, [mergedPrs.length, autoApprovedPrs.length, awaitingPrs.length, blockedPrs.length, stalePrs.length, inProgressPrs.length])

  const activityByDay = useMemo(() => {
    const byDay: Record<string, { day: string; merged: number; failed: number; reviews: number }> = {}
    for (const event of events) {
      const d = new Date(event.createdAt)
      if (Number.isNaN(d.getTime())) continue
      const key = d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
      byDay[key] ??= { day: key, merged: 0, failed: 0, reviews: 0 }
      const a = event.action.toUpperCase()
      if (a.includes("MERGE_COMPLETED") || a === "PR_MERGED") byDay[key].merged += 1
      else if (a.includes("MERGE_FAILED") || a.includes("PRECONDITION_FAILED") || a.includes("BLOCKED")) byDay[key].failed += 1
      else if (a.startsWith("REVIEW_") || a.includes("AWAITING_REVIEW")) byDay[key].reviews += 1
    }
    return Object.values(byDay).slice(0, 10).reverse()
  }, [events])

  const workloadData = useMemo(() => [
    { name: "Maintainer actions", value: maintainerActions, fill: "#f59e0b" },
    { name: "System actions", value: systemActions, fill: "#3b82f6" },
    { name: "Automated merges", value: automatedMerges, fill: "#10b981" },
    { name: "Merge failures", value: mergeFailed, fill: "#ef4444" },
  ], [maintainerActions, systemActions, automatedMerges, mergeFailed])

  const sequencingData = useMemo(() => {
    const plan = queue.data?.plan
    const ordered = plan?.orderedPrNumbers?.length ?? 0
    const inQueue = (queue.data?.pullRequests ?? []).length
    const positioned = (queue.data?.pullRequests ?? []).filter((p) => p.position != null).length
    const unpositioned = Math.max(inQueue - positioned, 0)
    return [
      { name: "In plan order", value: positioned, fill: "#10b981" },
      { name: "Unpositioned", value: unpositioned, fill: "#f59e0b" },
      { name: "Planned slots", value: Math.max(ordered - positioned, 0), fill: "#94a3b8" },
    ].filter((r) => r.value > 0)
  }, [queue.data])

  const accuracyCards = [
    { label: "Sequencing success rate", value: `${successRate.toFixed(0)}%`, note: `${mergedPrs.length} merged out of ${totalHandled} tracked PRs`, icon: Target, color: "text-emerald-600" },
    { label: "Auto-merge accuracy", value: `${autoSuccessRate.toFixed(0)}%`, note: `${mergedPrs.length} merged / ${mergedPrs.length + autoApprovedPrs.length} auto-approved`, icon: ShieldCheck, color: "text-blue-600" },
    { label: "Maintainer workload saved", value: `${manualWorkSavedPct.toFixed(0)}%`, note: `${automatedMerges} automated merges vs ${maintainerActions} maintainer actions`, icon: UserCog, color: "text-violet-600" },
    { label: "Block / failure rate", value: `${blockRate.toFixed(0)}%`, note: `${blockedPrs.length} blocked PRs, ${mergeFailed} merge failures logged`, icon: XCircle, color: "text-amber-600" },
  ]

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Accuracy & efficiency</h1>
          <p className="mt-1 text-sm text-muted-foreground">How accurately MergePilot sequences PRs and how much maintainer work it removes{repo ? ` for ${repo.fullName}` : ""}.</p>
        </div>
        <div className="flex gap-2"><RepoPicker repos={repos.data ?? []} repoId={repoId} setRepoId={setRepoId} /><Button variant="outline" size="icon" onClick={refetchAll} aria-label="Refresh"><RefreshCw className="size-4" /></Button></div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {accuracyCards.map((card) => (
          <Card key={card.label}>
            <CardContent className="p-4">
              <div className="flex items-center justify-between gap-3"><p className="text-xs text-muted-foreground">{card.label}</p><card.icon className={`size-4 ${card.color}`} /></div>
              <p className="mt-2 text-2xl font-semibold">{card.value}</p>
              <p className="mt-1 text-xs text-muted-foreground">{card.note}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader className="border-b"><CardTitle className="text-base flex items-center gap-2"><Gauge className="size-4" />Queue sequencing outcome</CardTitle></CardHeader>
          <CardContent className="p-6">
            {outcomeData.length === 0 ? <p className="text-sm text-muted-foreground">No PR outcome data yet.</p> :
            <div className="flex flex-col items-center gap-6 md:flex-row">
              <div className="h-56 w-56 shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={outcomeData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={3}>
                      {outcomeData.map((entry) => <Cell key={entry.name} fill={OUTCOME_COLORS[entry.name] ?? "#64748b"} />)}
                    </Pie>
                    <Tooltip formatter={(value: number, name: string) => [value, name]} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-full space-y-2">
                {outcomeData.map((item) => {
                  const total = outcomeData.reduce((a,b)=>a+b.value,0) || 1
                  return (
                    <div key={item.name} className="flex items-center justify-between gap-3 text-sm">
                      <div className="flex items-center gap-2 min-w-0"><span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: OUTCOME_COLORS[item.name] ?? "#64748b" }} /><span className="truncate">{item.name}</span></div>
                      <div className="flex items-center gap-2 text-muted-foreground"><span>{item.value}</span><span className="w-10 text-right text-xs">{Math.round((item.value/total)*100)}%</span></div>
                    </div>
                  )
                })}
              </div>
            </div>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b"><CardTitle className="text-base flex items-center gap-2"><Activity className="size-4" />Merge outcomes over time</CardTitle></CardHeader>
          <CardContent className="p-6">
            {activityByDay.length === 0 ? <p className="text-sm text-muted-foreground">No activity data yet.</p> :
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={activityByDay} margin={{ left: -10, right: 8, top: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                  <XAxis dataKey="day" tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={12} />
                  <Tooltip cursor={{ fill: "hsl(var(--muted))" }} />
                  <Legend />
                  <Bar dataKey="merged" name="Merged" fill="#10b981" radius={[4,4,0,0]} />
                  <Bar dataKey="failed" name="Failed/blocked" fill="#ef4444" radius={[4,4,0,0]} />
                  <Bar dataKey="reviews" name="Review activity" fill="#f59e0b" radius={[4,4,0,0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b"><CardTitle className="text-base flex items-center gap-2"><UserCog className="size-4" />Maintainer workload impact</CardTitle></CardHeader>
          <CardContent className="p-6 space-y-5">
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={workloadData} layout="vertical" margin={{ left: 10, right: 16, top: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="hsl(var(--border))" />
                  <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis type="category" dataKey="name" tickLine={false} axisLine={false} fontSize={12} width={120} />
                  <Tooltip cursor={{ fill: "hsl(var(--muted))" }} />
                  <Bar dataKey="value" name="Count" radius={[0,6,6,0]}>{workloadData.map((e) => <Cell key={e.name} fill={e.fill} />)}</Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm"><span className="text-muted-foreground">Automation share</span><span className="font-medium">{manualWorkSavedPct.toFixed(0)}%</span></div>
              <Progress value={manualWorkSavedPct} />
              <p className="text-xs text-muted-foreground">Higher means more merges completed by the system relative to maintainer actions recorded in the audit log.</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b"><CardTitle className="text-base flex items-center gap-2"><GitMerge className="size-4" />Sequencing coverage</CardTitle></CardHeader>
          <CardContent className="p-6 space-y-5">
            {sequencingData.length === 0 ? <p className="text-sm text-muted-foreground">No queue plan data yet.</p> :
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={sequencingData} dataKey="value" nameKey="name" outerRadius={90} paddingAngle={3} label>
                    {sequencingData.map((entry) => <Cell key={entry.name} fill={entry.fill} />)}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>}
            <div className="grid gap-3 sm:grid-cols-3 text-sm">
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Plan status</p><p className="mt-1 font-medium">{queue.data?.plan?.status ?? "No plan"}</p></div>
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Planned PRs</p><p className="mt-1 font-medium">{queue.data?.plan?.orderedPrNumbers.length ?? 0}</p></div>
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Open in queue</p><p className="mt-1 font-medium">{queue.data?.pullRequests.length ?? 0}</p></div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="border-b"><CardTitle className="text-base">What these numbers mean</CardTitle></CardHeader>
        <CardContent className="p-6 grid gap-4 md:grid-cols-3 text-sm">
          <div className="space-y-1"><div className="flex items-center gap-2 font-medium"><CheckCircle2 className="size-4 text-emerald-600" />Sequencing success</div><p className="text-muted-foreground">Share of tracked PRs that reached merged state. This reflects how often the queue produced a successful merge outcome.</p></div>
          <div className="space-y-1"><div className="flex items-center gap-2 font-medium"><Target className="size-4 text-blue-600" />Auto-merge accuracy</div><p className="text-muted-foreground">How many PRs approved for auto-merge ended up merged. A gap indicates approvals that still need review or got blocked.</p></div>
          <div className="space-y-1"><div className="flex items-center gap-2 font-medium"><Clock3 className="size-4 text-violet-600" />Maintainer effort</div><p className="text-muted-foreground">Compares automated merge completions with maintainer actions from the audit log to show workload reduction.</p></div>
        </CardContent>
      </Card>
    </div>
  )
}
