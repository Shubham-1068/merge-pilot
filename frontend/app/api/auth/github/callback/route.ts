import { NextRequest, NextResponse } from "next/server"
import { clearAuthCookies, getStateCookie, setSessionCookie } from "@/lib/merge-queue/server-auth"

export const runtime = "nodejs"

interface GitHubTokenResponse {
  access_token?: string
  token_type?: string
  expires_in?: number
  error?: string
}

export async function GET(request: NextRequest) {
  const callbackUrl = process.env.AUTH_GITHUB_CALLBACK_URL
  let redirectOrigin = request.nextUrl.origin
  if (callbackUrl) {
    try {
      const parsedCallback = new URL(callbackUrl)
      if (!["http:", "https:"].includes(parsedCallback.protocol)) throw new Error("Unsupported callback protocol")
      redirectOrigin = parsedCallback.origin
    } catch {
      return NextResponse.redirect(new URL("/auth/login?error=configuration", request.url))
    }
  }
  const error = request.nextUrl.searchParams.get("error")
  if (error) return NextResponse.redirect(new URL("/auth/login?error=cancelled", redirectOrigin))

  const code = request.nextUrl.searchParams.get("code")
  const state = request.nextUrl.searchParams.get("state")
  if (!code || !state || state !== getStateCookie(request)) {
    const response = NextResponse.redirect(new URL("/auth/login?error=oauth", redirectOrigin))
    clearAuthCookies(response)
    return response
  }

  const clientId = process.env.AUTH_GITHUB_ID
  const clientSecret = process.env.AUTH_GITHUB_SECRET
  if (!clientId || !clientSecret || !callbackUrl) {
    return NextResponse.redirect(new URL("/auth/login?error=configuration", redirectOrigin))
  }
  const redirectUri = callbackUrl

  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
    cache: "no-store",
  })
  if (!tokenResponse.ok) {
    console.error("GitHub OAuth token exchange failed", { status: tokenResponse.status })
    return NextResponse.redirect(new URL("/auth/login?error=oauth", redirectOrigin))
  }
  const token = await tokenResponse.json() as GitHubTokenResponse
  if (!token.access_token || token.token_type?.toLowerCase() !== "bearer") {
    console.error("GitHub OAuth token exchange returned no bearer token", { error: token.error })
    return NextResponse.redirect(new URL("/auth/login?error=oauth", redirectOrigin))
  }

  const response = NextResponse.redirect(new URL("/dashboard", redirectOrigin))
  clearAuthCookies(response)
  setSessionCookie(response, token.access_token, token.expires_in)
  return response
}
