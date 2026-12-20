import type { Metadata } from "next"
import MergeQueueApp from "@/components/merge-queue/app"

export const metadata: Metadata = {
  title: "Merge Queue · Maintainer Console",
  description: "Review merge order, resolve pull request decisions, and manage queue rules.",
}

export default function DashboardSaasPage() {
  return <MergeQueueApp />
}
