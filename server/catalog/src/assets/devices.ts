import { randomUUID } from 'node:crypto'
import { deviceDefinitionFromDraft } from '@edu/contracts'
import type {
  AssetRef,
  DeviceDefinition,
  DeviceDraft,
  DevicePublication,
  DraftWrite,
  Id,
  Page,
  PageQuery,
  VersionAck,
} from '@edu/contracts'
import {
  allocateNextAssetVersion,
  assetLabel,
  insertAssetDependencies,
  insertAssetVersion,
  loadAssetRecord,
} from './store'
import {
  DeviceValidationError,
  validateDeviceDefinition,
} from './validate'
import {
  CatalogError,
  idempotencyConflictError,
  notFoundError,
  revisionConflictError,
  validationError,
} from '../errors'
import {
  decodeCursor,
  encodeCursor,
  normalizePageQuery,
  parseJson,
} from '../db'
import { contentDigest } from '../digest'
import { indexDeviceDefinition } from '../knowledge/index'
import type {
  CatalogDeviceListEntry,
  CatalogDevicePublicationInput,
  CatalogDeviceView,
  CatalogQueryable,
  CatalogStorage,
  DevicePublicationJob,
  PlatformActorContext,
} from '../types'
import {
  parseDeviceDefinitionValue,
  parseDeviceDraftInput,
  requireNonEmptyString,
  requireRevision,
} from '../validation'

interface DeviceDraftRow {
  device_id: Id
  revision: number
  content: unknown
}

interface DevicePublicationRow {
  job_id: Id
  device_id: Id
  revision: number
  request_id: string
  target_version: string
  status: 'pending' | 'running' | 'completed' | 'failed'
  submitted_by: Id
  snapshot: unknown
  result_version: string | null
  failure_message: string | null
  failure_part_path: string[] | null
}

export async function createDeviceDraft(
  db: CatalogQueryable,
  actor: PlatformActorContext,
  input: DeviceDraft,
): Promise<VersionAck> {
  const draft = parseDeviceDraftInput(input)
  const deviceId = randomUUID()
  await db.query(
    `INSERT INTO lab_device_draft (
       device_id, revision, content, created_by, updated_by
     ) VALUES ($1, 1, $2::jsonb, $3, $3)`,
    [deviceId, JSON.stringify(draft), actor.platformAccountId],
  )
  return { id: deviceId, revision: 1 }
}

export const saveDeviceDraft = createDeviceDraft

export async function updateDeviceDraft(
  db: CatalogQueryable,
  actor: PlatformActorContext,
  deviceId: Id,
  write: DraftWrite<DeviceDraft>,
): Promise<VersionAck> {
  const expectedRevision = requireRevision(write?.expectedRevision)
  const draft = parseDeviceDraftInput(write?.content)
  const updated = await db.query<{ revision: number }>(
    `UPDATE lab_device_draft
     SET revision = revision + 1,
         content = $2::jsonb,
         updated_by = $3,
         updated_at = now()
     WHERE device_id = $1 AND revision = $4
     RETURNING revision`,
    [deviceId, JSON.stringify(draft), actor.platformAccountId, expectedRevision],
  )
  if (updated.rows.length > 0) {
    return { id: deviceId, revision: updated.rows[0].revision }
  }
  const current = await db.query<{ revision: number }>(
    `SELECT revision FROM lab_device_draft WHERE device_id = $1`,
    [deviceId],
  )
  if (current.rows.length === 0) {
    throw notFoundError(`设备草稿不存在: ${deviceId}`)
  }
  throw revisionConflictError(current.rows[0].revision)
}

async function latestPublishedVersion(
  db: CatalogQueryable,
  deviceId: Id,
): Promise<AssetRef | undefined> {
  const result = await db.query<{ result_version: string }>(
    `SELECT result_version
     FROM lab_device_publication
     WHERE device_id = $1 AND status = 'completed' AND result_version IS NOT NULL
     ORDER BY revision DESC, completed_at DESC, job_id DESC
     LIMIT 1`,
    [deviceId],
  )
  if (result.rows.length === 0) return undefined
  return { assetId: deviceId, version: result.rows[0].result_version }
}

