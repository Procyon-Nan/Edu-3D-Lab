import { randomUUID } from 'node:crypto'
import type {
  EntitlementSet,
  GrantItem,
  GrantPeriodWrite,
  GrantRequest,
  GrantView,
  Id,
  Page,
  PageQuery,
  PlatformGrantView,
  ProductId,
  SchoolEntitlements,
} from '@edu/contracts'
import { computeAccess, loadAccessIntervals } from './access'
import { DEFAULT_CATALOG, normalizeEntitlementSet, resolveGrantItem } from './bundles'
import type { EntitlementsCatalog } from './bundles'
import { resolveNow, setTenantContext } from './db'
import { EntitlementsError, forbiddenError, unauthenticatedError, validationError } from './errors'
import type { ValidationIssue } from './errors'
import {
  findGrantRequest,
  insertGrantRequest,
  insertGrantSource,
  listGrantIdsPage,
  loadAllGrantRecords,
  loadGrantRecords,
  readGrantRevision,
  selectActiveEntitlements,
  updateGrantSourcePeriod,
} from './grants/store'
import type { GrantSourceRecord } from './grants/store'
import type { AccessResult, ActorContext, EntitlementsDb, PlatformActorContext } from './types'

export interface EntitlementsOptions {
  clock?: () => Date
  catalog?: EntitlementsCatalog
}

export interface PlatformEntitlements {
  listGrants(tenantId: Id, page?: PageQuery): Promise<Page<PlatformGrantView>>
  openGrants(tenantId: Id, request: GrantRequest): Promise<PlatformGrantView[]>
  updateGrantPeriod(tenantId: Id, grantId: Id, write: GrantPeriodWrite): Promise<PlatformGrantView>
}

export interface SchoolActorEntitlements {
  getSchoolEntitlements(): Promise<SchoolEntitlements>
  getEffectiveEntitlements(): Promise<EntitlementSet>
  checkAccess(requirements: EntitlementSet): Promise<AccessResult>
}

interface ParsedGrantLine {
  item: GrantItem
  validFrom: Date
  validUntil: Date
}

interface ParsedGrantRequest {
  requestId: Id
  contractRef: string
  lines: ParsedGrantLine[]
}

interface CanonicalGrantLine {
  item: GrantItem
  validFrom: string
  validUntil: string
}

interface CanonicalGrantRequest {
  requestId: Id
  contractRef: string
  lines: CanonicalGrantLine[]
}

const TIMESTAMP_WITH_ZONE = /(?:Z|[+-]\d{2}:\d{2})$/

function parseTimestamp(value: string, field: string): Date {
  if (!TIMESTAMP_WITH_ZONE.test(value)) {
    throw validationError([
      { field, message: `${field} must be an ISO 8601 timestamp with timezone` },
    ])
  }
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) {
    throw validationError([{ field, message: `${field} is not a valid timestamp` }])
  }
  return new Date(ms)
}

function cloneGrantItem(item: GrantItem): GrantItem {
  switch (item.kind) {
    case 'product':
      return { kind: 'product', id: item.id }
    case 'course':
      return { kind: 'course', id: item.id }
    case 'service':
      return { kind: 'service', id: item.id }
    case 'bundle':
      return { kind: 'bundle', id: item.id }
  }
}

function parseGrantRequest(request: GrantRequest): ParsedGrantRequest {
  const lines: ParsedGrantLine[] = []
  request.lines.forEach((line, index) => {
    const validFrom = parseTimestamp(line.validFrom, `lines[${index}].validFrom`)
    const validUntil = parseTimestamp(line.validUntil, `lines[${index}].validUntil`)
    lines.push({ item: cloneGrantItem(line.item), validFrom, validUntil })
  })
  return {
    requestId: request.requestId,
    contractRef: request.contractRef,
    lines,
  }
}

