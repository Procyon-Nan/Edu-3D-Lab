import type { Id } from '@edu/contracts'
import type { ProjectsDb } from './types'

export function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

export function toIso(value: Date | string): string {
  return toDate(value).toISOString()
}

export function parseJson(value: unknown): unknown {
  if (typeof value === 'string') {
    return JSON.parse(value)
  }
  return value
}

export async function setTenantContext(db: ProjectsDb, tenantId: Id): Promise<void> {
  await db.query("SELECT set_config('lab.tenant_id', $1, true)", [tenantId])
}

export async function queryRows<Row>(
  db: ProjectsDb,
  text: string,
  params: unknown[] = [],
): Promise<Row[]> {
  const result = await db.query(text, params)
  return result.rows as Row[]
}
