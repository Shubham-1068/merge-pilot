import type { Metadata } from "next"
import Link from "next/link"
import Layout from "@/components/cmsfullform/layout"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

export const metadata: Metadata = {
  title: "Merge Pilot · Help",
  description: "Guidance for reviewing pull requests and managing the merge queue.",
}

const helpTopics = [
  {
    title: "Review the queue",
    description:
      "The dashboard ranks pull requests by readiness and risk. Open a pull request to inspect its checks, review decisions, and merge details.",
  },
  {
    title: "Resolve conflicts",
    description:
      "Use the conflict map to see pull requests that touch the same files. Resolve overlapping changes before approving a merge plan.",
  },
  {
    title: "Manage queue rules",
    description:
      "Settings contains the repository rule editor, dry-run control, and automatic merge safeguards. Validate rule changes before saving them.",
  },
  {
    title: "Keep merges safe",
    description:
      "The queue starts in dry-run mode. A maintainer must approve the proposed merge order before the backend processes it.",
  },
]

export default function HelpPage() {
  return (
    <Layout>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <p className="text-sm font-medium text-primary">MERGE PILOT SUPPORT</p>
          <h1 className="text-balance text-3xl font-semibold tracking-tight">Help &amp; workflow guide</h1>
          <p className="max-w-2xl text-pretty leading-relaxed text-muted-foreground">
            Quick guidance for reviewing pull requests, understanding conflicts, and managing safe merges.
          </p>
        </header>

        <div className="grid gap-4 sm:grid-cols-2">
          {helpTopics.map((topic) => (
            <Card key={topic.title}>
              <CardHeader>
                <CardTitle className="text-base">{topic.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-muted-foreground">{topic.description}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <p className="text-sm text-muted-foreground">
          <Link className="text-primary underline-offset-4 hover:underline" href="/dashboard">
            Return to the dashboard
          </Link>
          {" · "}
          <Link className="text-primary underline-offset-4 hover:underline" href="/settings">
            Open queue settings
          </Link>
        </p>
      </div>
    </Layout>
  )
}
