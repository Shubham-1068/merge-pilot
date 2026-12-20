import type { Metadata } from "next"
import Layout from "@/components/cmsfullform/layout"
import { ConflictMapPage } from "@/components/merge-queue/pages"

export const metadata: Metadata = { title: "Merge Pilot · Conflict map", description: "Pull request file-overlap heat map." }
export default function Page() { return <Layout><ConflictMapPage /></Layout> }
