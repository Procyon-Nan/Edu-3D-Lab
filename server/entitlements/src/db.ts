import type { EntitlementsDb } from './types'

export async function setTenantContext(db: EntitlementsDb, tenantId: string): Promise<void> {
  await db.query("SELECT set_config('lab.tenant_id', $1, true)", [tenantId])
}

export async function resolveNow(db: EntitlementsDb, clock?: () => Date): Promise<Date> {
  if (clock !== undefined) {
    return clock()
  }
  const result = await db.query('SELECT now() AS now')
  const row = result.rows[0] as { now: Date | string }
  return toDate(row.now)
}

export function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

export function toIso(value: Date | string): string {
  return toDate(value).toISOString()
}

export function parseJson<T>(value: unknown): T {
  if (typeof value === 'string') {
    return JSON.parse(value) as T
  }
  return value as T
}
