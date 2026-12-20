import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import type { NextRequest, NextResponse } from "next/server"

const SESSION_COOKIE = "merge_queue_session"
const STATE_COOKIE = "merge_queue_oauth_state"
const SESSION_MAX_AGE = 60 * 60 * 24 * 7

export interface SessionPayload {
  accessToken: string
  expiresAt: number
}

function encryptionKey(): Buffer {
  const secret = process.env.AUTH_SECRET
  if (!secret || secret.length < 32) {
    throw new Error("AUTH_SECRET must contain at least 32 characters.")
  }
  return createHash("sha256").update(secret).digest()
}

function encryptSession(payload: SessionPayload): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv)
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()])
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".")
}

function decryptSession(value: string): SessionPayload | null {
  try {
    const [ivValue, tagValue, encryptedValue] = value.split(".")
    if (!ivValue || !tagValue || !encryptedValue) return null
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivValue, "base64url"))
    decipher.setAuthTag(Buffer.from(tagValue, "base64url"))
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encryptedValue, "base64url")),
      decipher.final(),
    ]).toString("utf8")
    const payload: unknown = JSON.parse(decrypted)
    if (
      typeof payload !== "object" ||
      payload === null ||
      typeof (payload as SessionPayload).accessToken !== "string" ||
      typeof (payload as SessionPayload).expiresAt !== "number" ||
      (payload as SessionPayload).expiresAt <= Date.now()
    ) {
      return null
    }
    return payload as SessionPayload
  } catch {
    return null
  }
}

export function getSession(request: NextRequest): SessionPayload | null {
  const value = request.cookies.get(SESSION_COOKIE)?.value
  return value ? decryptSession(value) : null
}

export function setSessionCookie(response: NextResponse, accessToken: string, expiresIn?: number) {
  const lifetime = typeof expiresIn === "number" && Number.isFinite(expiresIn) && expiresIn > 0
    ? Math.min(expiresIn, SESSION_MAX_AGE)
    : SESSION_MAX_AGE
  response.cookies.set(SESSION_COOKIE, encryptSession({
    accessToken,
    expiresAt: Date.now() + lifetime * 1000,
  }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: lifetime,
  })
}

export function setStateCookie(response: NextResponse, value: string) {
  response.cookies.set(STATE_COOKIE, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  })
}

export function getStateCookie(request: NextRequest): string | undefined {
  return request.cookies.get(STATE_COOKIE)?.value
}

export function getPublicOrigin(request: NextRequest): string {
  const configured = process.env.AUTH_GITHUB_CALLBACK_URL
  if (configured) {
    try {
      return new URL(configured).origin
    } catch {
      // fall through to request headers
    }
  }
  const forwardedHost = request.headers.get("x-forwarded-host")
  const forwardedProto = request.headers.get("x-forwarded-proto") ?? "https"
  if (forwardedHost) return `${forwardedProto}://${forwardedHost.split(",")[0]!.trim()}`
  const host = request.headers.get("host")
  if (host && !host.startsWith("0.0.0.0") && !host.startsWith("127.0.0.1")) {
    const proto = request.nextUrl.protocol === "https:" ? "https" : (forwardedProto || "http")
    return `${proto}://${host}`
  }
  return request.nextUrl.origin
}

export function clearAuthCookies(response: NextResponse) {
  for (const name of [SESSION_COOKIE, STATE_COOKIE]) {
    response.cookies.set(name, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    })
  }
}
