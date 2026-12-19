import type { AssetRef, Id, ProductId } from '@edu/contracts'
import type { CatalogAccessCheck } from './types'

export interface ValidationIssue {
  field: string
  message: string
}

export interface CatalogErrorDetails {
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

export class CatalogError extends Error {
  readonly code: string
  readonly status: number
  readonly field: string | undefined
  readonly errors: ValidationIssue[] | undefined
  readonly currentRevision: number | undefined
  readonly missingProducts: ProductId[] | undefined
  readonly missingCourses: Id[] | undefined
  readonly missingServices: string[] | undefined

  constructor(details: CatalogErrorDetails) {
    super(details.message)
    this.name = 'CatalogError'
    this.code = details.code
    this.status = details.status
    this.field = details.field
    this.errors = details.errors
    this.currentRevision = details.currentRevision
    this.missingProducts = details.missingProducts
    this.missingCourses = details.missingCourses
    this.missingServices = details.missingServices
  }
}

export function unauthenticatedError(message = '需要已认证的会话'): CatalogError {
  return new CatalogError({ status: 401, code: 'UNAUTHENTICATED', message })
}

export function forbiddenError(message: string, details: Omit<CatalogErrorDetails, 'code' | 'status' | 'message'> = {}): CatalogError {
  return new CatalogError({ ...details, status: 403, code: 'FORBIDDEN', message })
}

export function notFoundError(message: string): CatalogError {
  return new CatalogError({ status: 404, code: 'NOT_FOUND', message })
}

export function validationError(
  message: string,
  field?: string,
  errors?: ValidationIssue[],
): CatalogError {
  const details: CatalogErrorDetails = { status: 422, code: 'VALIDATION_ERROR', message }
  if (field !== undefined) details.field = field
  if (errors !== undefined) details.errors = errors
  return new CatalogError(details)
}

export function revisionConflictError(currentRevision?: number): CatalogError {
  const details: CatalogErrorDetails = {
    status: 409,
    code: 'REVISION_CONFLICT',
    message: '修订版本冲突',
  }
  if (currentRevision !== undefined) details.currentRevision = currentRevision
  return new CatalogError(details)
}

export function idempotencyConflictError(message = '同一请求标识对应了不同正文'): CatalogError {
  return new CatalogError({ status: 409, code: 'IDEMPOTENCY_CONFLICT', message })
}

export function assetVersionMissingError(path: readonly string[], reason = '缺失'): CatalogError {
  return new CatalogError({
    status: 422,
    code: 'ASSET_VERSION_MISSING',
    message: `资产版本${reason}: ${path.join(' -> ')}`,
  })
}

export function dependencyCycleError(path: readonly string[]): CatalogError {
  return new CatalogError({
    status: 422,
    code: 'ASSET_DEPENDENCY_CYCLE',
    message: `资产依赖循环引用: ${path.join(' -> ')}`,
  })
}

export function dependencyConflictError(path: readonly string[]): CatalogError {
  return new CatalogError({
    status: 422,
    code: 'ASSET_PATH_CONFLICT',
    message: `资产依赖路径版本冲突: ${path.join(' -> ')}`,
  })
}

export function assetObjectUnreadableError(ref: AssetRef, detail: string): CatalogError {
  return new CatalogError({
    status: 422,
    code: 'ASSET_OBJECT_UNREADABLE',
    message: `资产对象不可读: ${ref.assetId}@${ref.version}: ${detail}`,
  })
}

export function assetContentUnavailableError(ref: AssetRef): CatalogError {
  return new CatalogError({
    status: 422,
    code: 'ASSET_CONTENT_UNAVAILABLE',
    message: `资产版本没有可加载内容或对象存储位置: ${ref.assetId}@${ref.version}`,
  })
}

export function missingEntitlementError(access: CatalogAccessCheck): CatalogError {
  const parts: string[] = []
  if (access.missingProducts.length > 0) parts.push(`产品 ${access.missingProducts.join(', ')}`)
  if (access.missingCourses.length > 0) parts.push(`课程 ${access.missingCourses.join(', ')}`)
  if (access.missingServices.length > 0) parts.push(`服务 ${access.missingServices.join(', ')}`)
  return new CatalogError({
    status: 403,
    code: 'MISSING_ENTITLEMENT',
    message: `缺少所需授权${parts.length > 0 ? `: ${parts.join('；')}` : ''}`,
    missingProducts: [...access.missingProducts],
    missingCourses: [...access.missingCourses],
    missingServices: [...access.missingServices],
  })
}
