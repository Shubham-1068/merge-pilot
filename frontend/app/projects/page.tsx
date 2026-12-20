import type { Metadata } from "next"
import Layout from "@/components/cmsfullform/layout"
import { ProjectsPage } from "@/components/merge-queue/workspace-pages"

export const metadata: Metadata = { title: "Merge Pilot · Projects", description: "Connected repositories." }
export default function Page() { return <Layout><ProjectsPage /></Layout> }