function toCanonicalRequest(parsed: ParsedGrantRequest): CanonicalGrantRequest {
  return {
    requestId: parsed.requestId,
    contractRef: parsed.contractRef,
    lines: parsed.lines.map((line) => ({
      item: cloneGrantItem(line.item),
      validFrom: line.validFrom.toISOString(),
      validUntil: line.validUntil.toISOString(),
    })),
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => {
      if (left === right) return 0
      return left < right ? -1 : 1
    })
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function toGrantItem(record: GrantSourceRecord): GrantItem {
  switch (record.itemKind) {
    case 'product':
      return { kind: 'product', id: record.itemId as ProductId }
    case 'course':
      return { kind: 'course', id: record.itemId }
    case 'service':
      return { kind: 'service', id: record.itemId }
    case 'bundle':
      return { kind: 'bundle', id: record.itemId }
  }
}

function toGrantView(record: GrantSourceRecord): GrantView {
  return {
    grantId: record.grantId,
    revision: record.revision,
    item: toGrantItem(record),
    validFrom: record.validFrom.toISOString(),
    validUntil: record.validUntil.toISOString(),
    rights: {
      products: [...record.rights.products],
      courses: [...record.rights.courses],
      services: [...record.rights.services],
    },
  }
}

function toPlatformGrantView(record: GrantSourceRecord): PlatformGrantView {
  return {
    ...toGrantView(record),
    contractRef: record.contractRef,
    platformAccountId: record.platformAccountId,
  }
}

export class EntitlementsService {
  private readonly db: EntitlementsDb
  private readonly catalog: EntitlementsCatalog
  private readonly clock?: () => Date

  constructor(db: EntitlementsDb, options: EntitlementsOptions = {}) {
    this.db = db
    this.catalog = options.catalog ?? DEFAULT_CATALOG
    if (options.clock !== undefined) {
      this.clock = options.clock
    }
  }

  private async preparePlatform(actor: PlatformActorContext, tenantId: Id): Promise<void> {
    if (!actor) {
      throw unauthenticatedError()
    }
    if (!actor.roles.includes('operations')) {
      throw forbiddenError('Operations role is required')
    }
    await setTenantContext(this.db, tenantId)
  }

  private async prepareSchool(actor: ActorContext): Promise<void> {
    if (!actor) {
      throw unauthenticatedError()
    }
    await setTenantContext(this.db, actor.tenantId)
  }

  private async prepareSchoolAdmin(actor: ActorContext): Promise<void> {
    if (!actor) {
      throw unauthenticatedError()
    }
    if (!actor.roles.includes('school-admin')) {
      throw forbiddenError('School administrator role is required')
    }
    await setTenantContext(this.db, actor.tenantId)
  }

  private resolveNow(): Promise<Date> {
    return resolveNow(this.db, this.clock)
  }

  private async loadEffectiveEntitlements(tenantId: Id, now: Date): Promise<EntitlementSet> {
    const rows = await selectActiveEntitlements(this.db, tenantId, now)
    const products: ProductId[] = []
    const courses: Id[] = []
    const services: string[] = []
    for (const row of rows) {
      if (row.kind === 'product') {
        products.push(row.resource_id as ProductId)
      } else if (row.kind === 'course') {
        courses.push(row.resource_id)
      } else {
        services.push(row.resource_id)
      }
    }
    return normalizeEntitlementSet({ products, courses, services })
  }

  async listGrants(
    actor: PlatformActorContext,
    tenantId: Id,
    page: PageQuery = {},
  ): Promise<Page<PlatformGrantView>> {
    await this.preparePlatform(actor, tenantId)
    const limit = page.limit ?? 50
    if (!Number.isInteger(limit) || limit < 1) {
      throw validationError([{ field: 'limit', message: 'limit must be a positive integer' }])
    }
    const ids = await listGrantIdsPage(this.db, tenantId, page.cursor, limit + 1)
    const hasMore = ids.length > limit
    const pageIds = hasMore ? ids.slice(0, limit) : ids
    const records = await loadGrantRecords(this.db, tenantId, pageIds)
    const result: Page<PlatformGrantView> = {
      items: records.map(toPlatformGrantView),
    }
    if (hasMore && pageIds.length > 0) {
      result.nextCursor = pageIds[pageIds.length - 1]
    }
    return result
  }

  async openGrants(
    actor: PlatformActorContext,
    tenantId: Id,
    request: GrantRequest,
  ): Promise<PlatformGrantView[]> {
    await this.preparePlatform(actor, tenantId)
    const existing = await findGrantRequest(this.db, tenantId, request.requestId)
    const parsed = parseGrantRequest(request)
    const canonical = toCanonicalRequest(parsed)

    if (existing !== null) {
      if (stableJson(existing.requestBody) !== stableJson(canonical)) {
        throw new EntitlementsError({
          code: 'IDEMPOTENCY_CONFLICT',
          status: 409,
          message: 'Grant request ID already used with a different body',
        })
      }
      return existing.firstResult as PlatformGrantView[]
    }

    const issues: ValidationIssue[] = []
    if (parsed.lines.length === 0) {
      issues.push({ field: 'lines', message: 'At least one grant line is required' })
    }
    const prepared: Array<{ line: ParsedGrantLine; rights: EntitlementSet }> = []
    parsed.lines.forEach((line, index) => {
      if (line.validUntil.getTime() <= line.validFrom.getTime()) {
        issues.push({
          field: `lines[${index}].validUntil`,
          message: 'validUntil must be later than validFrom',
        })
      }
      const rights = resolveGrantItem(line.item, this.catalog)
      if (rights === null) {
        issues.push({
          field: `lines[${index}].item`,
          message: `Unknown grant item: ${line.item.kind}:${line.item.id}`,
        })
      } else {
        prepared.push({ line, rights })
      }
    })
    if (issues.length > 0) {
      throw validationError(issues)
    }

    const sources: GrantSourceRecord[] = prepared.map(({ line, rights }) => ({
      tenantId,
      grantId: randomUUID(),
      requestId: request.requestId,
      itemKind: line.item.kind,
      itemId: line.item.id,
      validFrom: line.validFrom,
      validUntil: line.validUntil,
      revision: 1,
      platformAccountId: actor.platformAccountId,
      rights,
      contractRef: request.contractRef,
    }))
    const firstResult = sources.map(toPlatformGrantView)

    const inserted = await insertGrantRequest(
      this.db,
      tenantId,
      request.requestId,
      request.contractRef,
      canonical,
      firstResult,
    )
    if (!inserted) {
      const raced = await findGrantRequest(this.db, tenantId, request.requestId)
      if (raced === null || stableJson(raced.requestBody) !== stableJson(canonical)) {
        throw new EntitlementsError({
          code: 'IDEMPOTENCY_CONFLICT',
          status: 409,
          message: 'Grant request ID already used with a different body',
        })
      }
      return raced.firstResult as PlatformGrantView[]
    }

    for (const source of sources) {
      await insertGrantSource(this.db, source)
    }
    return firstResult
  }

  async updateGrantPeriod(
    actor: PlatformActorContext,
    tenantId: Id,
    grantId: Id,
    write: GrantPeriodWrite,
  ): Promise<PlatformGrantView> {
    await this.preparePlatform(actor, tenantId)
    const validFrom = parseTimestamp(write.validFrom, 'validFrom')
    const validUntil = parseTimestamp(write.validUntil, 'validUntil')
    if (!Number.isInteger(write.expectedRevision) || write.expectedRevision < 0) {
      throw validationError([
        { field: 'expectedRevision', message: 'expectedRevision must be a non-negative integer' },
      ])
    }
    if (validUntil.getTime() <= validFrom.getTime()) {
      throw validationError([
        { field: 'validUntil', message: 'validUntil must be later than validFrom' },
      ])
    }
    const updated = await updateGrantSourcePeriod(
      this.db,
      tenantId,
      grantId,
      write.expectedRevision,
      validFrom,
      validUntil,
      actor.platformAccountId,
    )
    if (!updated) {
      const currentRevision = await readGrantRevision(this.db, tenantId, grantId)
      if (currentRevision === null) {
        throw new EntitlementsError({
          code: 'NOT_FOUND',
          status: 404,
          message: 'Grant source not found',
        })
      }
      throw new EntitlementsError({
        code: 'REVISION_CONFLICT',
        status: 409,
        message: 'Grant source revision conflict',
        currentRevision,
      })
    }
    const records = await loadGrantRecords(this.db, tenantId, [grantId])
    return toPlatformGrantView(records[0])
  }

  async getSchoolEntitlements(actor: ActorContext): Promise<SchoolEntitlements> {
    await this.prepareSchoolAdmin(actor)
    const now = await this.resolveNow()
    const records = await loadAllGrantRecords(this.db, actor.tenantId)
    const effective = await this.loadEffectiveEntitlements(actor.tenantId, now)
    return {
      effective,
      sources: records.map(toGrantView),
    }
  }

  async getEffectiveEntitlements(actor: ActorContext): Promise<EntitlementSet> {
    await this.prepareSchool(actor)
    const now = await this.resolveNow()
    return this.loadEffectiveEntitlements(actor.tenantId, now)
  }

  async checkAccess(actor: ActorContext, requirements: EntitlementSet): Promise<AccessResult> {
    await this.prepareSchool(actor)
    const now = await this.resolveNow()
    const intervals = await loadAccessIntervals(this.db, actor.tenantId, requirements, now)
    return computeAccess(requirements, intervals, now)
  }
}

export function createEntitlements(
  db: EntitlementsDb,
  actor: PlatformActorContext,
  options?: EntitlementsOptions,
): PlatformEntitlements
export function createEntitlements(
  db: EntitlementsDb,
  actor: ActorContext,
  options?: EntitlementsOptions,
): SchoolActorEntitlements
export function createEntitlements(
  db: EntitlementsDb,
  options?: EntitlementsOptions,
): EntitlementsService
export function createEntitlements(
  db: EntitlementsDb,
  actorOrOptions?: PlatformActorContext | ActorContext | EntitlementsOptions,
  maybeOptions?: EntitlementsOptions,
): EntitlementsService | PlatformEntitlements | SchoolActorEntitlements {
  if (actorOrOptions === undefined) {
    return new EntitlementsService(db)
  }
  if ('roles' in actorOrOptions) {
    const service = new EntitlementsService(db, maybeOptions)
    if ('platformAccountId' in actorOrOptions) {
      const actor = actorOrOptions
      return {
        listGrants: (tenantId: Id, page?: PageQuery) =>
          service.listGrants(actor, tenantId, page),
        openGrants: (tenantId: Id, request: GrantRequest) =>
          service.openGrants(actor, tenantId, request),
        updateGrantPeriod: (tenantId: Id, grantId: Id, write: GrantPeriodWrite) =>
          service.updateGrantPeriod(actor, tenantId, grantId, write),
      }
    }
    const actor = actorOrOptions
    return {
      getSchoolEntitlements: () => service.getSchoolEntitlements(actor),
      getEffectiveEntitlements: () => service.getEffectiveEntitlements(actor),
      checkAccess: (requirements: EntitlementSet) => service.checkAccess(actor, requirements),
    }
  }
  return new EntitlementsService(db, actorOrOptions)
}
