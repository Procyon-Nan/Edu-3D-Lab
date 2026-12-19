import type {
  AssetKind,
  AssetRef,
  DeviceAsset,
  DeviceDefinition,
  ExperimentDesign,
  PageQuery,
} from '@edu/contracts'
import { parseDeviceDefinition } from '@edu/contracts'
import { assets, definitions } from '@edu/assets'
import { request } from '../api'
import { assetRefKey } from './shared'

const builtin = new Map(assets.map(entry => [assetRefKey(entry.ref), entry]))

export function builtinDeviceLabel(definition: DeviceDefinition): string {
  const title = definition.annotations.find(item => item.partPath.length === 0)?.text.split(/[，。；：]/)[0]
  return title ? `${title}（${definition.ref.assetId}）` : definition.ref.assetId
}

export async function listPlatformAssets(kind: AssetKind): Promise<DeviceAsset[]> {
  const entries: DeviceAsset[] = []
  const query: PageQuery & { kind: AssetKind } = { kind, limit: 100 }
  for (;;) {
    const page = await request('GET /platform/device-assets', query)
    entries.push(...page.items.filter(item => !builtin.has(assetRefKey(item.ref))))
    if (!page.nextCursor) return entries
    query.cursor = page.nextCursor
  }
}

async function assetUrl(ref: AssetRef): Promise<string> {
  const { url } = await request('GET /platform/device-assets/:id/versions/:version', undefined, {
    id: ref.assetId,
    version: ref.version,
  })
  return url
}

/** 签名地址只在视口加载模型时获取，内置外观由渲染器生成。 */
export function platformVisualUrl(ref: AssetRef): Promise<string> | undefined {
  if (!builtin.has(assetRefKey(ref))) return assetUrl(ref)
}

export type PlatformAssetCatalog = Awaited<ReturnType<typeof createPlatformAssetCatalog>>

export async function createPlatformAssetCatalog() {
  const published = await listPlatformAssets('device')
  const metadata = new Map(published.map(item => [assetRefKey(item.ref), item]))
  const byKey = new Map(definitions.map(item => [assetRefKey(item.ref), item]))
  const latest = new Map<string, DeviceAsset>()
  for (const entry of published) {
    const previous = latest.get(entry.ref.assetId)
    if (!previous || entry.ref.version.localeCompare(previous.ref.version, 'en', { numeric: true }) > 0) {
      latest.set(entry.ref.assetId, entry)
    }
  }

  function closure(roots: AssetRef[]): AssetRef[] {
    const result = new Map<string, AssetRef>()
    function visit(ref: AssetRef) {
      const key = assetRefKey(ref)
      if (result.has(key)) return
      result.set(key, ref)
      const entry = builtin.get(key) ?? metadata.get(key)
      // 上传的 GLB 是叶节点。
      entry?.dependencies.forEach(visit)
    }
    roots.forEach(visit)
    return [...result.values()]
  }

  async function prepareDevices(refs: AssetRef[]) {
    const dependencies = closure(refs).filter(ref => {
      const key = assetRefKey(ref)
      return metadata.has(key) && !byKey.has(key)
    })
    await Promise.all(dependencies.map(async ref => {
      const key = assetRefKey(ref)
      const response = await fetch(await assetUrl(ref))
      if (!response.ok) throw new Error(`读取设备 ${key} 失败（HTTP ${response.status}）`)
      const definition = parseDeviceDefinition(await response.json())
      if (assetRefKey(definition.ref) !== key) throw new Error(`设备定义与请求的版本 ${key} 不符`)
      byKey.set(key, definition)
    }))
    for (const ref of refs) {
      if (!byKey.has(assetRefKey(ref))) throw new Error(`缺少设备定义 ${assetRefKey(ref)}`)
    }
  }

  async function prepareDesign(design: ExperimentDesign) {
    const refs = design.devices.map(item => item.definition)
    for (const device of design.devices) {
      for (const override of device.partOverrides ?? []) {
        if (override.part !== null) refs.push(override.part.definition)
      }
    }
    await prepareDevices(refs)
  }

  function label(ref: AssetRef): string {
    const key = assetRefKey(ref)
    const custom = metadata.get(key)
    if (custom) return `${custom.title}（版本 ${ref.version}）`
    return builtinDeviceLabel(byKey.get(key)!)
  }

  const custom = [...latest.values()].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
  await prepareDevices(custom.map(item => item.ref))
  const options = [...definitions, ...custom].map(({ ref }) => ({
    value: assetRefKey(ref),
    label: label(ref),
  }))

  function deviceOptions(locked?: AssetRef) {
    if (!locked) return options
    const value = assetRefKey(locked)
    if (options.some(item => item.value === value)) return options
    return [{ value, label: label(locked) + ' · 已锁定' }, ...options]
  }

  return {
    prepareDevices,
    prepareDesign,
    definitions: () => [...byKey.values()],
    definition: (ref: AssetRef) => byKey.get(assetRefKey(ref)) ?? null,
    deviceOptions,
    label,
    closure,
  }
}
