"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Activity, AlertCircle, Building2, Clock3, Folder, GitPullRequest, RefreshCw, Search, ShieldCheck } from "lucide-react"
import { queueApi } from "@/lib/merge-queue/api"
import type { QueuePullRequest, Repository } from "@/lib/merge-queue/types"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

function useRepoData() {
  const repos = useQuery({ queryKey: ["repos"], queryFn: queueApi.getRepos })
  const [repoId, setRepoId] = useState("")
  useEffect(() => { if (!repoId && repos.data?.length) setRepoId(repos.data[0].id) }, [repoId, repos.data])
  const repo = repos.data?.find((r) => r.id === repoId)
  const queue = useQuery({ queryKey: ["queue", repoId], queryFn: () => queueApi.getQueue(repoId), enabled: !!repoId })
  const autoMerges = useQuery({ queryKey: ["auto-merges", repoId], queryFn: () => queueApi.getAutoMerges(repoId), enabled: !!repoId })
  const reviews = useQuery({ queryKey: ["reviews", repoId], queryFn: () => queueApi.getReviews(repoId), enabled: !!repoId })
  const activity = useQuery({ queryKey: ["activity", repoId], queryFn: () => queueApi.getActivity(repoId), enabled: !!repoId })
  return { repos, repoId, setRepoId, repo, queue, autoMerges, reviews, activity }
}

function RepoPicker({ repos, repoId, setRepoId }: { repos: Repository[]; repoId: string; setRepoId: (id: string) => void }) {
  return (
    <Select value={repoId} onValueChange={setRepoId}>
      <SelectTrigger className="w-full sm:w-72"><SelectValue placeholder="Select a repository" /></SelectTrigger>
      <SelectContent>{repos.map((r) => <SelectItem key={r.id} value={r.id}>{r.fullName}</SelectItem>)}</SelectContent>
    </Select>
  )
}

function PageShell({ title, description, children, actions }: { title: string; description: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div><h1 className="text-2xl font-semibold tracking-tight">{title}</h1><p className="mt-1 text-sm text-muted-foreground">{description}</p></div>
        {actions}
      </div>
      {children}
    </div>
  )
}

function statusTone(status: string) {
  if (status === "MERGED" || status === "AUTO_MERGE_APPROVED") return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20"
  if (status === "BLOCKED" || status === "STALE") return "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/20"
  if (status === "AWAITING_REVIEW" || status === "CLASSIFIED" || status === "ANALYZING" || status === "RECEIVED") return "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20"
  return "bg-secondary text-secondary-foreground"
}

function formatDate(value?: string | null) {
  if (!value) return "Unavailable"
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? "Unavailable" : d.toLocaleString()
}

export function PullRequestsPage() {
  const { repos, repoId, setRepoId, repo, queue, autoMerges, reviews } = useRepoData()
  const [q, setQ] = useState("")
  const [tab, setTab] = useState<"open" | "approved" | "all">("all")
  const all = useMemo(() => {
    const map = new Map<string, QueuePullRequest>()
    ;(queue.data?.pullRequests ?? []).forEach((pr) => map.set(pr.id, pr))
    ;(autoMerges.data ?? []).forEach((pr) => map.set(pr.id, pr))
    return [...map.values()].sort((a, b) => b.number - a.number)
  }, [queue.data, autoMerges.data])
  const filtered = all.filter((pr) => {
    const matchesTab = tab === "all" ? true : tab === "open" ? pr.status !== "MERGED" && pr.status !== "CLOSED" : pr.status === "MERGED" || pr.status === "AUTO_MERGE_APPROVED" || pr.status === "MERGING"
    const term = q.trim().toLowerCase()
    const matchesQ = !term || `${pr.number} ${pr.title} ${pr.author} ${pr.status}`.toLowerCase().includes(term)
    return matchesTab && matchesQ
  })
  const loading = queue.isLoading || autoMerges.isLoading
  return (
    <PageShell title="Pull requests" description="Open queue PRs and auto-approved/merged PR history for the selected repository." actions={<RepoPicker repos={repos.data ?? []} repoId={repoId} setRepoId={setRepoId} />}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Open queue</p><p className="mt-2 text-2xl font-semibold">{queue.data?.pullRequests.length ?? 0}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Auto-approved / merged</p><p className="mt-2 text-2xl font-semibold">{autoMerges.data?.length ?? 0}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Open reviews</p><p className="mt-2 text-2xl font-semibold">{(reviews.data ?? []).filter((r) => r.status === "open").length}</p></CardContent></Card>
      </div>
      <Card>
        <CardHeader className="gap-4 border-b">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-1">{(["all","open","approved"] as const).map((v) => <Button key={v} size="sm" variant={tab===v?"secondary":"ghost"} onClick={() => setTab(v)}>{v==="all"?"All":v==="open"?"Open":"Auto-approved"}</Button>)}</div>
            <div className="relative"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a pull request" className="w-full pl-9 sm:w-64" /></div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? <p className="p-6 text-sm text-muted-foreground">Loading pull requests…</p> :
           filtered.length === 0 ? <div className="p-10 text-center"><GitPullRequest className="mx-auto mb-3 size-5 text-muted-foreground" /><p className="font-medium">No pull requests found.</p><p className="mt-1 text-sm text-muted-foreground">Try another filter or repository.</p></div> :
           <div className="divide-y">{filtered.map((pr) => (
            <Link key={pr.id} href={`/pull-requests/${encodeURIComponent(pr.id)}`} className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">#{pr.number}</span>
                  <span className="truncate text-sm">{pr.title}</span>
                  <Badge variant="outline" className={statusTone(pr.status)}>{pr.status.replaceAll("_"," ")}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{repo?.fullName ?? "Repository"} · {pr.author} · {formatDate(pr.createdAt)}</p>
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span>{pr.filesChanged} files</span><span>+{pr.linesChanged} lines</span><span>{pr.category.replaceAll("_"," ")}</span>
              </div>
            </Link>
           ))}</div>}
        </CardContent>
      </Card>
    </PageShell>
  )
}

