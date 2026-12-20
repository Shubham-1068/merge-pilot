import type { Metadata } from "next"
import Layout from "@/components/cmsfullform/layout"
import { OrganizationPage } from "@/components/merge-queue/workspace-pages"

export const metadata: Metadata = { title: "Merge Pilot · Organization", description: "Repositories by owner." }
export default function Page() { return <Layout><OrganizationPage /></Layout> }
