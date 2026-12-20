import type { Metadata } from "next"
import Layout from "@/components/cmsfullform/layout"
import { PullRequestsPage } from "@/components/merge-queue/pages"

export const metadata: Metadata = { title: "Merge Pilot · Pull requests", description: "Pull requests." }
export default function Page() { return <Layout><PullRequestsPage /></Layout> }
