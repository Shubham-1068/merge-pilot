import { setupWorker } from "../node_modules/msw/lib/browser/index.js"
import { handlers } from "./handlers"

export const worker = setupWorker(...handlers)

export function startMockWorker(): Promise<void> {
  const runtime = window as Window & { __mergeQueueWorkerStart?: Promise<void> }
  if (!runtime.__mergeQueueWorkerStart) {
    runtime.__mergeQueueWorkerStart = worker.start({ quiet: true }).then(() => {
    }).catch((error: unknown) => {
      runtime.__mergeQueueWorkerStart = undefined
      throw error
    })
  }
  return runtime.__mergeQueueWorkerStart
}
