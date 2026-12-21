import type { Metadata } from "next"
import Layout from "@/components/cmsfullform/layout"
import { AccuracyPage } from "@/components/merge-queue/accuracy-page"

export const metadata: Metadata = { title: "Merge Pilot - Accuracy", description: "Sequencing accuracy and queue efficiency." }
export default function Page() { return <Layout><AccuracyPage /></Layout> }
