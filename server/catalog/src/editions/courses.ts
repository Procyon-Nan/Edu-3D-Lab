import { randomUUID } from 'node:crypto'
import type {
  CourseDraft,
  CourseEdition,
  DraftWrite,
  Id,
  Page,
  PageQuery,
  ResourceSummary,
  VersionAck,
} from '@edu/contracts'
import type { AccessEvaluator } from '../access'
import {
  allocateNextCourseVersion,
  insertAssetDependencies,
  insertAssetVersion,
  readObjectIssue,
  resolveAssetGraph,
  assetLabel,
} from '../assets/store'
import {
  assetObjectUnreadableError,
  forbiddenError,
  idempotencyConflictError,
  notFoundError,
  revisionConflictError,
  validationError,
} from '../errors'
import { decodeCursor, encodeCursor, normalizePageQuery, parseJson, setTenantContext } from '../db'
import { contentDigest } from '../digest'
import {
  addDocumentPhrases,
  assetDocumentId,
  indexCourseEdition,
} from '../knowledge/index'
import type {
  CatalogActor,
  CatalogCourseDraftView,
  CatalogCourseSummary,
  CatalogQueryable,
  CatalogStorage,
  PlatformActorContext,
} from '../types'
import {
  parseCourseDraftInput,
  parseCourseEditionValue,
  requireNonEmptyString,
  requireRevision,
} from '../validation'
import { collectCourseDesignRefs } from '../assets/validate'

interface CourseDraftRow {
  course_id: Id
  revision: number
  title: string
  content: unknown
}

interface CourseEditionRow {
  course_id: Id
  version: string
  title: string
  content: unknown
  draft_revision: number
  publish_request_id: string | null
  publisher_platform_account_id: Id | null
  published_at: Date | string
}

export async function createCourseDraft(
  db: CatalogQueryable,
  actor: PlatformActorContext,
  input: CourseDraft,
): Promise<VersionAck> {
  const draft = parseCourseDraftInput(input)
  const courseId = randomUUID()
  await db.query(
    `INSERT INTO lab_course_draft (
       course_id, revision, title, content, created_by, updated_by
     ) VALUES ($1, 1, $2, $3::jsonb, $4, $4)`,
    [courseId, draft.title, JSON.stringify(draft), actor.platformAccountId],
  )
  return { id: courseId, revision: 1 }
}

export async function updateCourseDraft(
  db: CatalogQueryable,
  actor: PlatformActorContext,
  courseId: Id,
  write: DraftWrite<CourseDraft>,
): Promise<VersionAck> {
  const expectedRevision = requireRevision(write?.expectedRevision)
  const draft = parseCourseDraftInput(write?.content)
  const updated = await db.query<{ revision: number }>(
    `UPDATE lab_course_draft
     SET revision = revision + 1,
         title = $2,
         content = $3::jsonb,
         updated_by = $4,
         updated_at = now()
     WHERE course_id = $1 AND revision = $5
     RETURNING revision`,
    [courseId, draft.title, JSON.stringify(draft), actor.platformAccountId, expectedRevision],
  )
  if (updated.rows.length > 0) {
    return { id: courseId, revision: updated.rows[0].revision }
  }
  const current = await db.query<{ revision: number }>(
    `SELECT revision FROM lab_course_draft WHERE course_id = $1`,
    [courseId],
  )
  if (current.rows.length === 0) {
    throw notFoundError(`课程草稿不存在: ${courseId}`)
  }
  throw revisionConflictError(current.rows[0].revision)
}

export async function getCourseDraft(
  db: CatalogQueryable,
  courseId: Id,
): Promise<CatalogCourseDraftView> {
  const result = await db.query<CourseDraftRow>(
    `SELECT course_id, revision, title, content
     FROM lab_course_draft
     WHERE course_id = $1`,
    [courseId],
  )
  if (result.rows.length === 0) {
    throw notFoundError(`课程草稿不存在: ${courseId}`)
  }
  const row = result.rows[0]
  return {
    id: row.course_id,
    revision: row.revision,
    content: parseCourseDraftInput(parseJson(row.content)),
  }
}

