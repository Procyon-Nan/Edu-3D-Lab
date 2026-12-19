/// <reference types="multer" />
import { randomUUID } from 'node:crypto'
import type { ApiFailure, ApiRoutes } from '@edu/contracts'
import type { ApiHandlers, RequestContext } from '@edu/server'
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express'
import { sendFailure, writeFailure } from './errors'
import { API_ROUTES, matchApiRoute, routeSessionScope, type RouteKey } from './routes'
import { readCookie, serializeClearedSessionCookie, serializeSessionCookie, sessionCookieName } from './session'
import { streamNdjson } from './stream'
import type { RequestPayload } from '../validation/input'

interface RequestMeta {
  readonly requestId: string
  readonly startedAt: number
}

const METADATA = new WeakMap<Request, RequestMeta>()

export function ensureRequestMeta(req: Request): RequestMeta {
  const existing = METADATA.get(req)
  if (existing !== undefined) return existing
  const meta: RequestMeta = { requestId: req.get('X-Request-Id') || randomUUID(), startedAt: Date.now() }
  METADATA.set(req, meta)
  return meta
}

export const requestMetadataMiddleware: RequestHandler = (req, res, next) => {
  const meta = ensureRequestMeta(req)
  res.setHeader('X-Request-Id', meta.requestId)
  res.once('finish', () => {
    const elapsed = Date.now() - meta.startedAt
    console.info(`[api] requestId=${meta.requestId} ${req.method} ${req.path} ${res.statusCode} ${elapsed}ms`)
  })
  next()
}

export const jsonParserErrorMiddleware: ErrorRequestHandler = (error, req, res, _next) => {
  const meta = ensureRequestMeta(req)
  res.setHeader('X-Request-Id', meta.requestId)
  sendFailure(res, meta.requestId, error)
}

function readQuery(req: Request): Record<string, unknown> {
  const query: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(req.query as Record<string, unknown>)) {
    if (key === 'limit' && typeof value === 'string' && value !== '') {
      query[key] = Number(value)
    } else {
      query[key] = value
    }
  }
  return query
}

function uploadedFile(req: Request): File | undefined {
  const file = req.file
  if (file === undefined) return undefined
  return new File([new Uint8Array(file.buffer)], file.originalname, { type: file.mimetype })
}

function requestPayload(req: Request): RequestPayload {
  return {
    query: readQuery(req),
    body: req.body as unknown,
    file: uploadedFile(req),
  }
}

interface ResponseState {
  sessionChange: { readonly token: string | null } | undefined
  accessUntilChange: { readonly value: string | null } | undefined
}

function createRequestAbort(req: Request, res: Response): { signal: AbortSignal; dispose(): void } {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort()
    }
  }
  req.once('aborted', abort)
  res.once('close', onClose)
  if (req.aborted || res.destroyed) {
    controller.abort()
  }
  return {
    signal: controller.signal,
    dispose() {
      req.off('aborted', abort)
      res.off('close', onClose)
    },
  }
}

function createRequestContext(
  req: Request,
  requestId: string,
  params: Record<string, string>,
  scope: 'platform' | 'school',
  signal: AbortSignal,
  state: ResponseState,
): RequestContext {
  return {
    requestId,
    token: readCookie(req.headers.cookie, sessionCookieName(scope)),
    params,
    signal,
    setSession(token) {
      state.sessionChange = { token }
    },
    setAccessUntil(iso) {
      state.accessUntilChange = { value: iso }
    },
  }
}

function applyResponseHeaders(
  req: Request,
  res: Response,
  scope: 'platform' | 'school',
  state: ResponseState,
): void {
  if (state.sessionChange !== undefined) {
    const name = sessionCookieName(scope)
    const cookie =
      state.sessionChange.token === null
        ? serializeClearedSessionCookie(name, req.secure)
        : serializeSessionCookie(name, state.sessionChange.token, req.secure)
    res.setHeader('Set-Cookie', cookie)
  }
  if (state.accessUntilChange !== undefined) {
    const value = state.accessUntilChange.value
    if (value === null) {
      res.removeHeader('X-Access-Until')
    } else {
      res.setHeader('X-Access-Until', value)
    }
  }
}

function callHandler<K extends RouteKey>(
  handlers: ApiHandlers,
  key: K,
  context: RequestContext,
  input: ApiRoutes[K]['input'],
): Promise<ApiRoutes[K]['output']> {
  return handlers[key](context, input)
}

function relativeApiPath(req: Request): string {
  const url = req.originalUrl
  const pathname = url.split('?', 1)[0] ?? req.path
  if (pathname === '/api') return '/'
  if (pathname.startsWith('/api/')) return pathname.slice(4)
  return pathname
}

export async function handleApiRequest(
  handlers: ApiHandlers,
  req: Request,
  res: Response,
): Promise<void> {
  const meta = ensureRequestMeta(req)
  const requestId = meta.requestId
  if (!res.getHeader('X-Request-Id')) {
    res.setHeader('X-Request-Id', requestId)
  }

  const pathname = relativeApiPath(req)
  const matched = matchApiRoute(req.method, pathname)
  if (matched === undefined) {
    const failure: ApiFailure = { code: 'NOT_FOUND', message: '接口不存在', requestId }
    writeFailure(res, requestId, 404, failure)
    return
  }

  const key = matched.key
  const spec = API_ROUTES[key]
  const scope = routeSessionScope(key)
  const state: ResponseState = { sessionChange: undefined, accessUntilChange: undefined }
  const abort = createRequestAbort(req, res)
  const context = createRequestContext(req, requestId, matched.params, scope, abort.signal, state)

  try {
    const input = spec.parse(requestPayload(req)) as ApiRoutes[typeof key]['input']
    const output = await callHandler(handlers, key, context, input)
    applyResponseHeaders(req, res, scope, state)
    if (spec.stream === true) {
      await streamNdjson(res, output as AsyncIterable<unknown>, abort.signal, requestId)
      return
    }
    if (spec.status === 204) {
      res.status(204).end()
      return
    }
    res.status(spec.status).json(output)
  } catch (error) {
    if (!res.headersSent) {
      applyResponseHeaders(req, res, scope, state)
    }
    sendFailure(res, requestId, error)
  } finally {
    abort.dispose()
  }
}
