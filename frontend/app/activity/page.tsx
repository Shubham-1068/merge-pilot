import type { Metadata } from "next"
import Layout from "@/components/cmsfullform/layout"
import { ActivityPage } from "@/components/merge-queue/workspace-pages"

export const metadata: Metadata = { title: "Merge Pilot · Activity log", description: "Repository activity log." }
export default function Page() { return <Layout><ActivityPage /></Layout> }
