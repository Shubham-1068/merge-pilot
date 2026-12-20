import type { Metadata } from "next"
import Layout from "@/components/cmsfullform/layout"
import PullRequestPage from "@/components/merge-queue/pull-request-page"

export const metadata: Metadata = {
  title: "Pull request · Merge Pilot",
  description: "Review and manage a pull request.",
}

export default function PullRequestRoute({ params }: { params: { prId: string } }) {
  return (
    <Layout>
      <PullRequestPage prId={params.prId} />
    </Layout>
  )
}
