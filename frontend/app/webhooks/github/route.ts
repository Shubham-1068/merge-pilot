import { NextRequest, NextResponse } from "next/server"

export const runtime = "nodejs"

const FORWARD_HEADERS = [
  "content-type",
  "x-hub-signature-256",
  "x-github-delivery",
  "x-github-event",
  "x-github-hook-id",
  "x-github-hook-installation-target-id",
  "x-github-hook-installation-target-type",
  "user-agent",
]

export async function POST(request: NextRequest) {
  const baseUrl = process.env.BACKEND_API_URL
  if (!baseUrl) return NextResponse.json({ error: "Backend not configured" }, { status: 503 })
  const body = Buffer.from(await request.arrayBuffer())
  const headers = new Headers()
  for (const name of FORWARD_HEADERS) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  const upstream = await fetch(`${baseUrl.replace(/\/+$/, "")}/webhooks/github`, {
    method: "POST",
    headers,
    body,
    cache: "no-store",
  })
  const text = await upstream.text()
  return new NextResponse(text, {
    status: upstream.status,
    headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
  })
}
