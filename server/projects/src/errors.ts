import { ContractError, type Id, type ProductId } from '@edu/contracts'
import type { AccessCheck } from './ports'

export interface ValidationIssue {
  field: string
  message: string
}

export interface ProjectsErrorDetails {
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

export class ProjectsError extends Error {
  readonly code: string
  readonly status: number
  readonly field?: string
  readonly errors?: ValidationIssue[]
  readonly currentRevision?: number
  readonly missingProducts?: ProductId[]
  readonly missingCourses?: Id[]
  readonly missingServices?: string[]

  constructor(details: ProjectsErrorDetails) {
    super(details.message)
    this.name = 'ProjectsError'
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

export function validationError(message: string, field?: string): ProjectsError {
  const details: ProjectsErrorDetails = {
    code: 'INVALID_INPUT',
    status: 422,
    message,
  }
  if (field !== undefined) details.field = field
  return new ProjectsError(details)
}

export function forbiddenError(message: string): ProjectsError {
  return new ProjectsError({ code: 'FORBIDDEN', status: 403, message })
}

export function notFoundError(message: string): ProjectsError {
  return new ProjectsError({ code: 'NOT_FOUND', status: 404, message })
}

export function missingEntitlementError(access: AccessCheck): ProjectsError {
  const details: ProjectsErrorDetails = {
    code: 'MISSING_ENTITLEMENT',
    status: 403,
    message: '缺少所需授权',
    missingProducts: [...access.missingProducts],
    missingCourses: [...access.missingCourses],
    missingServices: [...access.missingServices],
  }
  return new ProjectsError(details)
}

export function revisionConflictError(currentRevision?: number): ProjectsError {
  const details: ProjectsErrorDetails = {
    code: 'REVISION_CONFLICT',
    status: 409,
    message: '修订版本冲突',
  }
  if (currentRevision !== undefined) details.currentRevision = currentRevision
  return new ProjectsError(details)
}

export function projectSubmittedError(): ProjectsError {
  return new ProjectsError({
    code: 'PROJECT_SUBMITTED',
    status: 409,
    message: '项目已提交并锁定',
  })
}

export function idempotencyConflictError(): ProjectsError {
  return new ProjectsError({
    code: 'IDEMPOTENCY_CONFLICT',
    status: 409,
    message: '同一请求标识对应了不同正文',
  })
}

export function assetVersionMissingError(
  refs: readonly { assetId: Id; version: string }[],
  field?: string,
): ProjectsError {
  const listing = refs.map((ref) => `${ref.assetId}@${ref.version}`).join(', ')
  const details: ProjectsErrorDetails = {
    code: 'ASSET_VERSION_MISSING',
    status: 422,
    message: `缺少已锁定资产版本: ${listing}`,
  }
  if (field !== undefined) details.field = field
  return new ProjectsError(details)
}

export function mapContractError(error: unknown): never {
  if (error instanceof ContractError) {
    const details: ProjectsErrorDetails = {
      code: error.code,
      status: 422,
      message: error.message,
    }
    if (error.field !== undefined) details.field = error.field
    throw new ProjectsError(details)
  }
  throw error
}

export async function withContractErrors<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    mapContractError(error)
  }
}
