import { ContractError, ERROR_CODES } from '@edu/contracts'
import type { Id, ProductId } from '@edu/contracts'
import type { AccessCheck } from './types'

export interface ValidationIssue {
  field: string
  message: string
}

export interface TeachingErrorDetails {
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

export class TeachingError extends Error {
  readonly code: string
  readonly status: number
  readonly field?: string
  readonly errors?: ValidationIssue[]
  readonly currentRevision?: number
  readonly missingProducts?: ProductId[]
  readonly missingCourses?: Id[]
  readonly missingServices?: string[]

  constructor(details: TeachingErrorDetails) {
    super(details.message)
    this.name = 'TeachingError'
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

export function validationError(issues: ValidationIssue[]): TeachingError {
  const first = issues[0]
  return new TeachingError({
    code: 'INVALID_INPUT',
    status: 422,
    message: first.message,
    field: first.field,
    errors: issues,
  })
}

export function validationMessage(field: string, message: string): TeachingError {
  return validationError([{ field, message }])
}

export function forbiddenError(message = '没有权限执行该操作'): TeachingError {
  return new TeachingError({ code: ERROR_CODES.FORBIDDEN, status: 403, message })
}

export function notFoundError(message = '目标不存在'): TeachingError {
  return new TeachingError({ code: 'NOT_FOUND', status: 404, message })
}

export function missingEntitlementError(access: AccessCheck): TeachingError {
  return new TeachingError({
    code: ERROR_CODES.MISSING_ENTITLEMENT,
    status: 403,
    message: '缺少所需授权',
    missingProducts: access.missingProducts,
    missingCourses: access.missingCourses,
    missingServices: access.missingServices,
  })
}

export function revisionConflictError(currentRevision: number): TeachingError {
  return new TeachingError({
    code: ERROR_CODES.REVISION_CONFLICT,
    status: 409,
    message: '修订版本冲突',
    currentRevision,
  })
}

export function idempotencyConflictError(): TeachingError {
  return new TeachingError({
    code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
    status: 409,
    message: '同一请求标识对应了不同正文',
  })
}

export function projectNotSubmittedError(): TeachingError {
  return new TeachingError({
    code: 'PROJECT_NOT_SUBMITTED',
    status: 409,
    message: '项目尚未提交',
  })
}

export function assetVersionMissingError(
  missing: readonly { ref: { assetId: Id; version: string }; field: string; message: string }[],
): TeachingError {
  const listing = missing
    .map((item) => `${item.ref.assetId}@${item.ref.version}`)
    .join(', ')
  const issues = missing.map((item) => ({
    field: item.field,
    message: item.message,
  }))
  return new TeachingError({
    code: ERROR_CODES.ASSET_VERSION_MISSING,
    status: 422,
    message: `缺少已发布的设备定义: ${listing}`,
    field: issues[0].field,
    errors: issues,
  })
}

export function fromContractError(error: ContractError): TeachingError {
  const details: TeachingErrorDetails = {
    code: error.code,
    status: 422,
    message: error.message,
  }
  if (error.field !== undefined) {
    details.field = error.field
    details.errors = [{ field: error.field, message: error.message }]
  }
  return new TeachingError(details)
}

export function withContractValidation<T>(work: () => T): T {
  try {
    return work()
  } catch (error) {
    if (error instanceof ContractError) {
      throw fromContractError(error)
    }
    throw error
  }
}

export async function withAsyncContractValidation<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof ContractError) {
      throw fromContractError(error)
    }
    throw error
  }
}
