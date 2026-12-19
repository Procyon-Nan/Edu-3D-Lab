import type { Id, ProductId } from '@edu/contracts'

export interface AiErrorIssue {
  field: string
  message: string
}

export class AiError extends Error {
  readonly code: string
  readonly status: number
  readonly field: string | undefined
  readonly errors: AiErrorIssue[] | undefined
  readonly currentRevision: number | undefined
  readonly missingProducts: ProductId[] | undefined
  readonly missingCourses: Id[] | undefined
  readonly missingServices: string[] | undefined

  constructor(
    status: number,
    code: string,
    message: string,
    details?: {
      field?: string
      errors?: AiErrorIssue[]
      currentRevision?: number
      missingProducts?: ProductId[]
      missingCourses?: Id[]
      missingServices?: string[]
    },
  ) {
    super(message)
    this.name = 'AiError'
    this.status = status
    this.code = code
    if (details?.field !== undefined) this.field = details.field
    if (details?.errors !== undefined) this.errors = details.errors
    if (details?.currentRevision !== undefined) this.currentRevision = details.currentRevision
    if (details?.missingProducts !== undefined) this.missingProducts = details.missingProducts
    if (details?.missingCourses !== undefined) this.missingCourses = details.missingCourses
    if (details?.missingServices !== undefined) this.missingServices = details.missingServices
  }
}

export function unauthenticatedError(message = '未登录'): AiError {
  return new AiError(401, 'UNAUTHENTICATED', message)
}

export function forbiddenError(message: string): AiError {
  return new AiError(403, 'FORBIDDEN', message)
}

export function missingEntitlementError(details: {
  missingProducts: ProductId[]
  missingCourses: Id[]
  missingServices: string[]
}): AiError {
  return new AiError(403, 'MISSING_ENTITLEMENT', '缺少所需授权', details)
}

export function notFoundError(message: string): AiError {
  return new AiError(404, 'NOT_FOUND', message)
}

export function validationError(
  message: string,
  field?: string,
  errors?: AiErrorIssue[],
): AiError {
  const details: { field?: string; errors?: AiErrorIssue[] } = {}
  if (field !== undefined) details.field = field
  if (errors !== undefined) details.errors = errors
  return new AiError(422, 'VALIDATION_ERROR', message, details)
}

export function revisionConflictError(currentRevision?: number): AiError {
  const details: { currentRevision?: number } = {}
  if (currentRevision !== undefined) details.currentRevision = currentRevision
  return new AiError(409, 'REVISION_CONFLICT', '修订版本冲突', details)
}

export function idempotencyConflictError(): AiError {
  return new AiError(409, 'IDEMPOTENCY_CONFLICT', '同一请求标识对应了不同正文')
}

export function conflictError(code: string, message: string): AiError {
  return new AiError(409, code, message)
}
