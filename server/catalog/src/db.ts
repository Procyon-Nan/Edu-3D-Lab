import type { PageQuery } from '@edu/contracts'
import { validationError } from './errors'
import type { CatalogQueryable } from './types'

export async function setTenantContext(db: CatalogQueryable, tenantId: string): Promise<void> {
  await db.query("SELECT set_config('lab.tenant_id', $1, true)", [tenantId])
}

export function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

export function parseJson<T>(value: unknown): T {
  if (typeof value === 'string') {
    return JSON.parse(value) as T
  }
  return value as T
}

export interface NormalizedPageQuery {
  readonly limit: number
  readonly cursor?: string
}

export function normalizePageQuery(page?: PageQuery, defaultLimit = 50): NormalizedPageQuery {
  const limit = page?.limit ?? defaultLimit
  if (!Number.isInteger(limit) || limit < 1) {
    throw validationError('limit 必须为正整数', 'limit')
  }
  if (page?.cursor === undefined) return { limit }
  if (typeof page.cursor !== 'string' || page.cursor.length === 0) {
    throw validationError('cursor 必须为非空字符串', 'cursor')
  }
  return { limit, cursor: page.cursor }
}

export function encodeCursor(values: readonly string[]): string {
  return Buffer.from(JSON.stringify(values), 'utf8').toString('base64url')
}

export function decodeCursor(
  cursor: string | undefined,
  field: string,
): string[] | undefined {
  if (cursor === undefined) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw validationError('cursor 无法解析', field)
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length === 0 ||
    parsed.some((item) => typeof item !== 'string')
  ) {
    throw validationError('cursor 无法解析', field)
  }
  return parsed as string[]
}
