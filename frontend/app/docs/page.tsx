import type { Metadata } from "next"
import DocsPageClient from "./docs-page-client"

export const metadata: Metadata = {
  title: "Merge Pilot · Docs",
  description: "Product documentation and guides.",
}

export default function DocsPage() {
  return <DocsPageClient />
}
