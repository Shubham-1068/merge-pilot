import { NextRequest, NextResponse } from "next/server"
import type { SessionPayload } from "@/lib/merge-queue/server-auth"
import { getSession } from "@/lib/merge-queue/server-auth"

export const runtime = "nodejs"

interface RouteContext {
  params: { path: string[] }
}

function isAllowed(method: string, segments: string[]): boolean {
  const path = segments.join("/")
  if (method === "GET") {
    return path === "repos" ||
      /^repos\/[A-Za-z0-9_-]+\/(queue|auto-merges|reviews|activity|config)$/.test(path) ||
      /^prs\/[A-Za-z0-9_-]+(\/details|\/file)?$/.test(path)
  }
  if (method !== "POST") return false
  return /^repos\/[A-Za-z0-9_-]+\/(pause|resume|replan|config\/validate)$/.test(path) ||
    /^reviews\/[A-Za-z0-9_-]+\/(approve|reject|reorder)$/.test(path) ||
    /^prs\/[A-Za-z0-9_-]+\/(merge|metadata|labels|people|comments|reviews|lifecycle|update-branch|file)$/.test(path)
}

function requestBodyAllowed(method: string, segments: string[]): boolean {
  return method === "POST" && (
    (segments[0] === "repos" && segments[2] === "config" && segments[3] === "validate") ||
    (segments[0] === "reviews" && segments[2] === "reorder") ||
    (segments[0] === "prs" && segments.length === 3)
  )
}

function validQuery(request: NextRequest, segments: string[]): boolean {
  const params = request.nextUrl.searchParams
  if (segments[0] === "repos" && segments[2] === "reviews") {
    for (const key of params.keys()) if (key !== "queue" && key !== "status") return false
    if (params.getAll("queue").length > 1 || params.getAll("status").length > 1) return false
    const queue = params.get("queue")
    const status = params.get("status")
    return (queue === null || ["PLAN", "SPLIT_VERDICT", "BLOCKED"].includes(queue)) &&
      (status === null || ["open", "stale"].includes(status))
  }
  if (segments[0] === "prs" && segments[2] === "file") {
    const path = params.get("path")
    return [...params.keys()].length === 1 && params.getAll("path").length === 1 &&
    typeof path === "string" && path.length > 0 && path.length <= 500
  }
  return [...params.keys()].length === 0
}

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status })
}

async function handle(request: NextRequest, { params }: RouteContext) {
  const segments = params.path ?? []
  if (
    segments.length === 0 ||
    segments.some((segment) => !/^[A-Za-z0-9_-]+$/.test(segment)) ||
    !isAllowed(request.method, segments) ||
    !validQuery(request, segments)
  ) {
    return errorResponse("Unsupported backend operation.", 404)
  }

  const session = getSession(request)
  if (!session) return errorResponse("Sign in with GitHub to continue.", 401)

  const baseUrl = process.env.BACKEND_API_URL
  if (!baseUrl) return errorResponse("The backend API is not configured.", 503)
  let upstreamUrl: URL
  try {
    upstreamUrl = new URL(`${segments.map(encodeURIComponent).join("/")}${request.nextUrl.search}`, `${baseUrl.replace(/\/+$/, "")}/`)
    if (!["http:", "https:"].includes(upstreamUrl.protocol)) throw new Error("Unsupported backend protocol")
  } catch {
    return errorResponse("The backend API URL is invalid.", 503)
  }

  let body: string | undefined
  if (requestBodyAllowed(request.method, segments)) {
    const incoming = await request.json().catch(() => undefined)
    if (incoming === undefined || typeof incoming !== "object" || incoming === null || Array.isArray(incoming)) {
      return errorResponse("A JSON object is required.", 400)
    }
    body = JSON.stringify(incoming)
  }

  const result = await callBackend(upstreamUrl, request.method, session, body)
  const headers = new Headers({ "Cache-Control": "no-store" })
  if (result.correlationId) headers.set("x-correlation-id", result.correlationId)
  if (!result.ok && result.correlationId) {
    console.error("Backend API request failed", {
      path: upstreamUrl.pathname,
      status: result.status,
      correlationId: result.correlationId,
    })
  }
  return NextResponse.json(result.payload, { status: result.status, headers })
}

interface BackendResult {
  ok: boolean
  status: number
  correlationId: string | null
  payload: unknown
}

async function callBackend(
  url: URL,
  method: string,
  session: SessionPayload,
  body?: string,
): Promise<BackendResult> {
  const maxAttempts = method === "GET" ? 3 : 1
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        method,
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${session.accessToken}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body,
        cache: "no-store",
      })
      const payload: unknown = await response.json().catch(() => null)
      const correlationId = response.headers.get("x-correlation-id")
      if (response.status === 503 && attempt + 1 < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)))
        continue
      }
      return { ok: response.ok, status: response.status, correlationId, payload }
    } catch (error) {
      if (attempt + 1 >= maxAttempts) {
        console.error("Backend API connection failed", { path: url.pathname })
        return { ok: false, status: 503, correlationId: null, payload: { error: "Backend service is unavailable." } }
      }
      await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)))
    }
  }
  return { ok: false, status: 503, correlationId: null, payload: { error: "Backend service is unavailable." } }
}

export const GET = handle
export const POST = handle
