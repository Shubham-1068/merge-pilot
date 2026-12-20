import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/merge-queue/server-auth"

export function GET(request: NextRequest) {
  const session = getSession(request)
  return NextResponse.json({ authenticated: !!session?.accessToken })
}
