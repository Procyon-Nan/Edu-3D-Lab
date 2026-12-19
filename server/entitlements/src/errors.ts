import type { Id, ProductId } from '@edu/contracts'

export interface ValidationIssue {
  field: string
  message: string
}

export interface EntitlementsErrorDetails {
  code: string
  status: number
  message: string
  field?: string
  errors?: ValidationIssue[]
  currentRevision?: number
  missingProducts?: ProductId[]
  missingCourses?: Id[]
  missingServices?: string[]
}

export class EntitlementsError extends Error {
  readonly code: string
  readonly status: number
  readonly field?: string
  readonly errors?: ValidationIssue[]
  readonly currentRevision?: number
  readonly missingProducts?: ProductId[]
  readonly missingCourses?: Id[]
  readonly missingServices?: string[]

  constructor(details: EntitlementsErrorDetails) {
    super(details.message)
    this.name = 'EntitlementsError'
    this.code = details.code
    this.status = details.status
    if (details.field !== undefined) this.field = details.field
    if (details.errors !== undefined) this.errors = details.errors
    if (details.currentRevision !== undefined) this.currentRevision = details.currentRevision
    if (details.missingProducts !== undefined) this.missingProducts = details.missingProducts
    if (details.missingCourses !== undefined) this.missingCourses = details.missingCourses
    if (details.missingServices !== undefined) this.missingServices = details.missingServices
  }
}

export function validationError(issues: ValidationIssue[]): EntitlementsError {
  const first = issues[0]
  return new EntitlementsError({
    code: 'INVALID_INPUT',
    status: 422,
    message: first.message,
    field: first.field,
    errors: issues,
  })
}

export function forbiddenError(message: string): EntitlementsError {
  return new EntitlementsError({ code: 'FORBIDDEN', status: 403, message })
}

export function unauthenticatedError(): EntitlementsError {
  return new EntitlementsError({
    code: 'UNAUTHENTICATED',
    status: 401,
    message: 'Authenticated session is required',
  })
}
