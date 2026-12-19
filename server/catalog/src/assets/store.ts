import type {
  AssetEntry,
  AssetKind,
  AssetRef,
  Id,
} from '@edu/contracts'
import { toDate, parseJson } from '../db'
import {
  assetVersionMissingError,
  dependencyConflictError,
  dependencyCycleError,
  notFoundError,
} from '../errors'
import type {
  CatalogQueryable,
  CatalogStorage,
} from '../types'

export interface AssetRecord {
  readonly assetId: Id
  readonly version: string
  readonly kind: AssetKind
  readonly title: string
  readonly digest: string
  readonly content: unknown
  readonly objectKey: string | null
  readonly contentType: string | null
  readonly byteLength: number | null
  readonly source: string | null
  readonly publisherPlatformAccountId: Id | null
  readonly publishedAt: Date | null
  readonly dependencies: AssetRef[]
}

interface AssetRow {
  asset_id: string
  version: string
  kind: AssetKind
  title: string
  digest: string
  content: unknown
  object_key: string | null
  content_type: string | null
  byte_length: number | string | null
  source: string | null
  publisher_platform_account_id: string | null
  published_at: Date | string | null
  dependencies: unknown
}

export function assetKey(ref: AssetRef): string {
  return `${ref.assetId}@${ref.version}`
}

export function assetLabel(ref: AssetRef): string {
  return `${ref.assetId}@${ref.version}`
}

export function dedupeAssetRefs(refs: readonly AssetRef[]): AssetRef[] {
  const seen = new Map<string, AssetRef>()
  for (const ref of refs) {
    const key = assetKey(ref)
    if (!seen.has(key)) {
      seen.set(key, { assetId: ref.assetId, version: ref.version })
    }
  }
  return [...seen.values()]
}

const ASSET_COLUMNS = `
  v.asset_id, v.version, v.kind, v.title, v.digest, v.content,
  v.object_key, v.content_type, v.byte_length, v.source,
  v.publisher_platform_account_id, v.published_at,
  COALESCE(
    jsonb_agg(
      jsonb_build_object('assetId', d.dep_asset_id, 'version', d.dep_version)
      ORDER BY d.position, d.dep_asset_id, d.dep_version
    ) FILTER (WHERE d.dep_asset_id IS NOT NULL),
    '[]'::jsonb
  ) AS dependencies
`

function parseDependencies(value: unknown): AssetRef[] {
  const parsed = parseJson<AssetRef[]>(value)
  return parsed.map((ref) => ({ assetId: ref.assetId, version: ref.version }))
}

function mapAssetRow(row: AssetRow): AssetRecord {
  const record: AssetRecord = {
    assetId: row.asset_id,
    version: row.version,
    kind: row.kind,
    title: row.title,
    digest: row.digest,
    content: row.content === null || row.content === undefined ? null : parseJson<unknown>(row.content),
    objectKey: row.object_key,
    contentType: row.content_type,
    byteLength: row.byte_length === null ? null : Number(row.byte_length),
    source: row.source,
    publisherPlatformAccountId: row.publisher_platform_account_id,
    publishedAt: row.published_at === null ? null : toDate(row.published_at),
    dependencies: parseDependencies(row.dependencies),
  }
  return record
}

export async function loadAssetRecord(
  db: CatalogQueryable,
  ref: AssetRef,
  cache?: Map<string, AssetRecord | null>,
): Promise<AssetRecord | null> {
  const key = assetKey(ref)
  if (cache !== undefined && cache.has(key)) {
    return cache.get(key) ?? null
  }
  const result = await db.query<AssetRow>(
    `SELECT ${ASSET_COLUMNS}
     FROM lab_asset_version v
     LEFT JOIN lab_asset_dependency d
       ON d.asset_id = v.asset_id AND d.version = v.version
     WHERE v.asset_id = $1 AND v.version = $2
     GROUP BY v.asset_id, v.version`,
    [ref.assetId, ref.version],
  )
  const record = result.rows.length === 0 ? null : mapAssetRow(result.rows[0])
  cache?.set(key, record)
  return record
}

