"use client"

import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Activity, BarChart3, Clock3, Folder, GitPullRequest, History, RefreshCw, Search } from "lucide-react"
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { queueApi } from "@/lib/merge-queue/api"
import type { Repository } from "@/lib/merge-queue/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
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
function formatDate(value?: string | null) { if (!value) return "Unavailable"; const d = new Date(value); return Number.isNaN(d.getTime()) ? "Unavailable" : d.toLocaleString() }
function statusTone(status: string) {
  if (status === "MERGED" || status === "AUTO_MERGE_APPROVED") return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20"
  if (status === "BLOCKED" || status === "STALE") return "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/20"
  if (status === "AWAITING_REVIEW" || status === "CLASSIFIED" || status === "ANALYZING" || status === "RECEIVED") return "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20"
  return "bg-secondary text-secondary-foreground"
}

export function QueuePage() {
  const { repos, repoId, setRepoId, repo } = useRepo()
  const queue = useQuery({ queryKey: ["queue", repoId], queryFn: () => queueApi.getQueue(repoId), enabled: !!repoId, refetchInterval: 15000 })
  const pullRequests = queue.data?.pullRequests ?? []
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div><h1 className="text-2xl font-semibold tracking-tight">Merge queue</h1><p className="mt-1 text-sm text-muted-foreground">Current backend plan order and open pull requests.</p></div>
        <div className="flex gap-2"><RepoPicker repos={repos.data ?? []} repoId={repoId} setRepoId={setRepoId} /><Button variant="outline" size="icon" onClick={() => queue.refetch()} aria-label="Refresh"><RefreshCw className="size-4" /></Button></div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Plan</p><p className="mt-2 text-sm font-semibold">{queue.data?.plan?.status ?? "No plan"}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Open PRs</p><p className="mt-2 text-2xl font-semibold">{pullRequests.length}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Batches</p><p className="mt-2 text-2xl font-semibold">{queue.data?.plan?.batches.length ?? 0}</p></CardContent></Card>
      </div>
      <Card>
        <CardHeader className="border-b"><CardTitle className="text-base">Queue order</CardTitle></CardHeader>
        <CardContent className="p-0">
          {queue.isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading queue...</p> :
           pullRequests.length === 0 ? <div className="p-10 text-center text-sm text-muted-foreground">No open pull requests in this queue.</div> :
           <div className="divide-y">{pullRequests.map((pr, i) => (
             <div key={pr.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
               <div className="flex min-w-0 items-start gap-3">
                 <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium">{pr.position ?? i + 1}</span>
                 <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">#{pr.number}</span><span className="truncate text-sm">{pr.title}</span><Badge variant="outline" className={statusTone(pr.status)}>{pr.status.replaceAll("_"," ")}</Badge></div>
                 <p className="mt-1 text-xs text-muted-foreground">{repo?.fullName ?? "Repository"} · {pr.author} · batch {pr.batch ?? "-"}</p></div>
               </div>
               <div className="text-xs text-muted-foreground">{pr.filesChanged} files · +{pr.linesChanged}</div>
             </div>
           ))}</div>}
        </CardContent>
      </Card>
    </div>
  )
}

