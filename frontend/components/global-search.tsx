"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { BookOpen, GitMerge, GitPullRequest, HelpCircle, History, Loader2, Search, Settings2, type LucideIcon } from "lucide-react"
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command"
import { queueApi } from "@/lib/merge-queue/api"

type SearchResult = {
  id: string
  label: string
  detail: string
  href: string
  icon: LucideIcon
  keywords: string
}

const pageResults: SearchResult[] = [
  { id: "dashboard", label: "Dashboard", detail: "Main dashboard", href: "/dashboard", icon: GitMerge, keywords: "dashboard overview" },
  { id: "analytics", label: "Analytics", detail: "Charts and metrics", href: "/analytics", icon: GitMerge, keywords: "analytics charts graphs metrics" },
  { id: "queue", label: "Merge queue", detail: "Recommended merge order", href: "/queue", icon: GitPullRequest, keywords: "merge queue order plan" },
  { id: "pull-requests", label: "Pull requests", detail: "PR list and history", href: "/pull-requests", icon: GitPullRequest, keywords: "pull requests prs merged approved" },
  { id: "conflicts", label: "Conflict map", detail: "File overlap heat map", href: "/conflicts", icon: GitMerge, keywords: "conflicts overlap heat map" },
  { id: "activity", label: "Activity log", detail: "Audit feed", href: "/activity", icon: History, keywords: "activity audit log" },
  { id: "docs", label: "Docs", detail: "Product documentation", href: "/docs", icon: BookOpen, keywords: "docs documentation guides help" },
  { id: "settings", label: "Settings", detail: "Queue configuration", href: "/settings", icon: Settings2, keywords: "settings config rules" },
  { id: "help", label: "Help", detail: "Workflow guide", href: "/help", icon: HelpCircle, keywords: "help support" },
]

export function GlobalSearch() {
  const [open, setOpen] = useState(false)
  const router = useRouter()
  const repos = useQuery({ queryKey: ["repos"], queryFn: queueApi.getRepos })
  const repoIds = repos.data?.map((repo) => repo.id).join(",") ?? ""
  const queues = useQuery({
    queryKey: ["global-search-queues", repoIds],
    queryFn: () => Promise.all((repos.data ?? []).map(async (repo) => ({
      repo,
      queue: await queueApi.getQueue(repo.id),
      autoMerges: await queueApi.getAutoMerges(repo.id),
    }))),
    enabled: !!repos.data?.length,
  })

  const pullRequestResults = useMemo<SearchResult[]>(() => (queues.data ?? []).flatMap(({ repo, queue, autoMerges }) => {
    const unique = new Map([...queue.pullRequests, ...autoMerges].map((pr) => [pr.id, pr]))
    return [...unique.values()].map((pr) => {
      const date = pr.createdAt ? new Date(pr.createdAt).toLocaleDateString() : "date unavailable"
      return {
        id: `${repo.id}-${pr.id}`,
        label: `#${pr.number} ${pr.title}`,
        detail: `${repo.fullName} · ${pr.author} · ${pr.status.replaceAll("_", " ")} · ${date}`,
        href: `/pull-requests/${encodeURIComponent(pr.id)}`,
        icon: GitPullRequest,
        keywords: `${pr.number} ${pr.title} ${pr.author} ${pr.status} ${repo.fullName} ${date}`,
      }
    })
  }), [queues.data])
  const loading = repos.isLoading || queues.isLoading

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setOpen((current) => !current)
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [])

  const select = (result: SearchResult) => {
    setOpen(false)
    router.push(result.href)
  }

  return (
    <>
      <div className="hidden md:flex md:max-w-md md:flex-1 md:mx-4">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex h-10 w-full items-center gap-2 rounded-md border border-input bg-secondary px-3 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="flex-1 text-left">Search pages and pull requests...</span>
          <kbd className="hidden rounded border bg-background px-1.5 py-0.5 text-[10px] font-medium lg:inline-block">Ctrl K</kbd>
        </button>
      </div>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search pages and pull requests"
        className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
      >
        <Search className="h-4 w-4" />
      </button>
      <CommandDialog open={open} onOpenChange={setOpen} aria-label="Global search">
        <CommandInput placeholder="Search pages and pull requests..." />
        <CommandList>
          <CommandEmpty>{loading ? "Loading search results..." : "No results found."}</CommandEmpty>
          <CommandGroup heading="Pages">
            {pageResults.map((result) => {
              const Icon = result.icon
              return (
                <CommandItem key={result.id} value={`${result.label} ${result.keywords}`} onSelect={() => select(result)}>
                  <Icon className="h-4 w-4 text-muted-foreground" />
                  <span className="flex flex-col">
                    <span>{result.label}</span>
                    <span className="text-xs text-muted-foreground">{result.detail}</span>
                  </span>
                </CommandItem>
              )
            })}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="Pull requests">
            {loading && (
              <CommandItem disabled>
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading pull requests...
              </CommandItem>
            )}
            {pullRequestResults.map((result) => {
              const Icon = result.icon
              return (
                <CommandItem key={result.id} value={`${result.label} ${result.keywords}`} onSelect={() => select(result)}>
                  <Icon className="h-4 w-4 text-muted-foreground" />
                  <span className="flex flex-col">
                    <span>{result.label}</span>
                    <span className="text-xs text-muted-foreground">{result.detail}</span>
                  </span>
                </CommandItem>
              )
            })}
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </>
  )
}
