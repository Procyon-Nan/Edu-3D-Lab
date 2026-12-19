import type { EntitlementSet, Id, ProductId } from '@edu/contracts'
import { toDate } from './db'
import type { EntitlementsDb, AccessResult } from './types'

export interface AccessInterval {
  kind: 'product' | 'course' | 'service'
  resourceId: string
  validFrom: Date
  validUntil: Date
}

interface IntervalRow {
  kind: 'product' | 'course' | 'service'
  resource_id: string
  valid_from: Date | string
  valid_until: Date | string
}

export async function loadAccessIntervals(
  db: EntitlementsDb,
  tenantId: string,
  requirements: EntitlementSet,
  now: Date,
): Promise<AccessInterval[]> {
  const products = [...new Set(requirements.products)]
  const courses = [...new Set(requirements.courses)]
  const services = [...new Set(requirements.services)]
  if (products.length === 0 && courses.length === 0 && services.length === 0) {
    return []
  }
  const result = await db.query(
    `SELECT e.kind, e.resource_id, s.valid_from, s.valid_until
     FROM lab_entitlement e
     JOIN lab_grant_source s
       ON s.tenant_id = e.tenant_id AND s.grant_id = e.grant_id
     WHERE e.tenant_id = $1
       AND s.valid_until > $2::timestamptz
       AND (
         (e.kind = 'product' AND e.resource_id = ANY($3::text[]))
         OR (e.kind = 'course' AND e.resource_id = ANY($4::text[]))
         OR (e.kind = 'service' AND e.resource_id = ANY($5::text[]))
       )
     ORDER BY e.kind, e.resource_id, s.valid_from, s.valid_until`,
    [tenantId, now.toISOString(), products, courses, services],
  )
  const rows = result.rows as unknown as IntervalRow[]
  return rows.map((row) => ({
    kind: row.kind,
    resourceId: row.resource_id,
    validFrom: toDate(row.valid_from),
    validUntil: toDate(row.valid_until),
  }))
}

function intervalKey(kind: AccessInterval['kind'], resourceId: string): string {
  return `${kind}:${resourceId}`
}

function continuousCoverageEnd(intervals: readonly AccessInterval[], nowMs: number): number | null {
  const sorted = [...intervals].sort(
    (left, right) =>
      left.validFrom.getTime() - right.validFrom.getTime() ||
      left.validUntil.getTime() - right.validUntil.getTime(),
  )
  let end: number | null = null
  for (const interval of sorted) {
    const startMs = interval.validFrom.getTime()
    const endMs = interval.validUntil.getTime()
    if (endMs <= nowMs) {
      continue
    }
    if (end === null) {
      if (startMs <= nowMs && nowMs < endMs) {
        end = endMs
      }
      continue
    }
    if (startMs <= end) {
      if (endMs > end) {
        end = endMs
      }
      continue
    }
    break
  }
  return end
}

export function computeAccess(
  requirements: EntitlementSet,
  intervals: readonly AccessInterval[],
  now: Date,
): AccessResult {
  const requiredProducts = [...new Set(requirements.products)]
  const requiredCourses = [...new Set(requirements.courses)]
  const requiredServices = [...new Set(requirements.services)]
  const nowMs = now.getTime()

  const groups = new Map<string, AccessInterval[]>()
  for (const interval of intervals) {
    const key = intervalKey(interval.kind, interval.resourceId)
    const list = groups.get(key)
    if (list === undefined) {
      groups.set(key, [interval])
    } else {
      list.push(interval)
    }
  }

  const missingProducts: ProductId[] = []
  const missingCourses: Id[] = []
  const missingServices: string[] = []
  let earliestEnd: number | null = null

  for (const productId of requiredProducts) {
    const end = continuousCoverageEnd(groups.get(intervalKey('product', productId)) ?? [], nowMs)
    if (end === null) {
      missingProducts.push(productId)
    } else {
      earliestEnd = earliestEnd === null ? end : Math.min(earliestEnd, end)
    }
  }
  for (const courseId of requiredCourses) {
    const end = continuousCoverageEnd(groups.get(intervalKey('course', courseId)) ?? [], nowMs)
    if (end === null) {
      missingCourses.push(courseId)
    } else {
      earliestEnd = earliestEnd === null ? end : Math.min(earliestEnd, end)
    }
  }
  for (const serviceId of requiredServices) {
    const end = continuousCoverageEnd(groups.get(intervalKey('service', serviceId)) ?? [], nowMs)
    if (end === null) {
      missingServices.push(serviceId)
    } else {
      earliestEnd = earliestEnd === null ? end : Math.min(earliestEnd, end)
    }
  }

  const allowed = missingProducts.length === 0 && missingCourses.length === 0 && missingServices.length === 0
  let accessUntil: string | null = null
  if (allowed && earliestEnd !== null) {
    accessUntil = new Date(earliestEnd).toISOString()
  }

  return {
    allowed,
    accessUntil,
    missingProducts,
    missingCourses,
    missingServices,
  }
}
