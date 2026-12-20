import type { Metadata } from "next"
import MergeQueueApp from "@/components/merge-queue/app"
import Layout from "@/components/cmsfullform/layout"

export const metadata: Metadata = {
  title: "Merge Pilot · Settings",
  description: "Manage preferences for the PR review and merge workspace.",
}

export default function SettingsPage() {
  return (
    <Layout>
      <MergeQueueApp initialPanel="settings" />
    </Layout>
  )
}
