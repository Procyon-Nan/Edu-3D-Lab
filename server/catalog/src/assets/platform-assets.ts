import type {
  AssetKind,
  AssetRef,
  DeviceAsset,
  Id,
  Page,
  PageQuery,
} from '@edu/contracts'
import { ASSET_KINDS } from '@edu/contracts'
import {
  assetKey,
  insertAssetVersion,
  loadAssetRecord,
} from './store'
import { getDeviceAssetVersion } from '../delivery/assets'
import {
  decodeCursor,
  encodeCursor,
  normalizePageQuery,
  parseJson,
} from '../db'
import { sha256Hex } from '../digest'
import {
  idempotencyConflictError,
  validationError,
} from '../errors'
import type {
  CatalogDeviceAssetDelivery,
  CatalogQueryable,
  CatalogStorage,
  PlatformActorContext,
  UploadDeviceAssetInput,
} from '../types'
import { normalizeText } from '../knowledge/tokenize'


interface DeviceAssetRow {
  asset_id: Id
  version: string
  kind: AssetKind
  title: string
  digest: string
  dependencies: unknown
}

function mapDeviceAssetRow(row: DeviceAssetRow): DeviceAsset {
  const dependencies = parseJson<AssetRef[]>(row.dependencies).map((ref) => ({
    assetId: ref.assetId,
    version: ref.version,
  }))
  return {
    ref: { assetId: row.asset_id, version: row.version },
    kind: row.kind,
    digest: row.digest,
    dependencies,
    title: row.title,
  }
}

export async function listDeviceAssets(
  db: CatalogQueryable,
  query: PageQuery & { kind: AssetKind },
  publishedOnly = false,
): Promise<Page<DeviceAsset>> {
  if (!ASSET_KINDS.includes(query?.kind)) {
    throw validationError(`未知资产类型: ${String(query?.kind)}`, 'kind')
  }
  const normalized = normalizePageQuery(query)
  const cursor = decodeCursor(normalized.cursor, 'cursor')
  if (cursor !== undefined && cursor.length !== 2) {
    throw validationError('cursor 无法解析', 'cursor')
  }
  const result = await db.query<DeviceAssetRow>(
    `SELECT v.asset_id, v.version, v.kind, v.title, v.digest,
            COALESCE((
              SELECT jsonb_agg(
                jsonb_build_object('assetId', d.dep_asset_id, 'version', d.dep_version)
                ORDER BY d.position, d.dep_asset_id, d.dep_version
              )
              FROM lab_asset_dependency d
              WHERE d.asset_id = v.asset_id AND d.version = v.version
            ), '[]'::jsonb) AS dependencies
     FROM lab_asset_version v
     WHERE v.kind = $1
       AND ($5::boolean = false OR v.published_at IS NOT NULL)
       AND (
         $2::text IS NULL
         OR v.asset_id > $2
         OR (v.asset_id = $2 AND v.version > $3)
       )
     ORDER BY v.asset_id, v.version
     LIMIT $4`,
    [query.kind, cursor?.[0] ?? null, cursor?.[1] ?? null, normalized.limit + 1, publishedOnly],
  )
  const hasMore = result.rows.length > normalized.limit
  const rows = hasMore ? result.rows.slice(0, normalized.limit) : result.rows
  const page: Page<DeviceAsset> = { items: rows.map(mapDeviceAssetRow) }
  if (hasMore && rows.length > 0) {
    const last = rows[rows.length - 1]
    page.nextCursor = encodeCursor([last.asset_id, last.version])
  }
  return page
}

export async function uploadDeviceAsset(
  db: CatalogQueryable,
  storage: CatalogStorage | undefined,
  actor: PlatformActorContext,
  input: UploadDeviceAssetInput,
): Promise<DeviceAsset> {
  const title = input.title.trim()
  if (!title) throw validationError('资产标题不能为空', 'title')
  const body = input.file
  const header = new DataView(body.buffer, body.byteOffset, body.byteLength)
  // GLB 2.0 的 12 字节文件头和首个 JSON 数据块。
  if (
    body.byteLength < 20 ||
    header.getUint32(0, true) !== 0x46546c67 ||
    header.getUint32(4, true) !== 2 ||
    header.getUint32(8, true) !== body.byteLength ||
    header.getUint32(16, true) !== 0x4e4f534a ||
    header.getUint32(12, true) + 20 > body.byteLength
  ) {
    throw validationError('请上传完整的 GLB 2.0 模型文件', 'file')
  }
  if (storage === undefined) throw new Error('对象存储端口未注入，无法上传资产')
  const contentType = 'model/gltf-binary'
  const digest = sha256Hex(body)
  const assetId = `${input.kind}-upload-${sha256Hex(normalizeText(title)).slice(0, 16)}`
  const version = digest
  const ref: AssetRef = { assetId, version }
  const existing = await loadAssetRecord(db, ref)
  if (existing !== null) {
    if (existing.kind !== input.kind || existing.digest !== digest) {
      throw idempotencyConflictError(`上传资产版本冲突: ${assetKey(ref)}`)
    }
    return {
      ref,
      kind: existing.kind,
      digest: existing.digest,
      dependencies: existing.dependencies,
      title: existing.title,
    }
  }

  const objectKey = `platform/device-assets/${input.kind}/${assetId}/${version}`
  const stored = await storage.putObject({
    key: objectKey,
    body,
    contentType,
    metadata: { assetId, version, digest },
  })
  if (stored.digest !== digest) {
    throw new Error(`对象存储返回摘要与上传内容不一致: ${assetId}@${version}`)
  }
  const head = await storage.headObject(objectKey)
  if (head === null || head.contentLength !== body.byteLength) {
    throw new Error(`上传对象校验失败: ${objectKey}`)
  }
  const inserted = await insertAssetVersion(db, {
    assetId,
    version,
    kind: input.kind,
    title,
    digest,
    content: null,
    objectKey,
    contentType,
    byteLength: body.byteLength,
    source: null,
    publisherPlatformAccountId: actor.platformAccountId,
    publishedAt: null,
  })
  if (!inserted) {
    const raced = await loadAssetRecord(db, ref)
    if (raced === null) {
      throw new Error(`上传资产登记后不可读取: ${assetKey(ref)}`)
    }
    if (raced.kind !== input.kind || raced.digest !== digest) {
      throw idempotencyConflictError(`上传资产版本冲突: ${assetKey(ref)}`)
    }
    return {
      ref: { assetId: raced.assetId, version: raced.version },
      kind: raced.kind,
      digest: raced.digest,
      dependencies: raced.dependencies,
      title: raced.title,
    }
  }
  return {
    ref,
    kind: input.kind,
    digest,
    dependencies: [],
    title,
  }
}

export async function readDeviceAssetDelivery(
  db: CatalogQueryable,
  storage: CatalogStorage | undefined,
  assetId: Id,
  version: string,
  publishedOnly = false,
): Promise<CatalogDeviceAssetDelivery> {
  return getDeviceAssetVersion(db, storage, assetId, version, publishedOnly)
}
