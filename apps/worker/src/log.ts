export function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function logInfo(message: string): void {
  console.info(`[worker] ${message}`)
}

export function logError(message: string): void {
  console.error(`[worker] ${message}`)
}