export async function getDeviceDraft(
  db: CatalogQueryable,
  deviceId: Id,
): Promise<CatalogDeviceView> {
  const result = await db.query<DeviceDraftRow>(
    `SELECT device_id, revision, content
     FROM lab_device_draft
     WHERE device_id = $1`,
    [deviceId],
  )
  if (result.rows.length === 0) {
    throw notFoundError(`设备草稿不存在: ${deviceId}`)
  }
  const row = result.rows[0]
  const view: CatalogDeviceView = {
    id: row.device_id,
    revision: row.revision,
    content: parseDeviceDraftInput(parseJson(row.content)),
  }
  const published = await latestPublishedVersion(db, deviceId)
  if (published !== undefined) {
    return { ...view, published }
  }
  return view
}

export async function listPublishedDevices(
  db: CatalogQueryable,
  page?: PageQuery,
): Promise<Page<DeviceDefinition>> {
  const { limit, cursor } = normalizePageQuery(page)
  const start = decodeCursor(cursor, 'cursor')
  if (start && start.length !== 1) throw validationError('设备游标无效', 'cursor')
  const { rows } = await db.query<{ device_id: Id; content: unknown }>(
    `SELECT DISTINCT ON (p.device_id) p.device_id, v.content
     FROM lab_device_publication p
     JOIN lab_asset_version v ON v.asset_id = p.device_id AND v.version = p.result_version
     WHERE p.status = 'completed' AND v.published_at IS NOT NULL
       AND ($1::text IS NULL OR p.device_id > $1)
     ORDER BY p.device_id, p.revision DESC, p.completed_at DESC
     LIMIT $2`,
    [start?.[0] ?? null, limit + 1],
  )
  const items = rows.slice(0, limit).map(row => parseDeviceDefinitionValue(parseJson(row.content)))
  if (rows.length > limit) return { items, nextCursor: encodeCursor([rows[limit - 1].device_id]) }
  return { items }
}

export async function listDevices(
  db: CatalogQueryable,
  page?: PageQuery,
): Promise<Page<CatalogDeviceListEntry>> {
  const normalized = normalizePageQuery(page)
  const cursor = decodeCursor(normalized.cursor, 'cursor')
  if (cursor !== undefined && cursor.length !== 1) {
    throw validationError('cursor 无法解析', 'cursor')
  }
  const result = await db.query<{
    device_id: Id
    revision: number
    title: string
    result_version: string | null
  }>(
    `SELECT d.device_id, d.revision, d.content->>'title' AS title, p.result_version
     FROM lab_device_draft d
     LEFT JOIN LATERAL (
       SELECT result_version
       FROM lab_device_publication
       WHERE device_id = d.device_id
         AND status = 'completed'
         AND result_version IS NOT NULL
       ORDER BY revision DESC, completed_at DESC, job_id DESC
       LIMIT 1
     ) p ON true
     WHERE ($1::text IS NULL OR d.device_id > $1)
     ORDER BY d.device_id
     LIMIT $2`,
    [cursor?.[0] ?? null, normalized.limit + 1],
  )
  const hasMore = result.rows.length > normalized.limit
  const rows = hasMore ? result.rows.slice(0, normalized.limit) : result.rows
  const items: CatalogDeviceListEntry[] = rows.map((row) => {
    const item: CatalogDeviceListEntry = {
      id: row.device_id,
      title: row.title,
      revision: row.revision,
    }
    if (row.result_version !== null) {
      return {
        ...item,
        published: { assetId: row.device_id, version: row.result_version },
      }
    }
    return item
  })
  const pageResult: Page<CatalogDeviceListEntry> = { items }
  if (hasMore && rows.length > 0) {
    pageResult.nextCursor = encodeCursor([rows[rows.length - 1].device_id])
  }
  return pageResult
}

