"use client"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import dynamic from "next/dynamic"
import { useCallback, useState } from "react"
import { Toaster } from "@/components/ui/sonner"

const MockApiStart = dynamic(() => import("@/components/merge-queue/mock-api-start").then((module) => module.MockApiStart), { ssr: false })

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: false } } }))
  const useMocks = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_ENABLE_MOCK_API === "true"
  const [ready, setReady] = useState(!useMocks)
  const [mockError, setMockError] = useState("")
  const handleReady = useCallback(() => setReady(true), [])
  const handleError = useCallback((message: string) => {
    setMockError(message)
    setReady(true)
  }, [])

  if (mockError) return <div role="alert" className="grid min-h-screen place-items-center bg-background p-6 text-foreground">Mock API startup failed: {mockError}</div>
  if (useMocks && !ready) return <><MockApiStart onReady={handleReady} onError={handleError} /><div className="min-h-screen bg-background" aria-label="Starting mock API" /></>
  return <QueryClientProvider client={client}>{children}<Toaster /></QueryClientProvider>
}