export async function loadAssetRecords(
  db: CatalogQueryable,
  refs: readonly AssetRef[],
  cache?: Map<string, AssetRecord | null>,
): Promise<Map<string, AssetRecord>> {
  const result = new Map<string, AssetRecord>()
  const missing: AssetRef[] = []
  for (const ref of dedupeAssetRefs(refs)) {
    const key = assetKey(ref)
    if (cache !== undefined && cache.has(key)) {
      const cached = cache.get(key)
      if (cached !== null && cached !== undefined) result.set(key, cached)
      continue
    }
    missing.push(ref)
  }
  if (missing.length === 0) return result
  const rows = await db.query<AssetRow>(
    `SELECT ${ASSET_COLUMNS}
     FROM lab_asset_version v
     JOIN unnest($1::text[], $2::text[]) AS requested(asset_id, version)
       ON v.asset_id = requested.asset_id AND v.version = requested.version
     LEFT JOIN lab_asset_dependency d
       ON d.asset_id = v.asset_id AND d.version = v.version
     GROUP BY v.asset_id, v.version`,
    [missing.map((ref) => ref.assetId), missing.map((ref) => ref.version)],
  )
  const loaded = new Map<string, AssetRecord>()
  for (const row of rows.rows) {
    const record = mapAssetRow(row)
    loaded.set(assetKey(record), record)
    cache?.set(assetKey(record), record)
  }
  for (const ref of missing) {
    const key = assetKey(ref)
    const record = loaded.get(key)
    if (record === undefined) {
      cache?.set(key, null)
    } else {
      result.set(key, record)
    }
  }
  return result
}

export interface ResolveAssetGraphOptions {
  readonly publishedOnly?: boolean
  readonly errorPathPrefix?: readonly string[]
}

export interface ResolvedAssetGraph {
  readonly records: AssetRecord[]
  readonly entries: AssetEntry[]
  readonly byKey: Map<string, AssetRecord>
}

export function toAssetEntry(record: AssetRecord): AssetEntry {
  return {
    ref: { assetId: record.assetId, version: record.version },
    kind: record.kind,
    digest: record.digest,
    dependencies: record.dependencies.map((ref) => ({ assetId: ref.assetId, version: ref.version })),
  }
}

export async function resolveAssetGraph(
  db: CatalogQueryable,
  refs: readonly AssetRef[],
  options: ResolveAssetGraphOptions = {},
): Promise<ResolvedAssetGraph> {
  const prefix = options.errorPathPrefix ?? []
  // 一次取回锁定版本的依赖闭包。UNION 按版本去重，下面的遍历保留完整的错误路径。
  const roots = dedupeAssetRefs(refs)
  const { rows } = await db.query<AssetRow>(
    `WITH RECURSIVE requested(asset_id, version) AS (
       SELECT * FROM unnest($1::text[], $2::text[])
       UNION
       SELECT d.dep_asset_id, d.dep_version
       FROM requested r
       JOIN lab_asset_dependency d ON d.asset_id = r.asset_id AND d.version = r.version
     )
     SELECT ${ASSET_COLUMNS}
     FROM requested r
     JOIN lab_asset_version v ON v.asset_id = r.asset_id AND v.version = r.version
     LEFT JOIN lab_asset_dependency d ON d.asset_id = v.asset_id AND d.version = v.version
     GROUP BY v.asset_id, v.version`,
    [roots.map(ref => ref.assetId), roots.map(ref => ref.version)],
  )
  const available = new Map(rows.map(mapAssetRow).map(record => [assetKey(record), record]))
  const resolved = new Map<string, AssetRecord>()
  const stack: AssetRef[] = []
  const visiting = new Map<string, number>()

  const fullPath = (ref: AssetRef): string[] => [
    ...prefix,
    ...stack.map(assetLabel),
    assetLabel(ref),
  ]

  function visit(ref: AssetRef): void {
    const key = assetKey(ref)
    const visitingIndex = visiting.get(key)
    if (visitingIndex !== undefined) {
      const cycle = [
        ...prefix,
        ...stack.slice(visitingIndex).map(assetLabel),
        assetLabel(ref),
      ]
      throw dependencyCycleError(cycle)
    }
    for (let index = 0; index < stack.length; index += 1) {
      const active = stack[index]
      if (active.assetId === ref.assetId && active.version !== ref.version) {
        throw dependencyConflictError([
          ...prefix,
          ...stack.map(assetLabel),
          assetLabel(ref),
        ])
      }
    }
    if (resolved.has(key)) return
    const record = available.get(key)
    if (record === undefined) {
      throw assetVersionMissingError(fullPath(ref))
    }
    if (options.publishedOnly === true && record.publishedAt === null) {
      throw assetVersionMissingError(fullPath(ref), '未发布或不可用')
    }
    visiting.set(key, stack.length)
    stack.push(ref)
    for (const dep of record.dependencies) visit(dep)
    stack.pop()
    visiting.delete(key)
    resolved.set(key, record)
  }

  for (const ref of roots) visit(ref)

  const records = [...resolved.values()].sort((left, right) =>
    left.assetId === right.assetId
      ? left.version.localeCompare(right.version)
      : left.assetId.localeCompare(right.assetId),
  )
  return {
    records,
    entries: records.map(toAssetEntry),
    byKey: resolved,
  }
}

export interface AssetVersionInsert {
  readonly assetId: Id
  readonly version: string
  readonly kind: AssetKind
  readonly title: string
  readonly digest: string
  readonly content: unknown | null
  readonly objectKey?: string | null
  readonly contentType?: string | null
  readonly byteLength?: number | null
  readonly source?: string | null
  readonly publisherPlatformAccountId?: Id | null
  readonly publishedAt?: Date | null
}