export function ActivityPage() {
  const { repos, repoId, setRepoId } = useRepo()
  const activity = useQuery({ queryKey: ["activity", repoId], queryFn: () => queueApi.getActivity(repoId), enabled: !!repoId, refetchInterval: 15000 })
  const [filter, setFilter] = useState("all")
  const [search, setSearch] = useState("")
  const events = activity.data ?? []
  const filtered = useMemo(() => events.filter((event) => {
    const haystack = `${event.action} ${event.entity} ${event.actor} ${event.entityId} ${JSON.stringify(event.after ?? "")} ${JSON.stringify(event.before ?? "")}`.toLowerCase()
    const matchesFilter = filter === "all" ? true : haystack.includes(filter)
    const term = search.trim().toLowerCase()
    const matchesSearch = !term || haystack.includes(term)
    return matchesFilter && matchesSearch
  }), [events, filter, search])

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div><h1 className="text-2xl font-semibold tracking-tight">Activity log</h1><p className="mt-1 text-sm text-muted-foreground">Audit feed for the selected repository.</p></div>
        <div className="flex gap-2"><RepoPicker repos={repos.data ?? []} repoId={repoId} setRepoId={setRepoId} /><Button variant="outline" size="icon" onClick={() => activity.refetch()} aria-label="Refresh"><RefreshCw className="size-4" /></Button></div>
      </div>
      <Card>
        <CardHeader className="gap-4 border-b">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <CardTitle className="text-base flex items-center gap-2"><History className="size-4" />Recent activity</CardTitle>
            <div className="relative w-full lg:w-72"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search activity..." aria-label="Search activity" className="pl-9" /></div>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter activity">
            {[["all","All"],["merge","Merge"],["review","Review"],["blocked","Blocked"],["plan","Plan"],["config","Config"]].map(([value,label]) => (
              <Button key={value} size="sm" variant={filter === value ? "default" : "outline"} onClick={() => setFilter(value)}>{label}</Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{filtered.length} of {events.length} events shown</p>
        </CardHeader>
        <CardContent className="p-0">
          {activity.isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading activity...</p> :
           filtered.length === 0 ? <div className="p-10 text-center"><History className="mx-auto mb-3 size-5 text-muted-foreground" /><p className="font-medium">No matching activity.</p><p className="mt-1 text-sm text-muted-foreground">Try a different filter or search term.</p></div> :
           <div className="divide-y">{filtered.map((event) => (
             <div key={event.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
               <div className="min-w-0">
                 <div className="flex flex-wrap items-center gap-2">
                   <span className="font-medium text-sm">{event.action.replaceAll("_"," ")}</span>
                   <Badge variant="secondary" className="font-normal">{event.entity}</Badge>
                   <span className="text-xs text-muted-foreground">#{event.entityId}</span>
                 </div>
                 <p className="mt-1 text-xs text-muted-foreground">by {event.actor}</p>
               </div>
               <p className="shrink-0 text-xs text-muted-foreground">{formatDate(event.createdAt)}</p>
             </div>
           ))}</div>}
        </CardContent>
      </Card>
    </div>
  )
}

const STATUS_COLORS: Record<string, string> = {
  AUTO_MERGE_APPROVED: "#10b981",
  MERGED: "#3b82f6",
  MERGING: "#06b6d4",
  AWAITING_REVIEW: "#f59e0b",
  BLOCKED: "#ef4444",
  STALE: "#71717a",
  CLASSIFIED: "#8b5cf6",
  ANALYZING: "#a855f7",
  RECEIVED: "#94a3b8",
  CLOSED: "#6b7280",
}

export function AnalyticsPage() {
  const { repos, repoId, setRepoId, repo } = useRepo()
  const queue = useQuery({ queryKey: ["queue", repoId], queryFn: () => queueApi.getQueue(repoId), enabled: !!repoId })
  const autoMerges = useQuery({ queryKey: ["auto-merges", repoId], queryFn: () => queueApi.getAutoMerges(repoId), enabled: !!repoId })
  const reviews = useQuery({ queryKey: ["reviews", repoId], queryFn: () => queueApi.getReviews(repoId), enabled: !!repoId })
  const activity = useQuery({ queryKey: ["activity", repoId], queryFn: () => queueApi.getActivity(repoId), enabled: !!repoId })
  const open = queue.data?.pullRequests ?? []
  const merged = autoMerges.data ?? []
  const allPrs = useMemo(() => {
    const map = new Map<string, typeof open[number]>()
    ;[...open, ...merged].forEach((pr) => map.set(pr.id, pr))
    return [...map.values()]
  }, [open, merged])

  const statusData = useMemo(() => {
    const counts = allPrs.reduce<Record<string, number>>((acc, pr) => { acc[pr.status] = (acc[pr.status] ?? 0) + 1; return acc }, {})
    return Object.entries(counts).map(([name, value]) => ({ name: name.replaceAll("_", " "), raw: name, value })).sort((a,b)=>b.value-a.value)
  }, [allPrs])

  const categoryData = useMemo(() => {
    const counts = allPrs.reduce<Record<string, number>>((acc, pr) => { const k = pr.category || "UNKNOWN"; acc[k] = (acc[k] ?? 0) + 1; return acc }, {})
    return Object.entries(counts).map(([name, value]) => ({ name: name.replaceAll("_", " "), value }))
  }, [allPrs])

  const activityByDay = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const event of (activity.data ?? [])) {
      const d = new Date(event.createdAt)
      if (Number.isNaN(d.getTime())) continue
      const key = d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
      counts[key] = (counts[key] ?? 0) + 1
    }
    return Object.entries(counts).slice(0, 10).reverse().map(([day, count]) => ({ day, count }))
  }, [activity.data])

  const actionData = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const event of (activity.data ?? [])) {
      const key = event.action.replaceAll("_", " ").toLowerCase()
      counts[key] = (counts[key] ?? 0) + 1
    }
    return Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0, 6).map(([name, value]) => ({ name, value }))
  }, [activity.data])

  const total = statusData.reduce((a,b)=>a+b.value,0) || 1

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div><h1 className="text-2xl font-semibold tracking-tight">Analytics</h1><p className="mt-1 text-sm text-muted-foreground">Repository queue metrics from live backend data{repo ? ` for ${repo.fullName}` : ""}.</p></div>
        <RepoPicker repos={repos.data ?? []} repoId={repoId} setRepoId={setRepoId} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Open PRs</p><p className="mt-2 text-2xl font-semibold">{open.length}</p><p className="mt-1 text-xs text-muted-foreground">currently in queue</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Auto-approved / merged</p><p className="mt-2 text-2xl font-semibold">{merged.length}</p><p className="mt-1 text-xs text-muted-foreground">from backend history</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Open reviews</p><p className="mt-2 text-2xl font-semibold">{(reviews.data ?? []).filter(r=>r.status==="open").length}</p><p className="mt-1 text-xs text-muted-foreground">need attention</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Activity events</p><p className="mt-2 text-2xl font-semibold">{(activity.data ?? []).length}</p><p className="mt-1 text-xs text-muted-foreground">in audit feed</p></CardContent></Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader className="border-b"><CardTitle className="text-base">PR status distribution</CardTitle></CardHeader>
          <CardContent className="p-6">
            {statusData.length === 0 ? <p className="text-sm text-muted-foreground">No PR data yet.</p> :
            <div className="flex flex-col items-center gap-6 md:flex-row">
              <div className="h-56 w-56 shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={statusData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={3}>
                      {statusData.map((entry) => <Cell key={entry.raw} fill={STATUS_COLORS[entry.raw] ?? "#64748b"} />)}
                    </Pie>
                    <Tooltip formatter={(value: number, name: string) => [value, name]} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-full space-y-2">
                {statusData.map((item) => (
                  <div key={item.raw} className="flex items-center justify-between gap-3 text-sm">
                    <div className="flex items-center gap-2 min-w-0"><span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: STATUS_COLORS[item.raw] ?? "#64748b" }} /><span className="truncate">{item.name}</span></div>
                    <div className="flex items-center gap-2 text-muted-foreground"><span>{item.value}</span><span className="w-10 text-right text-xs">{Math.round((item.value/total)*100)}%</span></div>
                  </div>
                ))}
              </div>
            </div>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b"><CardTitle className="text-base">Activity over time</CardTitle></CardHeader>
          <CardContent className="p-6">
            {activityByDay.length === 0 ? <p className="text-sm text-muted-foreground">No activity data yet.</p> :
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={activityByDay} margin={{ left: -10, right: 8, top: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                  <XAxis dataKey="day" tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={12} />
                  <Tooltip cursor={{ fill: "hsl(var(--muted))" }} />
                  <Bar dataKey="count" name="Events" fill="hsl(var(--primary))" radius={[6,6,0,0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b"><CardTitle className="text-base">PR categories</CardTitle></CardHeader>
          <CardContent className="p-6">
            {categoryData.length === 0 ? <p className="text-sm text-muted-foreground">No PR data yet.</p> :
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categoryData} layout="vertical" margin={{ left: 10, right: 16, top: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="hsl(var(--border))" />
                  <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis type="category" dataKey="name" tickLine={false} axisLine={false} fontSize={12} width={110} />
                  <Tooltip cursor={{ fill: "hsl(var(--muted))" }} />
                  <Bar dataKey="value" name="PRs" fill="#3b82f6" radius={[0,6,6,0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b"><CardTitle className="text-base">Top activity actions</CardTitle></CardHeader>
          <CardContent className="p-6">
            {actionData.length === 0 ? <p className="text-sm text-muted-foreground">No activity data yet.</p> :
            <div className="space-y-3">
              {actionData.map((item) => {
                const max = actionData[0]?.value || 1
                return (
                  <div key={item.name} className="space-y-1">
                    <div className="flex items-center justify-between gap-3 text-sm"><span className="truncate capitalize">{item.name}</span><span className="text-muted-foreground">{item.value}</span></div>
                    <div className="h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{ width: `${(item.value / max) * 100}%` }} /></div>
                  </div>
                )
              })}
            </div>}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

export function OrganizationPage() {
  const repos = useQuery({ queryKey: ["repos"], queryFn: queueApi.getRepos })
  const groups = (repos.data ?? []).reduce<Record<string, Repository[]>>((acc, repo) => { (acc[repo.owner] ??= []).push(repo); return acc }, {})
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 md:p-6 lg:p-8">
      <div><h1 className="text-2xl font-semibold tracking-tight">Organization</h1><p className="mt-1 text-sm text-muted-foreground">Repositories grouped by owner.</p></div>
      {repos.isLoading ? <p className="text-sm text-muted-foreground">Loading repositories...</p> :
       Object.keys(groups).length === 0 ? <p className="text-sm text-muted-foreground">No repositories found.</p> :
       Object.entries(groups).map(([owner, items]) => (
        <Card key={owner}>
          <CardHeader className="border-b"><CardTitle className="text-base flex items-center gap-2"><Building2Icon />{owner}</CardTitle></CardHeader>
          <CardContent className="p-0 divide-y">{items.map((repo) => <div key={repo.id} className="flex items-center justify-between px-4 py-3"><div><p className="font-medium">{repo.fullName}</p><p className="text-xs text-muted-foreground">Default branch: {repo.defaultBranch || "Unavailable"} · {repo.paused ? "Paused" : "Active"}</p></div><Badge variant="secondary">{repo.paused ? "Paused" : "Active"}</Badge></div>)}</CardContent>
        </Card>
       ))}
    </div>
  )
}
function Building2Icon(){ return <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/></svg>}

export function ProjectsPage() {
  const repos = useQuery({ queryKey: ["repos"], queryFn: queueApi.getRepos })
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 md:p-6 lg:p-8">
      <div><h1 className="text-2xl font-semibold tracking-tight">Projects</h1><p className="mt-1 text-sm text-muted-foreground">Repositories connected to MergePilot.</p></div>
      {repos.isLoading ? <p className="text-sm text-muted-foreground">Loading projects...</p> :
       <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{(repos.data ?? []).map((repo) => <ProjectCard key={repo.id} repo={repo} />)}</div>}
    </div>
  )
}
function ProjectCard({ repo }: { repo: Repository }) {
  const queue = useQuery({ queryKey: ["queue", repo.id], queryFn: () => queueApi.getQueue(repo.id) })
  const autoMerges = useQuery({ queryKey: ["auto-merges", repo.id], queryFn: () => queueApi.getAutoMerges(repo.id) })
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><Folder className="size-4 text-primary" />{repo.name}</CardTitle><p className="text-xs text-muted-foreground">{repo.fullName}</p></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex justify-between"><span className="text-muted-foreground">Default branch</span><span>{repo.defaultBranch || "Unavailable"}</span></div>
        <div className="flex justify-between"><span className="text-muted-foreground">Open PRs</span><span>{queue.data?.pullRequests.length ?? "..."}</span></div>
        <div className="flex justify-between"><span className="text-muted-foreground">Auto-approved/merged</span><span>{autoMerges.data?.length ?? "..."}</span></div>
        <div className="flex justify-between"><span className="text-muted-foreground">Status</span><Badge variant="secondary">{repo.paused ? "Paused" : "Active"}</Badge></div>
      </CardContent>
    </Card>
  )
}
