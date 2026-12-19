import type { ApiRoutes } from '@edu/contracts'

export interface RequestContext {
  readonly requestId: string
  readonly token: string
  readonly params: Record<string, string>
  readonly signal: AbortSignal
  setSession(token: string | null): void
  setAccessUntil(iso: string | null): void
}

export type ApiHandlers = {
  [K in keyof ApiRoutes]: (
    context: RequestContext,
    input: ApiRoutes[K]['input']
  ) => Promise<ApiRoutes[K]['output']>
}