export async function listCourseDrafts(
  db: CatalogQueryable,
  page?: PageQuery,
): Promise<Page<ResourceSummary>> {
  const normalized = normalizePageQuery(page)
  const cursorValues = decodeCursor(normalized.cursor, 'cursor')
  if (cursorValues !== undefined && cursorValues.length !== 1) {
    throw validationError('cursor 无法解析', 'cursor')
  }
  const result = await db.query<{
    course_id: Id
    title: string
    revision: number
  }>(
    `SELECT course_id, title, revision
     FROM lab_course_draft
     WHERE ($1::text IS NULL OR course_id > $1)
     ORDER BY course_id
     LIMIT $2`,
    [cursorValues?.[0] ?? null, normalized.limit + 1],
  )
  const hasMore = result.rows.length > normalized.limit
  const rows = hasMore ? result.rows.slice(0, normalized.limit) : result.rows
  const pageResult: Page<ResourceSummary> = {
    items: rows.map((row) => ({ id: row.course_id, title: row.title, revision: row.revision })),
  }
  if (hasMore && rows.length > 0) {
    pageResult.nextCursor = encodeCursor([rows[rows.length - 1].course_id])
  }
  return pageResult
}

async function findEditionByPublishRequest(
  db: CatalogQueryable,
  courseId: Id,
  requestId: string,
): Promise<CourseEditionRow | null> {
  const result = await db.query<CourseEditionRow>(
    `SELECT course_id, version, title, content, draft_revision,
            publish_request_id, publisher_platform_account_id, published_at
     FROM lab_course_edition
     WHERE course_id = $1 AND publish_request_id = $2`,
    [courseId, requestId],
  )
  return result.rows.length === 0 ? null : result.rows[0]
}

