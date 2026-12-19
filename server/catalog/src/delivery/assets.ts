import type {
  AssetEntry,
  AssetRef,
  Id,
} from '@edu/contracts'
import type { AccessEvaluator } from '../access'
import {
  assetLabel,
  loadAssetRecord,
  toAssetEntry,
} from '../assets/store'
import {
  assetContentUnavailableError,
  assetVersionMissingError,
  forbiddenError,
  notFoundError,
} from '../errors'
import { setTenantContext } from '../db'
import type {
  CatalogActor,
  CatalogAssetDelivery,
  CatalogQueryable,
  CatalogStorage,
} from '../types'

export const DOWNLOAD_URL_TTL_SECONDS = 300

export async function resolveAssetUrl(
  storage: CatalogStorage | undefined,
  record: {
    assetId: Id
    version: string
    objectKey: string | null
    content: unknown
  },
  expiresInSeconds: number,
): Promise<string> {
  if (record.objectKey !== null) {
    if (storage === undefined) {
      throw new Error(`对象存储端口未注入，无法生成访问地址: ${record.objectKey}`)
    }
    return storage.createDownloadUrl(record.objectKey, expiresInSeconds)
  }
  if (record.content !== null) {
    const json = JSON.stringify(record.content)
    return `data:application/json;base64,${Buffer.from(json, 'utf8').toString('base64')}`
  }
  throw assetContentUnavailableError({ assetId: record.assetId, version: record.version })
}

export async function getAssetVersionDelivery(
  db: CatalogQueryable,
  access: AccessEvaluator,
  storage: CatalogStorage | undefined,
  actor: CatalogActor,
  assetId: Id,
  version: string,
  now: () => Date,
): Promise<CatalogAssetDelivery> {
  const ref: AssetRef = { assetId, version }
  const record = await loadAssetRecord(db, ref)
  if (record === null) {
    throw assetVersionMissingError([assetLabel(ref)])
  }
  if ('platformAccountId' in actor) {
    const isDeviceAuthor = actor.roles.includes('device-author')
    const isContentAuthor = actor.roles.includes('content-author')
    if (!isDeviceAuthor && !isContentAuthor) {
      throw forbiddenError('缺少平台资产访问角色')
    }
    if (!isDeviceAuthor && isContentAuthor && record.publishedAt === null) {
      throw forbiddenError('未发布资产版本仅设备制作人员可访问')
    }
    const url = await resolveAssetUrl(storage, record, DOWNLOAD_URL_TTL_SECONDS)
    return { ...toAssetEntry(record), url }
  }

  await setTenantContext(db, actor.tenantId)
  if (record.publishedAt === null) {
    throw forbiddenError('资产版本尚未发布')
  }
  const accessCheck = await access.assetAccess(actor, ref)
  let expiresInSeconds = DOWNLOAD_URL_TTL_SECONDS
  if (accessCheck.accessUntil !== null) {
    const remainingMs = Date.parse(accessCheck.accessUntil) - now().getTime()
    const capped = Math.min(DOWNLOAD_URL_TTL_SECONDS, Math.floor(remainingMs / 1000))
    if (capped < 1) {
      throw forbiddenError('授权有效期不足，无法生成访问地址')
    }
    expiresInSeconds = capped
  }
  const url = await resolveAssetUrl(storage, record, expiresInSeconds)
  return { ...toAssetEntry(record), url }
}

export async function getDeviceAssetVersion(
  db: CatalogQueryable,
  storage: CatalogStorage | undefined,
  assetId: Id,
  version: string,
  publishedOnly = false,
): Promise<AssetEntry & { title: string; url: string }> {
  const ref: AssetRef = { assetId, version }
  const record = await loadAssetRecord(db, ref)
  if (record === null) {
    throw notFoundError(`资产版本不存在: ${assetLabel(ref)}`)
  }
  if (publishedOnly && record.publishedAt === null) {
    throw forbiddenError('未发布资产仅设备制作人员可访问')
  }
  const url = await resolveAssetUrl(storage, record, DOWNLOAD_URL_TTL_SECONDS)
  return {
    ...toAssetEntry(record),
    title: record.title,
    url,
  }
}
