import type {
  AssetKind,
  AssetRef,
  CourseEdition,
  DeviceDefinition,
} from '@edu/contracts'
import { ASSET_KINDS } from '@edu/contracts'
import { parseDeviceDefinitionValue, parseCourseEditionValue } from '../validation'
import {
  assetKey,
  assetLabel,
  dedupeAssetRefs,
  insertAssetDependencies,
  insertAssetVersion,
  loadAssetRecord,
  loadAssetRecords,
  resolveAssetGraph,
} from '../assets/store'
import { collectCourseDesignRefs } from '../assets/validate'
import { parseJson } from '../db'
import { contentDigest, stableStringify } from '../digest'
import {
  assetVersionMissingError,
  idempotencyConflictError,
  validationError,
} from '../errors'
import {
  addDocumentPhrases,
  assetDocumentId,
  indexCourseEdition,
  indexDeviceDefinition,
} from '../knowledge/index'
import type {
  CatalogQueryable,
  OfficialAssetImportInput,
  OfficialAssetImportResult,
  OfficialAssetManifestEntry,
} from '../types'

export interface OfficialAssetImportOptions {
  readonly now?: (() => Date) | undefined
}

function readStringField(value: unknown, field: string): string | undefined {
  if (typeof value === 'object' && value !== null && field in value) {
    const fieldValue = (value as Record<string, unknown>)[field]
    if (typeof fieldValue === 'string' && fieldValue.length > 0) return fieldValue
  }
  return undefined
}

function deriveTitle(content: unknown, assetId: string): string {
  const title = readStringField(content, 'title')
  if (title !== undefined) return title
  const name = readStringField(content, 'name')
  if (name !== undefined) return name
  return assetId
}

function collectProvidedContents(
  input: OfficialAssetImportInput,
): {
  byRef: Map<string, unknown>
  byAssetId: Map<string, unknown>
} {
  const byRef = new Map<string, unknown>()
  const byAssetId = new Map<string, unknown>()
  const set = (assetId: string, value: unknown, version?: string): void => {
    if (version !== undefined) byRef.set(`${assetId}@${version}`, value)
    byAssetId.set(assetId, value)
  }
  if (input.contents !== undefined) {
    for (const [key, value] of Object.entries(input.contents)) {
      if (key.includes('@')) {
        byRef.set(key, value)
      } else {
        byAssetId.set(key, value)
      }
    }
  }
  if (input.visualModels !== undefined) {
    for (const [key, model] of Object.entries(input.visualModels)) {
      const assetId = typeof model.assetId === 'string' && model.assetId.length > 0 ? model.assetId : key
      set(assetId, model)
    }
  }
  if (input.materials !== undefined) {
    for (const material of input.materials) {
      set(`material-${material.id}`, material)
    }
  }
  if (input.displayConfig !== undefined) {
    const assetId = readStringField(input.displayConfig, 'assetId') ?? 'display-config'
    set(assetId, input.displayConfig)
  }
  if (input.libraries !== undefined) {
    for (const library of input.libraries) {
      set(library.assetId, library)
    }
  }
  for (const group of [input.behaviors, input.electricals, input.mechanicals]) {
    if (group === undefined) continue
    for (const model of group) {
      set(model.assetId, model.payload)
    }
  }
  return { byRef, byAssetId }
}

interface ExistingAssetRow {
  asset_id: string
  version: string
  kind: AssetKind
  digest: string
  content: unknown
  object_key: string | null
}

async function findExistingAssetRow(
  db: CatalogQueryable,
  ref: AssetRef,
): Promise<ExistingAssetRow | null> {
  const result = await db.query<ExistingAssetRow>(
    `SELECT asset_id, version, kind, digest, content, object_key
     FROM lab_asset_version
     WHERE asset_id = $1 AND version = $2`,
    [ref.assetId, ref.version],
  )
  return result.rows.length === 0 ? null : result.rows[0]
}