export async function requestDevicePublication(
  db: CatalogQueryable,
  actor: PlatformActorContext,
  deviceId: Id,
  input: CatalogDevicePublicationInput,
): Promise<{ jobId: Id }> {
  const expectedRevision = requireRevision(input?.expectedRevision)
  const requestId = requireNonEmptyString(input?.requestId, 'requestId')

  const draftResult = await db.query<DeviceDraftRow>(
    `SELECT device_id, revision, content
     FROM lab_device_draft
     WHERE device_id = $1
     FOR UPDATE`,
    [deviceId],
  )
  if (draftResult.rows.length === 0) {
    throw notFoundError(`设备草稿不存在: ${deviceId}`)
  }

  const existingRequest = await db.query<{ job_id: Id; revision: number }>(
    `SELECT job_id, revision
     FROM lab_device_publication
     WHERE device_id = $1 AND request_id = $2`,
    [deviceId, requestId],
  )
  if (existingRequest.rows.length > 0) {
    if (existingRequest.rows[0].revision !== expectedRevision) {
      throw idempotencyConflictError('同一发布请求对应了不同的草稿修订')
    }
    return { jobId: existingRequest.rows[0].job_id }
  }

  const draftRow = draftResult.rows[0]
  if (draftRow.revision !== expectedRevision) {
    throw revisionConflictError(draftRow.revision)
  }

  const existingActive = await db.query<{ job_id: Id }>(
    `SELECT job_id
     FROM lab_device_publication
     WHERE device_id = $1
       AND revision = $2
       AND status IN ('pending', 'running', 'completed')
     LIMIT 1`,
    [deviceId, expectedRevision],
  )
  if (existingActive.rows.length > 0) {
    return { jobId: existingActive.rows[0].job_id }
  }

  const draft = parseDeviceDraftInput(parseJson(draftRow.content))
  const activeVersionResult = await db.query<{ version: string }>(
    `SELECT version FROM lab_asset_version WHERE asset_id = $1
     UNION
     SELECT target_version AS version
     FROM lab_device_publication
     WHERE device_id = $1 AND status IN ('pending', 'running', 'completed')`,
    [deviceId],
  )
  const targetVersion = await allocateNextAssetVersion(
    db,
    deviceId,
    activeVersionResult.rows.map((row) => row.version),
  )
  const jobId = randomUUID()
  await db.query(
    `INSERT INTO lab_device_publication (
       job_id, device_id, revision, request_id, target_version,
       status, submitted_by, snapshot
     ) VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7::jsonb)`,
    [
      jobId,
      deviceId,
      expectedRevision,
      requestId,
      targetVersion,
      actor.platformAccountId,
      JSON.stringify(draft),
    ],
  )
  return { jobId }
}

export async function getDevicePublication(
  db: CatalogQueryable,
  jobId: Id,
): Promise<DevicePublication> {
  const result = await db.query<{
    job_id: Id
    device_id: Id
    revision: number
    status: DevicePublication['status']
    result_version: string | null
    failure_message: string | null
    failure_part_path: string[] | null
  }>(
    `SELECT job_id, device_id, revision, status, result_version,
            failure_message, failure_part_path
     FROM lab_device_publication
     WHERE job_id = $1`,
    [jobId],
  )
  if (result.rows.length === 0) {
    throw notFoundError(`设备发布任务不存在: ${jobId}`)
  }
  const row = result.rows[0]
  const base = { jobId: row.job_id, deviceId: row.device_id, revision: row.revision }
  if (row.status === 'pending' || row.status === 'running') {
    return { ...base, status: row.status }
  }
  if (row.status === 'completed') {
    if (row.result_version === null) {
      throw new Error(`设备发布任务 ${row.job_id} 缺少结果版本`)
    }
    return {
      ...base,
      status: 'completed',
      ref: { assetId: row.device_id, version: row.result_version },
    }
  }
  const failure: DevicePublication = {
    ...base,
    status: 'failed',
    message: row.failure_message ?? '设备发布失败',
  }
  if (row.failure_part_path !== null) {
    failure.partPath = row.failure_part_path
  }
  return failure
}

async function markPublicationFailed(
  db: CatalogQueryable,
  jobId: Id,
  message: string,
  partPath: string[] | undefined,
): Promise<void> {
  await db.query(
    `UPDATE lab_device_publication
     SET status = 'failed',
         failure_message = $2,
         failure_part_path = $3::text[],
         completed_at = now(),
         updated_at = now()
     WHERE job_id = $1`,
    [jobId, message, partPath ?? null],
  )
}

