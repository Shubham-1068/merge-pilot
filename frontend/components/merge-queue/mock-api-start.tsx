"use client"

import { useEffect } from "react"
import { startMockWorker } from "@/mocks/browser"

export function MockApiStart({ onReady, onError }: { onReady: () => void; onError: (message: string) => void }) {
  useEffect(() => {
    startMockWorker().then(onReady).catch((error: unknown) => {
      onError(error instanceof Error ? error.message : "The mock API could not start.")
    })
  }, [onError, onReady])

  return null
}
