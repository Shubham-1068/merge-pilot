import { NextRequest, NextResponse } from "next/server"
import { clearAuthCookies, getPublicOrigin } from "@/lib/merge-queue/server-auth"

export function GET(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/auth/login", getPublicOrigin(request)))
  clearAuthCookies(response)
  return response
}
