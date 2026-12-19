import type { Id, ProductId } from './project'

export const ERROR_CODES = {
  REVISION_CONFLICT: 'REVISION_CONFLICT',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  PROJECT_SUBMITTED: 'PROJECT_SUBMITTED',
  FORBIDDEN: 'FORBIDDEN',
  MISSING_ENTITLEMENT: 'MISSING_ENTITLEMENT',
  ASSET_VERSION_MISSING: 'ASSET_VERSION_MISSING',
  UNSUPPORTED_SCHEMA: 'UNSUPPORTED_SCHEMA',
} as const

export type ApiErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES]

export type ContractErrorCode =
  | 'INVALID_INPUT'
  | 'UNSUPPORTED_MESSAGE'
  | 'INVALID_ASSEMBLY'
  | typeof ERROR_CODES.UNSUPPORTED_SCHEMA
  | typeof ERROR_CODES.ASSET_VERSION_MISSING

export class ContractError extends Error {
  readonly code: ContractErrorCode
  readonly field: string | undefined

  constructor(code: ContractErrorCode, message: string, field?: string) {
    super(field ? `${field}: ${message}` : message)
    this.name = 'ContractError'
    this.code = code
    this.field = field
  }
}

export type ApiFailure = {
  code: string
  message: string
  requestId: Id
  field?: string
  errors?: { field: string; message: string }[]
  currentRevision?: number
  missingProducts?: ProductId[]
  missingCourses?: Id[]
  missingServices?: string[]
}
