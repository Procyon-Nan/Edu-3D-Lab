import type { EntitlementSet } from '@edu/contracts'
import { parseJson, toDate } from '../db'
import type { EntitlementsDb } from '../types'

export type GrantItemKind = 'product' | 'course' | 'service' | 'bundle'

export interface GrantSourceRecord {
  tenantId: string
  grantId: string
  requestId: string
  itemKind: GrantItemKind
  itemId: string
  validFrom: Date
  validUntil: Date
  revision: number
  platformAccountId: string
  rights: EntitlementSet
  contractRef: string
}

export interface GrantRequestRecord {
  contractRef: string
  requestBody: unknown
  firstResult: unknown
}

interface GrantSourceRow {
  tenant_id: string
  grant_id: string
  request_id: string
  item_kind: GrantItemKind
  item_id: string
  valid_from: Date | string
  valid_until: Date | string
  revision: number
  platform_account_id: string
  rights: unknown
  contract_ref: string
}

interface GrantRequestRow {
  contract_ref: string
  request_body: unknown
  first_result: unknown
}

interface RevisionRow {
  revision: number
}

function parseRights(value: unknown): EntitlementSet {
  const rights = parseJson<EntitlementSet>(value)
  return {
    products: [...rights.products],
    courses: [...rights.courses],
    services: [...rights.services],
  }
}

function mapGrantSourceRow(row: GrantSourceRow): GrantSourceRecord {
  return {
    tenantId: row.tenant_id,
    grantId: row.grant_id,
    requestId: row.request_id,
    itemKind: row.item_kind,
    itemId: row.item_id,
    validFrom: toDate(row.valid_from),
    validUntil: toDate(row.valid_until),
    revision: row.revision,
    platformAccountId: row.platform_account_id,
    rights: parseRights(row.rights),
    contractRef: row.contract_ref,
  }
}

const SELECT_GRANT_COLUMNS = `
  SELECT s.tenant_id, s.grant_id, s.request_id, s.item_kind, s.item_id,
         s.valid_from, s.valid_until, s.revision, s.platform_account_id,
         s.rights, r.contract_ref
  FROM lab_grant_source s
  JOIN lab_grant_request r
    ON r.tenant_id = s.tenant_id AND r.request_id = s.request_id
`

export async function findGrantRequest(
  db: EntitlementsDb,
  tenantId: string,
  requestId: string,
): Promise<GrantRequestRecord | null> {
  const result = await db.query(
    `SELECT contract_ref, request_body, first_result
     FROM lab_grant_request
     WHERE tenant_id = $1 AND request_id = $2`,
    [tenantId, requestId],
  )
  const rows = result.rows as unknown as GrantRequestRow[]
  if (rows.length === 0) {
    return null
  }
  const row = rows[0]
  return {
    contractRef: row.contract_ref,
    requestBody: parseJson<unknown>(row.request_body),
    firstResult: parseJson<unknown>(row.first_result),
  }
}

export async function insertGrantRequest(
  db: EntitlementsDb,
  tenantId: string,
  requestId: string,
  contractRef: string,
  requestBody: unknown,
  firstResult: unknown,
): Promise<boolean> {
  const result = await db.query(
    `INSERT INTO lab_grant_request (
       tenant_id, request_id, contract_ref, request_body, first_result
     ) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
     ON CONFLICT (tenant_id, request_id) DO NOTHING
     RETURNING request_id`,
    [tenantId, requestId, contractRef, JSON.stringify(requestBody), JSON.stringify(firstResult)],
  )
  return result.rows.length > 0
}

export async function insertGrantSource(
  db: EntitlementsDb,
  source: GrantSourceRecord,
): Promise<void> {
  await db.query(
    `INSERT INTO lab_grant_source (
       tenant_id, grant_id, request_id, item_kind, item_id,
       valid_from, valid_until, revision, platform_account_id, rights
     ) VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz, $8, $9, $10::jsonb)`,
    [
      source.tenantId,
      source.grantId,
      source.requestId,
      source.itemKind,
      source.itemId,
      source.validFrom.toISOString(),
      source.validUntil.toISOString(),
      source.revision,
      source.platformAccountId,
      JSON.stringify(source.rights),
    ],
  )
  for (const productId of source.rights.products) {
    await insertEntitlement(db, source.tenantId, source.grantId, 'product', productId)
  }
  for (const courseId of source.rights.courses) {
    await insertEntitlement(db, source.tenantId, source.grantId, 'course', courseId)
  }
  for (const serviceId of source.rights.services) {
    await insertEntitlement(db, source.tenantId, source.grantId, 'service', serviceId)
  }
}