export async function publishDeviceVersion(
  db: CatalogQueryable,
  job: DevicePublicationJob,
  options: {
    storage: CatalogStorage | undefined
    now: (() => Date) | undefined
    canPublishDevice: (accountId: Id) => Promise<boolean>
  },
): Promise<void> {
  if (job?.kind !== 'device-publication') {
    throw validationError('未知设备发布任务类型')
  }
  const result = await db.query<DevicePublicationRow>(
    `SELECT job_id, device_id, revision, request_id, target_version,
            status, submitted_by, snapshot, result_version,
            failure_message, failure_part_path
     FROM lab_device_publication
     WHERE job_id = $1
     FOR UPDATE`,
    [job.jobId],
  )
  if (result.rows.length === 0) {
    throw notFoundError(`设备发布任务不存在: ${job.jobId}`)
  }
  const row = result.rows[0]
  if (row.status === 'completed' || row.status === 'failed') {
    return
  }
  await db.query(
    `UPDATE lab_device_publication
     SET status = 'running', updated_at = now()
     WHERE job_id = $1`,
    [row.job_id],
  )

  try {
    if (!await options.canPublishDevice(row.submitted_by)) {
      throw new DeviceValidationError('提交发布的账号已停用或已移除设备制作权限')
    }
    const draft = parseDeviceDraftInput(parseJson(row.snapshot))
    const ref: AssetRef = { assetId: row.device_id, version: row.target_version }
    const fullDefinition = deviceDefinitionFromDraft(draft, ref)
    const validation = await validateDeviceDefinition(db, fullDefinition, options.storage)
    const digest = contentDigest(fullDefinition)
    const publishedAt = options.now === undefined ? new Date() : options.now()
    const inserted = await insertAssetVersion(db, {
      assetId: row.device_id,
      version: row.target_version,
      kind: 'device',
      title: draft.title,
      digest,
      content: fullDefinition,
      source: null,
      publisherPlatformAccountId: row.submitted_by,
      publishedAt,
    })
    if (!inserted) {
      const existing = await loadAssetRecord(db, ref)
      if (
        existing === null ||
        existing.kind !== 'device' ||
        existing.digest !== digest
      ) {
        throw new DeviceValidationError(`设备资产版本已存在且内容不同: ${assetLabel(ref)}`)
      }
    }
    await insertAssetDependencies(db, ref, validation.dependencies)
    for (const record of validation.dependencyRecords) {
      if (record.publishedAt !== null) continue
      await db.query(
        `UPDATE lab_asset_version
         SET published_at = COALESCE(published_at, $3::timestamptz)
         WHERE asset_id = $1 AND version = $2`,
        [record.assetId, record.version, publishedAt.toISOString()],
      )
    }
    await indexDeviceDefinition(db, {
      assetId: row.device_id,
      version: row.target_version,
      title: draft.title,
      definition: fullDefinition,
    })
    await db.query(
      `UPDATE lab_device_publication
       SET status = 'completed',
           result_version = $2,
           failure_message = NULL,
           failure_part_path = NULL,
           completed_at = now(),
           updated_at = now()
       WHERE job_id = $1`,
      [row.job_id, row.target_version],
    )
  } catch (error) {
    if (error instanceof DeviceValidationError) {
      await markPublicationFailed(db, row.job_id, error.message, error.partPath)
      return
    }
    if (error instanceof CatalogError && error.status < 500) {
      await markPublicationFailed(db, row.job_id, error.message, undefined)
      return
    }
    throw error
  }
}

export async function listPendingDevicePublicationJobs(
  db: CatalogQueryable,
  limit: number,
): Promise<DevicePublicationJob[]> {
  if (!Number.isInteger(limit) || limit < 1) {
    throw validationError('limit 必须为正整数', 'limit')
  }
  const result = await db.query<{ job_id: Id }>(
    `SELECT job_id
     FROM lab_device_publication
     WHERE status = 'pending' AND sent_at IS NULL
     ORDER BY created_at, job_id
     LIMIT $1`,
    [limit],
  )
  return result.rows.map((row) => ({ jobId: row.job_id, kind: 'device-publication' as const }))
}

export async function markDevicePublicationJobSent(
  db: CatalogQueryable,
  jobId: Id,
): Promise<void> {
  await db.query(
    `UPDATE lab_device_publication
     SET sent_at = COALESCE(sent_at, now()), updated_at = now()
     WHERE job_id = $1`,
    [jobId],
  )
}
