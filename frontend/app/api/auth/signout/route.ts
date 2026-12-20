import { NextRequest, NextResponse } from "next/server"
import { clearAuthCookies } from "@/lib/merge-queue/server-auth"

export function GET(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/auth/login", request.url))
  clearAuthCookies(response)
  return response
}
