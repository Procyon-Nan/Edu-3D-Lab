import type { ApiFailure, Id, ProductId } from '@edu/contracts'

export interface ServerErrorDetails {
  field?: string
  errors?: { field: string; message: string }[]
  currentRevision?: number
  missingProducts?: ProductId[]
  missingCourses?: Id[]
  missingServices?: string[]
}

export class ServerError extends Error {
  readonly code: string
  readonly status: number
  readonly field: string | undefined
  readonly errors: { field: string; message: string }[] | undefined
  readonly currentRevision: number | undefined
  readonly missingProducts: ProductId[] | undefined
  readonly missingCourses: Id[] | undefined
  readonly missingServices: string[] | undefined

  constructor(status: number, code: string, message: string, details?: ServerErrorDetails) {
    super(message)
    this.name = 'ServerError'
    this.code = code
    this.status = status
    this.field = details?.field
    this.errors = details?.errors
    this.currentRevision = details?.currentRevision
    this.missingProducts = details?.missingProducts
    this.missingCourses = details?.missingCourses
    this.missingServices = details?.missingServices
  }
}

export function unauthenticated(message = '未登录'): ServerError {
  return new ServerError(401, 'UNAUTHENTICATED', message)
}

export function forbidden(message: string, details?: ServerErrorDetails): ServerError {
  return new ServerError(403, 'FORBIDDEN', message, details)
}

export function missingEntitlement(details?: ServerErrorDetails): ServerError {
  return new ServerError(403, 'MISSING_ENTITLEMENT', '缺少所需授权', details)
}

export function notFound(message: string): ServerError {
  return new ServerError(404, 'NOT_FOUND', message)
}

export function validationError(
  message: string,
  field?: string,
  errors?: { field: string; message: string }[],
): ServerError {
  const details: ServerErrorDetails = {}
  if (field !== undefined) details.field = field
  if (errors !== undefined) details.errors = errors
  return new ServerError(422, 'VALIDATION_ERROR', message, details)
}

export function revisionConflict(currentRevision?: number): ServerError {
  const details: ServerErrorDetails = {}
  if (currentRevision !== undefined) details.currentRevision = currentRevision
  return new ServerError(409, 'REVISION_CONFLICT', '修订版本冲突', details)
}

export function projectSubmitted(): ServerError {
  return new ServerError(409, 'PROJECT_SUBMITTED', '项目已提交并锁定')
}

export function idempotencyConflict(): ServerError {
  return new ServerError(409, 'IDEMPOTENCY_CONFLICT', '同一请求标识对应了不同正文')
}

export function unsupportedSchema(version: unknown): ServerError {
  return new ServerError(422, 'UNSUPPORTED_SCHEMA', `不支持的格式版本: ${String(version)}`)
}

export function toApiFailure(error: ServerError, requestId: Id): ApiFailure {
  const failure: ApiFailure = {
    code: error.code,
    message: error.message,
    requestId,
  }
  if (error.field !== undefined) failure.field = error.field
  if (error.errors !== undefined) failure.errors = error.errors
  if (error.currentRevision !== undefined) failure.currentRevision = error.currentRevision
  if (error.missingProducts !== undefined) failure.missingProducts = error.missingProducts
  if (error.missingCourses !== undefined) failure.missingCourses = error.missingCourses
  if (error.missingServices !== undefined) failure.missingServices = error.missingServices
  return failure
}