export async function insertAssetVersion(
  db: CatalogQueryable,
  input: AssetVersionInsert,
): Promise<boolean> {
  const result = await db.query(
    `INSERT INTO lab_asset_version (
       asset_id, version, kind, title, digest, content,
       object_key, content_type, byte_length, source,
       publisher_platform_account_id, published_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6::jsonb,
       $7, $8, $9, $10,
       $11, $12::timestamptz
     )
     ON CONFLICT (asset_id, version) DO NOTHING
     RETURNING asset_id`,
    [
      input.assetId,
      input.version,
      input.kind,
      input.title,
      input.digest,
      input.content === null ? null : JSON.stringify(input.content),
      input.objectKey ?? null,
      input.contentType ?? null,
      input.byteLength ?? null,
      input.source ?? null,
      input.publisherPlatformAccountId ?? null,
      input.publishedAt === undefined || input.publishedAt === null
        ? null
        : input.publishedAt.toISOString(),
    ],
  )
  return result.rows.length > 0
}

export async function insertAssetDependencies(
  db: CatalogQueryable,
  ref: AssetRef,
  dependencies: readonly AssetRef[],
): Promise<void> {
  const unique = dedupeAssetRefs(dependencies)
  for (let position = 0; position < unique.length; position += 1) {
    const dep = unique[position]
    await db.query(
      `INSERT INTO lab_asset_dependency (
         asset_id, version, dep_asset_id, dep_version, position
       ) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (asset_id, version, dep_asset_id, dep_version) DO NOTHING`,
      [ref.assetId, ref.version, dep.assetId, dep.version, position],
    )
  }
}

export function nextVersion(
  existing: readonly string[],
  extraTaken: readonly string[] = [],
): string {
  const taken = new Set([...existing, ...extraTaken])
  let major = 1
  let minor = 0
  let patch = -1
  let hasSemver = false
  for (const value of new Set([...existing, ...extraTaken])) {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value)
    if (match === null) continue
    const candidate: [number, number, number] = [
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
    ]
    if (
      !hasSemver ||
      candidate[0] > major ||
      (candidate[0] === major && candidate[1] > minor) ||
      (candidate[0] === major && candidate[1] === minor && candidate[2] > patch)
    ) {
      major = candidate[0]
      minor = candidate[1]
      patch = candidate[2]
      hasSemver = true
    }
  }
  let nextPatch = hasSemver ? patch + 1 : 0
  let nextMajor = hasSemver ? major : 1
  let nextMinor = hasSemver ? minor : 0
  if (!hasSemver && taken.has('1.0.0')) {
    nextPatch = 1
  }
  while (taken.has(`${nextMajor}.${nextMinor}.${nextPatch}`)) {
    nextPatch += 1
  }
  return `${nextMajor}.${nextMinor}.${nextPatch}`
}

export async function allocateNextAssetVersion(
  db: CatalogQueryable,
  assetId: Id,
  extraTaken: readonly string[] = [],
): Promise<string> {
  const result = await db.query<{ version: string }>(
    `SELECT version FROM lab_asset_version WHERE asset_id = $1 ORDER BY version`,
    [assetId],
  )
  return nextVersion(
    result.rows.map((row) => row.version),
    extraTaken,
  )
}

export async function allocateNextCourseVersion(
  db: CatalogQueryable,
  courseId: Id,
): Promise<string> {
  const result = await db.query<{ version: string }>(
    `SELECT version FROM lab_course_edition WHERE course_id = $1 ORDER BY version`,
    [courseId],
  )
  return nextVersion(result.rows.map((row) => row.version))
}

export async function requireAssetRecord(
  db: CatalogQueryable,
  ref: AssetRef,
): Promise<AssetRecord> {
  const record = await loadAssetRecord(db, ref)
  if (record === null) {
    throw notFoundError(`资产版本不存在: ${assetLabel(ref)}`)
  }
  return record
}

export async function readObjectIssue(
  storage: CatalogStorage | undefined,
  record: AssetRecord,
): Promise<string | null> {
  if (record.objectKey === null) return null
  if (storage === undefined) {
    throw new Error('对象存储端口未注入，无法访问对象: ' + record.objectKey)
  }
  const head = await storage.headObject(record.objectKey)
  if (head === null) {
    return `对象不存在: ${record.objectKey}`
  }
  if (record.byteLength !== null && head.contentLength !== record.byteLength) {
    return `对象长度不匹配: 期望 ${record.byteLength}，实际 ${head.contentLength}`
  }
  if (
    record.contentType !== null &&
    head.contentType !== undefined &&
    head.contentType !== record.contentType
  ) {
    return `对象类型不匹配: 期望 ${record.contentType}，实际 ${head.contentType}`
  }
  return null
}