async function insertEntitlement(
  db: EntitlementsDb,
  tenantId: string,
  grantId: string,
  kind: 'product' | 'course' | 'service',
  resourceId: string,
): Promise<void> {
  await db.query(
    `INSERT INTO lab_entitlement (tenant_id, grant_id, kind, resource_id)
     VALUES ($1, $2, $3, $4)`,
    [tenantId, grantId, kind, resourceId],
  )
}

export async function loadGrantRecords(
  db: EntitlementsDb,
  tenantId: string,
  grantIds: readonly string[],
): Promise<GrantSourceRecord[]> {
  if (grantIds.length === 0) {
    return []
  }
  const result = await db.query(
    `${SELECT_GRANT_COLUMNS}
     WHERE s.tenant_id = $1 AND s.grant_id = ANY($2::text[])
     ORDER BY s.grant_id`,
    [tenantId, [...grantIds]],
  )
  const rows = result.rows as unknown as GrantSourceRow[]
  return rows.map(mapGrantSourceRow)
}

export async function loadAllGrantRecords(
  db: EntitlementsDb,
  tenantId: string,
): Promise<GrantSourceRecord[]> {
  const result = await db.query(
    `${SELECT_GRANT_COLUMNS}
     WHERE s.tenant_id = $1
     ORDER BY s.grant_id`,
    [tenantId],
  )
  const rows = result.rows as unknown as GrantSourceRow[]
  return rows.map(mapGrantSourceRow)
}

export async function listGrantIdsPage(
  db: EntitlementsDb,
  tenantId: string,
  cursor: string | undefined,
  limitPlusOne: number,
): Promise<string[]> {
  const result = await db.query(
    `SELECT grant_id
     FROM lab_grant_source
     WHERE tenant_id = $1
       AND ($2::text IS NULL OR grant_id > $2)
     ORDER BY grant_id
     LIMIT $3`,
    [tenantId, cursor ?? null, limitPlusOne],
  )
  const rows = result.rows as unknown as { grant_id: string }[]
  return rows.map((row) => row.grant_id)
}

export async function updateGrantSourcePeriod(
  db: EntitlementsDb,
  tenantId: string,
  grantId: string,
  expectedRevision: number,
  validFrom: Date,
  validUntil: Date,
  platformAccountId: string,
): Promise<boolean> {
  const result = await db.query(
    `UPDATE lab_grant_source
     SET valid_from = $4::timestamptz,
         valid_until = $5::timestamptz,
         revision = revision + 1,
         platform_account_id = $6,
         updated_at = now()
     WHERE tenant_id = $1 AND grant_id = $2 AND revision = $3
     RETURNING grant_id`,
    [
      tenantId,
      grantId,
      expectedRevision,
      validFrom.toISOString(),
      validUntil.toISOString(),
      platformAccountId,
    ],
  )
  return result.rows.length > 0
}

export async function readGrantRevision(
  db: EntitlementsDb,
  tenantId: string,
  grantId: string,
): Promise<number | null> {
  const result = await db.query(
    `SELECT revision
     FROM lab_grant_source
     WHERE tenant_id = $1 AND grant_id = $2`,
    [tenantId, grantId],
  )
  const rows = result.rows as unknown as RevisionRow[]
  if (rows.length === 0) {
    return null
  }
  return rows[0].revision
}

export interface EffectiveRow {
  kind: 'product' | 'course' | 'service'
  resource_id: string
}

export async function selectActiveEntitlements(
  db: EntitlementsDb,
  tenantId: string,
  now: Date,
): Promise<EffectiveRow[]> {
  const result = await db.query(
    `SELECT DISTINCT e.kind, e.resource_id
     FROM lab_entitlement e
     JOIN lab_grant_source s
       ON s.tenant_id = e.tenant_id AND s.grant_id = e.grant_id
     WHERE e.tenant_id = $1
       AND s.valid_from <= $2::timestamptz
       AND $2::timestamptz < s.valid_until`,
    [tenantId, now.toISOString()],
  )
  return result.rows as unknown as EffectiveRow[]
}
