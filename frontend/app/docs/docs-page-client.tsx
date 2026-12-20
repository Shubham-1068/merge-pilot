"use client"

import Link from "next/link"
import Layout from "@/components/cmsfullform/layout"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ArrowRight, BookOpen, GitPullRequest, Shield, Workflow, Settings, Activity } from "lucide-react"

const sections = [
  { id: "getting-started", label: "Getting started" },
  { id: "authentication", label: "Authentication" },
  { id: "merge-queue", label: "Merge queue" },
  { id: "reviews", label: "Reviews & decisions" },
  { id: "safety-checks", label: "Safety checks" },
  { id: "activity", label: "Activity" },
  { id: "configuration", label: "Configuration" },
]

export default function DocsPageClient() {
  return (
    <Layout>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
        <div className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Documentation</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight md:text-4xl">Docs space</h1>
          <p className="mt-3 text-muted-foreground leading-relaxed">Everything you need to connect a repository, understand the queue, and make safe merge decisions.</p>
        </div>

        <div className="grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
          <aside className="hidden lg:block">
            <div className="sticky top-20 rounded-lg border bg-card p-4">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">On this page</p>
              <nav className="space-y-1">
                {sections.map((s) => (
                  <a key={s.id} href={`#${s.id}`} className="block rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground transition-colors">{s.label}</a>
                ))}
              </nav>
            </div>
          </aside>

          <div className="min-w-0 space-y-10">
            <div className="grid gap-4 sm:grid-cols-3">
              {[
                { icon: Workflow, title: "Queue-first", text: "See the recommended merge order before you act." },
                { icon: Shield, title: "Safety signals", text: "Rules, CI, and analysis are shown as backend facts." },
                { icon: GitPullRequest, title: "Maintainer control", text: "Every merge action is explicit and confirmed." },
              ].map(({ icon: Icon, title, text }) => (
                <Card key={title}><CardContent className="p-5"><Icon className="size-5 text-primary" /><h3 className="mt-3 font-medium">{title}</h3><p className="mt-1 text-sm text-muted-foreground leading-relaxed">{text}</p></CardContent></Card>
              ))}
            </div>

            <DocSection id="getting-started" title="Getting started">
              <p>Merge Pilot is a PR review and merge-management dashboard. It connects to your GitHub workflow and gives maintainers a clear view of what is safe to merge, what needs review, and why.</p>
              <ol className="mt-4 list-decimal space-y-2 pl-5 text-muted-foreground">
                <li><span className="text-foreground">Sign in</span> with your GitHub account.</li>
                <li><span className="text-foreground">Open the dashboard</span> and select a repository.</li>
                <li><span className="text-foreground">Review the queue</span> to see PR order, status, and checks.</li>
                <li><span className="text-foreground">Take action</span> — approve, reorder, block, or merge with confirmation.</li>
              </ol>
              <div className="mt-5"><Link href="/dashboard" className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Open dashboard <ArrowRight className="size-4" /></Link></div>
            </DocSection>

            <DocSection id="authentication" title="Authentication">
              <p>Merge Pilot uses GitHub sign-in. The OAuth token is stored in an encrypted, HttpOnly server-side session and is never exposed to browser code.</p>
              <ul className="mt-4 list-disc space-y-2 pl-5 text-muted-foreground">
                <li>A successful GitHub login is not enough by itself — maintainer access is verified by the backend allowlist.</li>
                <li>If your account is not allowlisted, the dashboard will show an access-denied state.</li>
                <li>To sign out, use the profile menu in the header.</li>
              </ul>
            </DocSection>

            <DocSection id="merge-queue" title="Merge queue">
              <p>The queue shows open pull requests in the backend-recommended order. Each item includes its status, category, CI/mergeability signals, and plan position when available.</p>
              <ul className="mt-4 list-disc space-y-2 pl-5 text-muted-foreground">
                <li><span className="text-foreground">Order is backend-owned.</span> Merge Pilot displays the plan; it does not invent sequencing.</li>
                <li><span className="text-foreground">Replan</span> asks the backend to recompute the queue.</li>
                <li><span className="text-foreground">Pause/Resume</span> controls repository processing (with confirmation).</li>
                <li><span className="text-foreground">Dry run</span> is shown when enabled — actions will not result in a real merge.</li>
              </ul>
            </DocSection>

            <DocSection id="reviews" title="Reviews & decisions">
              <p>When a PR or plan needs human input, it appears in the review flow. Maintainers can approve, reject, or reorder plan items depending on the review type.</p>
              <div className="mt-4 rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground"><p className="font-medium text-foreground">Important</p><p className="mt-1">Merge and review actions require confirmation. A merge is reported as successful only when the backend confirms it.</p></div>
            </DocSection>

            <DocSection id="safety-checks" title="Safety checks">
              <p>Merge Pilot surfaces analysis and rule results returned by the backend (rules, safety, overlap, CI state). These signals are advisory context for maintainers — the UI does not compute its own verdicts.</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border p-4"><div className="flex items-center gap-2 font-medium"><Shield className="size-4 text-primary" /> Rule &amp; safety signals</div><p className="mt-2 text-sm text-muted-foreground">See backend-provided reasons and risk flags for the current PR head.</p></div>
                <div className="rounded-lg border p-4"><div className="flex items-center gap-2 font-medium"><Settings className="size-4 text-primary" /> Policy-aware</div><p className="mt-2 text-sm text-muted-foreground">Protected paths and merge rules come from the repository configuration.</p></div>
              </div>
            </DocSection>

            <DocSection id="activity" title="Activity">
              <p>The activity view shows a bounded audit trail of actions taken in the system (who did what, and when). Use it to understand recent queue and review changes.</p>
              <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><Activity className="size-4" /> <span>Activity is read from the backend audit log.</span></div>
            </DocSection>

            <DocSection id="configuration" title="Configuration">
              <p>Repository configuration defines classification, auto-merge rules, protected paths, and merge behavior. The dashboard can display and validate config; saving config depends on backend support.</p>
              <div className="mt-4 rounded-lg border border-dashed p-4 text-sm text-muted-foreground"><span className="font-medium text-foreground">Note:</span> Merge Pilot will not fake config saves or toggles. If a backend capability is not available, the UI shows it as read-only.</div>
            </DocSection>

            <Card><CardContent className="p-6 md:p-8"><div className="flex items-start gap-3"><BookOpen className="mt-1 size-5 text-primary" /><div><h2 className="text-xl font-semibold">Need more help?</h2><p className="mt-2 text-muted-foreground">Open the dashboard or check queue settings.</p><div className="mt-4 flex flex-wrap gap-3"><Link href="/dashboard" className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">Go to Dashboard</Link><Link href="/settings" className="inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-medium hover:bg-accent">Open settings</Link></div></div></div></CardContent></Card>
          </div>
        </div>
      </div>
    </Layout>
  )
}

function DocSection({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 border-t pt-10">
      <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
      <div className="mt-4 space-y-4 text-base leading-relaxed text-muted-foreground [&_p]:leading-relaxed">{children}</div>
    </section>
  )
}