export async function publishCourseEdition(
  db: CatalogQueryable,
  actor: PlatformActorContext,
  courseId: Id,
  input: { expectedRevision: number; requestId: Id },
  options: { storage: CatalogStorage | undefined; now: (() => Date) | undefined },
): Promise<CourseEdition> {
  const expectedRevision = requireRevision(input?.expectedRevision)
  const requestId = requireNonEmptyString(input?.requestId, 'requestId')

  const existingBefore = await findEditionByPublishRequest(db, courseId, requestId)
  if (existingBefore !== null) return replayCoursePublish(existingBefore, expectedRevision)

  const draftResult = await db.query<CourseDraftRow>(
    `SELECT course_id, revision, title, content
     FROM lab_course_draft
     WHERE course_id = $1
     FOR UPDATE`,
    [courseId],
  )
  if (draftResult.rows.length === 0) {
    throw notFoundError(`课程草稿不存在: ${courseId}`)
  }
  const existingAfterLock = await findEditionByPublishRequest(db, courseId, requestId)
  if (existingAfterLock !== null) return replayCoursePublish(existingAfterLock, expectedRevision)

  const draftRow = draftResult.rows[0]
  if (draftRow.revision !== expectedRevision) {
    throw revisionConflictError(draftRow.revision)
  }
  const draft = parseCourseDraftInput(parseJson(draftRow.content))
  const roots = collectCourseDesignRefs(draft.chapters)
  const graph = await resolveAssetGraph(db, roots, { publishedOnly: false })
  for (const record of graph.records) {
    if (record.publishedAt === null) {
      throw forbiddenError(`锁定资产版本尚未发布: ${assetLabel(record)}`)
    }
    const issue = await readObjectIssue(options.storage, record)
    if (issue !== null) {
      throw assetObjectUnreadableError(
        { assetId: record.assetId, version: record.version },
        issue,
      )
    }
  }

  const version = await allocateNextCourseVersion(db, courseId)
  const edition = parseCourseEditionValue({
    courseId,
    version,
    title: draft.title,
    chapters: draft.chapters,
  })
  const digest = contentDigest(edition)
  const publishedAt = options.now === undefined ? new Date() : options.now()

  const inserted = await insertAssetVersion(db, {
    assetId: courseId,
    version,
    kind: 'content',
    title: edition.title,
    digest,
    content: edition,
    source: null,
    publisherPlatformAccountId: actor.platformAccountId,
    publishedAt,
  })
  if (!inserted) {
    throw idempotencyConflictError(`课程资产版本已存在: ${courseId}@${version}`)
  }
  await insertAssetDependencies(db, { assetId: courseId, version }, roots)
  await db.query(
    `INSERT INTO lab_course_edition (
       course_id, version, title, content, draft_revision,
       publish_request_id, publisher_platform_account_id, published_at
     ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::timestamptz)`,
    [
      courseId,
      version,
      edition.title,
      JSON.stringify(edition),
      expectedRevision,
      requestId,
      actor.platformAccountId,
      publishedAt.toISOString(),
    ],
  )
  for (const record of graph.records) {
    await db.query(
      `INSERT INTO lab_course_edition_asset (
         course_id, version, asset_id, asset_version
       ) VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [courseId, version, record.assetId, record.version],
    )
  }
  await indexCourseEdition(db, edition, 'all')
  for (const record of graph.records) {
    if (record.kind === 'device') {
      await addDocumentPhrases(db, assetDocumentId(record.assetId, record.version), [edition.title])
    }
  }
  return edition
}

function replayCoursePublish(row: CourseEditionRow, expectedRevision: number): CourseEdition {
  if (row.draft_revision !== expectedRevision) {
    throw idempotencyConflictError('同一发布请求对应了不同的草稿修订')
  }
  return parseCourseEditionValue(parseJson(row.content))
}

export async function loadEditionRecord(
  db: CatalogQueryable,
  courseId: Id,
  version: string,
): Promise<CourseEdition> {
  const result = await db.query<{ content: unknown }>(
    `SELECT content
     FROM lab_course_edition
     WHERE course_id = $1 AND version = $2`,
    [courseId, version],
  )
  if (result.rows.length === 0) {
    throw notFoundError(`课程版本不存在: ${courseId}@${version}`)
  }
  return parseCourseEditionValue(parseJson(result.rows[0].content))
}

export async function listPublishedCourseIds(db: CatalogQueryable) {
  const { rows } = await db.query<{ course_id: Id }>('SELECT DISTINCT course_id FROM lab_course_edition')
  return rows.map(row => row.course_id)
}

export async function loadAuthorizedEdition(
  db: CatalogQueryable,
  access: AccessEvaluator,
  actor: CatalogActor,
  courseId: Id,
  version: string,
): Promise<CourseEdition> {
  if ('platformAccountId' in actor) {
    if (!actor.roles.includes('content-author')) {
      throw forbiddenError('需要平台教研角色 content-author')
    }
    return loadEditionRecord(db, courseId, version)
  }
  await setTenantContext(db, actor.tenantId)
  await access.requireCourse(actor, courseId)
  return loadEditionRecord(db, courseId, version)
}

export async function listPublishedCourses(
  db: CatalogQueryable,
  access: AccessEvaluator,
  actor: CatalogActor,
  page?: PageQuery,
): Promise<Page<CatalogCourseSummary>> {
  const normalized = normalizePageQuery(page)
  const cursorValues = decodeCursor(normalized.cursor, 'cursor')
  if (cursorValues !== undefined && cursorValues.length !== 1) {
    throw validationError('cursor 无法解析', 'cursor')
  }
  const result = await db.query<{
    course_id: Id
    title: string
    version: string
    published_at: Date | string
  }>(
    `SELECT DISTINCT ON (course_id) course_id, title, version, published_at
     FROM lab_course_edition
     ORDER BY course_id, published_at DESC, version DESC`,
  )
  let rows = result.rows.map((row) => ({
    courseId: row.course_id,
    title: row.title,
    version: row.version,
  }))
  const isPlatform = 'platformAccountId' in actor
  if (isPlatform) {
    if (!actor.roles.includes('content-author')) {
      throw forbiddenError('需要平台教研角色 content-author')
    }
  } else {
    await setTenantContext(db, actor.tenantId)
    const allowed = await access.allowedCourses(
      actor,
      rows.map((row) => row.courseId),
    )
    rows = rows.filter((row) => allowed.has(row.courseId))
  }
  const cursor = cursorValues?.[0]
  if (cursor !== undefined) {
    rows = rows.filter((row) => row.courseId > cursor)
  }
  const hasMore = rows.length > normalized.limit
  const pageRows = hasMore ? rows.slice(0, normalized.limit) : rows
  const pageResult: Page<CatalogCourseSummary> = { items: pageRows }
  if (hasMore && pageRows.length > 0) {
    pageResult.nextCursor = encodeCursor([pageRows[pageRows.length - 1].courseId])
  }
  return pageResult
}
