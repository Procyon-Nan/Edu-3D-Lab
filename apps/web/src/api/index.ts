import type { AgentEvent, ApiFailure, ApiRoutes, TurnRequest } from '@edu/contracts'

type JsonRoute = Exclude<keyof ApiRoutes, 'POST /agent/turns'>
type Params = Record<string, string>
export type Input<K extends keyof ApiRoutes> = ApiRoutes[K]['input']
export type Output<K extends keyof ApiRoutes> = ApiRoutes[K]['output']
type Arguments<K extends JsonRoute> = K extends `${string}:${string}`
  ? [input: Input<K>, params: Params]
  : Input<K> extends void ? [] : [input: Input<K>]

export class ApiError extends Error {
  constructor(readonly status: number, readonly detail: ApiFailure) {
    super(detail.message)
  }
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function send(route: keyof ApiRoutes, input: unknown, params: Params = {}, signal?: AbortSignal) {
  const [method, template] = route.split(' ')
  const path = template.replace(/:(\w+)/g, (_, key: string) => encodeURIComponent(params[key]))
  const url = new URL('/api' + path, location.origin)
  const init: RequestInit = { method, credentials: 'same-origin' }
  if (signal) init.signal = signal
  if (method === 'GET' && input) {
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }
  } else if (input && typeof input === 'object' && 'file' in input && input.file instanceof Blob) {
    const form = new FormData()
    for (const [key, value] of Object.entries(input)) {
      form.append(key, value instanceof Blob ? value : String(value))
    }
    init.body = form
  } else if (input !== undefined) {
    init.body = JSON.stringify(input)
    init.headers = { 'Content-Type': 'application/json' }
  }
  const response = await fetch(url, init)
  if (!response.ok) {
    if (response.headers.get('Content-Type')?.includes('application/json')) {
      throw new ApiError(response.status, await response.json())
    }
    throw new Error(`服务请求失败（HTTP ${response.status}）`)
  }
  return response
}

export async function request<K extends JsonRoute>(route: K, ...args: Arguments<K>): Promise<Output<K>> {
  const response = await send(route, args[0], args[1])
  return response.status === 204 ? undefined : response.json()
}

export async function requestWithAccess<K extends JsonRoute>(route: K, ...args: Arguments<K>) {
  const response = await send(route, args[0], args[1])
  const until = response.headers.get('X-Access-Until')
  const serverTime = response.headers.get('Date')
  let accessUntil: number | null = null
  if (until && serverTime) accessUntil = Date.now() + Date.parse(until) - Date.parse(serverTime)
  const data: Output<K> = await response.json()
  return { data, accessUntil }
}

export async function* streamTurn(input: TurnRequest, signal: AbortSignal): AsyncGenerator<AgentEvent> {
  const response = await send('POST /agent/turns', input, {}, signal)
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const lines = (buffer + value).split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        if (line.trim()) yield JSON.parse(line)
      }
    }
    if (buffer.trim()) yield JSON.parse(buffer)
  } finally {
    await reader.cancel()
  }
}
