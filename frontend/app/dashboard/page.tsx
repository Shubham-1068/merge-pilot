import type { Metadata } from "next"
import MergeQueueApp from "@/components/merge-queue/app"
import Layout from "@/components/cmsfullform/layout"

export const metadata: Metadata = {
  title: "Merge Pilot · PR Review & Merge Management",
  description: "Review pull requests, resolve conflicts, and manage safe merge queues.",
}

export default function DashboardPage() {
  return (
    <Layout>
      <MergeQueueApp />
    </Layout>
  )
}
