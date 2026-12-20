import type { Metadata } from "next"
import Layout from "@/components/cmsfullform/layout"
import { QueuePage } from "@/components/merge-queue/workspace-pages"

export const metadata: Metadata = { title: "Merge Pilot · Merge queue", description: "Current merge queue." }
export default function Page() { return <Layout><QueuePage /></Layout> }
