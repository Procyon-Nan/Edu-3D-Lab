import type { TeachingDb } from './types'

export async function setTenantContext(db: TeachingDb, tenantId: string): Promise<void> {
  await db.query("SELECT set_config('lab.tenant_id', $1, true)", [tenantId])
}

export function parseJson<T>(value: unknown): T {
  if (typeof value === 'string') {
    return JSON.parse(value) as T
  }
  return value as T
}

export function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

export function toIso(value: Date | string): string {
  return toDate(value).toISOString()
}

export async function queryRows<Row>(
  db: TeachingDb,
  text: string,
  values: unknown[],
): Promise<Row[]> {
  const result = await db.query(text, values)
  return result.rows as Row[]
}