export async function importOfficialAssets(
  db: CatalogQueryable,
  input: OfficialAssetImportInput,
  options: OfficialAssetImportOptions = {},
): Promise<OfficialAssetImportResult> {
  if (!Array.isArray(input?.manifest)) {
    throw validationError('manifest 必须是资产清单数组', 'manifest')
  }
  const now = options.now === undefined ? new Date() : options.now()
  const provided = collectProvidedContents(input)

  const definitionsByRef = new Map<string, DeviceDefinition>()
  for (const definition of input.definitions ?? []) {
    definitionsByRef.set(assetKey(definition.ref), definition)
  }
  const scenesByAssetId = new Map<string, unknown>()
  for (const [key, scene] of Object.entries(input.scenes ?? {})) {
    scenesByAssetId.set(`scene-${key}`, scene)
  }
  const courseEditionsByRef = new Map<string, CourseEdition>()
  for (const edition of input.courseEditions ?? []) {
    courseEditionsByRef.set(`${edition.courseId}@${edition.version}`, edition)
  }

  const manifestRefs = new Set<string>()
  const entries: Array<{
    entry: OfficialAssetManifestEntry
    content: unknown | null
    objectKey: string | null
    title: string
    ref: AssetRef
  }> = []

  for (const entry of input.manifest) {
    const assetId = entry?.ref?.assetId
    const version = entry?.ref?.version
    if (
      typeof assetId !== 'string' ||
      assetId.length === 0 ||
      typeof version !== 'string' ||
      version.length === 0
    ) {
      throw validationError('manifest 资产引用缺少 assetId 或 version', 'manifest')
    }
    if (!ASSET_KINDS.includes(entry.kind)) {
      throw validationError(`未知资产类型: ${String(entry.kind)}`, 'manifest')
    }
    if (typeof entry.digest !== 'string' || entry.digest.length === 0) {
      throw validationError(`manifest 资产缺少摘要: ${assetId}@${version}`, 'manifest')
    }
    const ref: AssetRef = { assetId, version }
    const key = assetKey(ref)
    if (manifestRefs.has(key)) {
      throw validationError(`manifest 中资产版本重复: ${key}`, 'manifest')
    }
    manifestRefs.add(key)

    let content: unknown | null = null
    if (Object.prototype.hasOwnProperty.call(entry, 'content') && entry.content !== undefined) {
      content = entry.content
    } else if (provided.byRef.has(key)) {
      content = provided.byRef.get(key) ?? null
    } else if (provided.byAssetId.has(assetId)) {
      content = provided.byAssetId.get(assetId) ?? null
    } else if (entry.kind === 'device') {
      content = definitionsByRef.get(key) ?? null
    } else if (entry.kind === 'content') {
      content =
        courseEditionsByRef.get(key) ??
        scenesByAssetId.get(assetId) ??
        null
    }
    if (content === undefined) content = null
    const objectKey =
      typeof entry.objectKey === 'string' && entry.objectKey.length > 0
        ? entry.objectKey
        : null
    if (content !== null && objectKey !== null) {
      throw validationError(`资产版本不能同时登记内容和对象存储位置: ${key}`, 'manifest')
    }
    if (content !== null) {
      const computed = contentDigest(content)
      if (computed !== entry.digest) {
        throw validationError(`内置资产摘要不匹配: ${key}`, 'manifest')
      }
    }
    const title =
      (typeof entry.title === 'string' && entry.title.trim().length > 0 ? entry.title.trim() : undefined) ??
      input.titles?.[key] ??
      input.titles?.[assetId] ??
      deriveTitle(content, assetId)
    entries.push({ entry, content, objectKey, title, ref })
  }

  const publishedAtFor = (entry: OfficialAssetManifestEntry): Date | null =>
    entry.published === false ? null : now
  const publisherFor = (entry: OfficialAssetManifestEntry): string | null =>
    entry.publisherPlatformAccountId ?? input.publisherPlatformAccountId ?? null

  for (const item of entries) {
    const { entry, content, objectKey, title, ref } = item
    const existing = await findExistingAssetRow(db, ref)
    if (existing !== null) {
      if (existing.kind !== entry.kind || existing.digest !== entry.digest) {
        throw idempotencyConflictError(`内置资产版本已存在且内容不同: ${assetLabel(ref)}`)
      }
      if (
        existing.object_key !== null &&
        objectKey !== null &&
        existing.object_key !== objectKey
      ) {
        throw idempotencyConflictError(`内置资产对象位置冲突: ${assetLabel(ref)}`)
      }
      if (content !== null) {
        if (
          existing.content !== null &&
          existing.content !== undefined &&
          stableStringify(parseJson(existing.content)) !== stableStringify(content)
        ) {
          throw idempotencyConflictError(`内置资产内容冲突: ${assetLabel(ref)}`)
        }
        const publishedAt = publishedAtFor(entry)
        await db.query(
          `UPDATE lab_asset_version
           SET title = $3,
               content = $4::jsonb,
               published_at = COALESCE(published_at, $5::timestamptz)
           WHERE asset_id = $1 AND version = $2`,
          [
            ref.assetId,
            ref.version,
            title,
            JSON.stringify(content),
            publishedAt === null ? null : publishedAt.toISOString(),
          ],
        )
      }
      continue
    }
    const inserted = await insertAssetVersion(db, {
      assetId: ref.assetId,
      version: ref.version,
      kind: entry.kind,
      title,
      digest: entry.digest,
      content,
      objectKey,
      contentType: entry.contentType ?? null,
      byteLength: entry.byteLength ?? null,
      source: entry.source ?? null,
      publisherPlatformAccountId: publisherFor(entry),
      publishedAt: publishedAtFor(entry),
    })
    if (!inserted) {
      const raced = await findExistingAssetRow(db, ref)
      if (raced === null || raced.kind !== entry.kind || raced.digest !== entry.digest) {
        throw idempotencyConflictError(`内置资产版本写入冲突: ${assetLabel(ref)}`)
      }
    }
  }

  const allDependencies = dedupeAssetRefs(entries.flatMap((item) => item.entry.dependencies))
  const existingDependencies = await loadAssetRecords(db, allDependencies)
  for (const item of entries) {
    for (const dep of item.entry.dependencies) {
      if (!existingDependencies.has(assetKey(dep))) {
        throw assetVersionMissingError([assetLabel(item.ref), assetLabel(dep)])
      }
    }
  }
  for (const item of entries) {
    await insertAssetDependencies(db, item.ref, item.entry.dependencies)
  }

  let courses = 0
  let documents = 0
  for (const editionInput of input.courseEditions ?? []) {
    const edition = parseCourseEditionValue(editionInput)
    const courseRef: AssetRef = { assetId: edition.courseId, version: edition.version }
    const courseKey = assetKey(courseRef)
    if (!manifestRefs.has(courseKey)) {
      const existingAsset = await loadAssetRecord(db, courseRef)
      if (existingAsset === null) {
        const roots = collectCourseDesignRefs(edition.chapters)
        const inserted = await insertAssetVersion(db, {
          assetId: courseRef.assetId,
          version: courseRef.version,
          kind: 'content',
          title: edition.title,
          digest: contentDigest(edition),
          content: edition,
          source: null,
          publisherPlatformAccountId: input.publisherPlatformAccountId ?? null,
          publishedAt: now,
        })
        if (inserted) {
          await insertAssetDependencies(db, courseRef, roots)
        }
      }
    }
    const roots = collectCourseDesignRefs(edition.chapters)
    const graph = await resolveAssetGraph(db, roots, {
      publishedOnly: false,
      errorPathPrefix: [assetLabel(courseRef)],
    })
    const existingEdition = await db.query<{ content: unknown }>(
      `SELECT content
       FROM lab_course_edition
       WHERE course_id = $1 AND version = $2`,
      [edition.courseId, edition.version],
    )
    if (existingEdition.rows.length > 0) {
      const existingContent = parseJson<unknown>(existingEdition.rows[0].content)
      if (stableStringify(existingContent) !== stableStringify(edition)) {
        throw idempotencyConflictError(`内置课程版本已存在且内容不同: ${courseKey}`)
      }
    } else {
      await db.query(
        `INSERT INTO lab_course_edition (
           course_id, version, title, content, draft_revision,
           publish_request_id, publisher_platform_account_id, published_at
         ) VALUES ($1, $2, $3, $4::jsonb, 0, NULL, $5, $6::timestamptz)`,
        [
          edition.courseId,
          edition.version,
          edition.title,
          JSON.stringify(edition),
          input.publisherPlatformAccountId ?? null,
          now.toISOString(),
        ],
      )
    }
    for (const record of graph.records) {
      await db.query(
        `INSERT INTO lab_course_edition_asset (
           course_id, version, asset_id, asset_version
         ) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [edition.courseId, edition.version, record.assetId, record.version],
      )
    }
    await indexCourseEdition(db, edition, 'all')
    documents += 1
    courses += 1
    for (const record of graph.records) {
      if (record.kind === 'device') {
        await addDocumentPhrases(db, assetDocumentId(record.assetId, record.version), [
          edition.title,
        ])
      }
    }
  }

  for (const item of entries) {
    if (item.entry.kind !== 'device' || item.content === null) continue
    const definition = parseDeviceDefinitionValue(item.content)
    const applicableResult = await db.query<{ title: string }>(
      `SELECT DISTINCT e.title
       FROM lab_course_edition_asset a
       JOIN lab_course_edition e
         ON e.course_id = a.course_id AND e.version = a.version
       WHERE a.asset_id = $1 AND a.asset_version = $2
       ORDER BY e.title`,
      [item.ref.assetId, item.ref.version],
    )
    await indexDeviceDefinition(db, {
      assetId: item.ref.assetId,
      version: item.ref.version,
      title: item.title,
      definition,
      applicableCourses: applicableResult.rows.map((row) => row.title),
    })
    documents += 1
  }

  return {
    assets: entries.length,
    courses,
    documents,
  }
}