function overlap(a: string[], b: string[]) {
  const set = new Set(a)
  let count = 0
  for (const f of b) if (set.has(f)) count++
  return count
}

export function ConflictMapPage() {
  const { repos, repoId, setRepoId, repo, queue, autoMerges } = useRepoData()
  const prs = useMemo(() => {
    const map = new Map<string, QueuePullRequest>()
    ;(queue.data?.pullRequests ?? []).forEach((pr) => map.set(pr.id, pr))
    ;(autoMerges.data ?? []).forEach((pr) => { if (!map.has(pr.id)) map.set(pr.id, pr) })
    return [...map.values()].sort((a,b) => a.number - b.number).slice(0, 20)
  }, [queue.data, autoMerges.data])
  const matrix = useMemo(() => prs.map((row) => prs.map((col) => row.id === col.id ? -1 : overlap(row.changedFiles, col.changedFiles))), [prs])
  const max = Math.max(1, ...matrix.flat().filter((v) => v > 0))
  const [hover, setHover] = useState<{ r: number; c: number } | null>(null)
  const loading = queue.isLoading || autoMerges.isLoading
  return (
    <PageShell title="Conflict map" description="File-overlap heat map across pull requests. Darker tiles mean more shared changed files." actions={<RepoPicker repos={repos.data ?? []} repoId={repoId} setRepoId={setRepoId} />}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">PRs mapped</p><p className="mt-2 text-2xl font-semibold">{prs.length}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Potential conflicts</p><p className="mt-2 text-2xl font-semibold">{matrix.flat().filter((v) => v > 0).length / 2}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Repository</p><p className="mt-2 text-sm font-semibold">{repo?.fullName ?? "Select a repository"}</p></CardContent></Card>
      </div>
      <Card>
        <CardHeader className="border-b"><CardTitle className="text-base">Overlap heat map</CardTitle></CardHeader>
        <CardContent className="p-4">
          {loading ? <p className="text-sm text-muted-foreground">Loading conflict map…</p> :
           prs.length === 0 ? <div className="py-10 text-center text-sm text-muted-foreground">No pull requests to compare.</div> :
           <div className="overflow-auto">
             <div className="inline-grid gap-1" style={{ gridTemplateColumns: `120px repeat(${prs.length}, 36px)` }}>
               <div />
               {prs.map((pr) => <div key={pr.id} className="truncate text-[10px] text-muted-foreground" title={`#${pr.number}`}>#{pr.number}</div>)}
               {prs.map((row, r) => (
                 <div key={row.id} className="contents">
                   <div className="truncate pr-2 text-xs text-muted-foreground" title={`#${row.number} ${row.title}`}>#{row.number} {row.title}</div>
                   {prs.map((col, c) => {
                     const v = matrix[r][c]
                     const isDiag = v < 0
                     const alpha = isDiag ? 0 : v === 0 ? 0.04 : 0.15 + (v / max) * 0.85
                     const active = hover?.r === r || hover?.c === c
                     return <button key={col.id} type="button" onMouseEnter={() => setHover({ r, c })} onMouseLeave={() => setHover(null)}
                       className="h-9 w-9 rounded-sm border transition-transform hover:scale-105"
                       style={{ backgroundColor: isDiag ? "hsl(var(--muted))" : `rgba(59,130,246,${alpha})`, outline: active ? "2px solid hsl(var(--ring))" : "none", outlineOffset: 1 }}
                       title={isDiag ? `#${row.number}` : `#${row.number} × #${col.number}: ${v} shared file${v===1?"":"s"}`} />
                   })}
                 </div>
               ))}
             </div>
             <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground"><span>Less overlap</span><div className="flex gap-1">{[0.05,0.25,0.45,0.7,1].map((a)=><span key={a} className="h-4 w-4 rounded-sm border" style={{backgroundColor:`rgba(59,130,246,${a})`}} />)}</div><span>More overlap</span></div>
             {hover && matrix[hover.r][hover.c] >= 0 && <p className="mt-3 text-sm">#{prs[hover.r].number} × #{prs[hover.c].number}: <strong>{matrix[hover.r][hover.c]}</strong> shared changed file(s)</p>}
           </div>}
        </CardContent>
      </Card>
    </PageShell>
  )
}
