"use client"

import { useEffect, useState } from "react"
import { Github } from "lucide-react"
import { Button } from "@/components/ui/button"

const authErrors: Record<string, string> = {
  configuration: "GitHub OAuth is not configured. Set AUTH_GITHUB_ID, AUTH_GITHUB_SECRET, and AUTH_SECRET on the frontend server.",
  oauth: "GitHub sign-in could not be completed. Please try again.",
  cancelled: "GitHub sign-in was cancelled.",
}

export function LoginForm() {
  const [message, setMessage] = useState("")

  useEffect(() => {
    const error = new URLSearchParams(window.location.search).get("error")
    if (error) setMessage(authErrors[error] ?? "Sign-in could not be completed.")
  }, [])

  return <div className="space-y-6">
    <div className="text-center">
      <h2 className="text-3xl font-bold text-slate-900">Sign in to Merge Pilot</h2>
      <p className="mt-2 text-slate-600">Continue with your GitHub account. Maintainer access is verified by the backend.</p>
    </div>
    {message && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{message}</p>}
    <Button asChild className="w-full bg-slate-900 text-white hover:bg-slate-800">
      <a href="/api/auth/github"><Github className="mr-2 size-5" />Continue with GitHub</a>
    </Button>
    <p className="text-center text-xs leading-relaxed text-slate-500">
      The OAuth token is stored in an encrypted, HttpOnly server-side session and is never sent to browser code.
    </p>
  </div>
}
