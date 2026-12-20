import { randomBytes } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { setStateCookie } from "@/lib/merge-queue/server-auth"

export const runtime = "nodejs"

export function GET(request: NextRequest) {
  const clientId = process.env.AUTH_GITHUB_ID
  const secret = process.env.AUTH_SECRET
  const callbackUrl = process.env.AUTH_GITHUB_CALLBACK_URL
  if (!clientId || !secret || secret.length < 32 || !process.env.AUTH_GITHUB_SECRET || !callbackUrl) {
    return NextResponse.redirect(new URL("/auth/login?error=configuration", request.url))
  }
  try {
    const parsedCallback = new URL(callbackUrl)
    if (!["http:", "https:"].includes(parsedCallback.protocol)) throw new Error("Unsupported callback protocol")
  } catch {
    return NextResponse.redirect(new URL("/auth/login?error=configuration", request.url))
  }

  const state = randomBytes(32).toString("base64url")
  const authorizationUrl = new URL("https://github.com/login/oauth/authorize")
  authorizationUrl.searchParams.set("client_id", clientId)
  authorizationUrl.searchParams.set("redirect_uri", callbackUrl)
  authorizationUrl.searchParams.set("scope", "read:user")
  authorizationUrl.searchParams.set("state", state)

  const response = NextResponse.redirect(authorizationUrl)
  setStateCookie(response, state)
  return response
}
