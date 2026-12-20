import type { Metadata } from "next"
import Layout from "@/components/cmsfullform/layout"
import { AnalyticsPage } from "@/components/merge-queue/workspace-pages"

export const metadata: Metadata = { title: "Merge Pilot · Analytics", description: "Queue analytics." }
export default function Page() { return <Layout><AnalyticsPage /></Layout> }
