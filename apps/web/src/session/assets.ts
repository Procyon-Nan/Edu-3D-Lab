import type {
  AssetEntry,
  AssetRef,
  DeviceDefinition,
  Depth,
  ExperimentDesign,
  PageQuery,
} from '@edu/contracts'
import { parseDesign, parseDeviceDefinition } from '@edu/contracts'
import {
  assets as builtinAssets,
  definitions as builtinDefinitions,
  sceneRef,
  scenes,
} from '@edu/assets'
import { requestWithAccess } from '../api'
import {
  isUnauthorized,
  makeIssue,
  summarizeError,
  type SessionIssue,
} from './errors'

export function assetRefKey(ref: AssetRef): string {
  return `${ref.assetId}@${ref.version}`
}

export interface AssetResolverOptions {
  onAccessUntil?: (until: number | null) => void
  onIssue?: (issue: SessionIssue) => void
}

export interface AssetResolver {
  readonly issues: SessionIssue[]
  definitions(): DeviceDefinition[]
  visualUrl(ref: AssetRef): Promise<string> | undefined
  loadDeviceLibrary(depth: Depth): Promise<void>
  resolveRefs(
    refs: readonly AssetRef[],
    entries?: readonly AssetEntry[],
    extraRefs?: readonly AssetRef[],
  ): Promise<void>
  resolveContent(ref: AssetRef): Promise<ExperimentDesign>
}

interface QueuedRef {
  ref: AssetRef
  entry?: AssetEntry
}

interface AssetMetadata extends AssetEntry {
  url?: string
}

function metadataFrom(entry: AssetEntry, url: string | undefined): AssetMetadata {
  const metadata: AssetMetadata = {
    ref: { assetId: entry.ref.assetId, version: entry.ref.version },
    kind: entry.kind,
    digest: entry.digest,
    dependencies: entry.dependencies.map((dep) => ({
      assetId: dep.assetId,
      version: dep.version,
    })),
  }
  if (url !== undefined) metadata.url = url
  return metadata
}

function collectDesignRefs(design: ExperimentDesign): AssetRef[] {
  const refs: AssetRef[] = []
  for (const device of design.devices) {
    refs.push(device.definition)
    for (const override of device.partOverrides ?? []) {
      if (override.part !== null) refs.push(override.part.definition)
    }
  }
  refs.push(...design.assets)
  return refs
}

export function createAssetResolver(options: AssetResolverOptions = {}): AssetResolver {
  const builtinDefinitionMap = new Map<string, DeviceDefinition>()
  for (const definition of builtinDefinitions) {
    builtinDefinitionMap.set(assetRefKey(definition.ref), definition)
  }
  const builtinAssetKeys = new Set<string>()
  for (const entry of builtinAssets) {
    builtinAssetKeys.add(assetRefKey(entry.ref))
  }
  const builtinSceneMap = new Map<string, ExperimentDesign>()
  for (const [key, scene] of Object.entries(scenes)) {
    builtinSceneMap.set(assetRefKey(sceneRef(key)), scene)
  }

  const definitionsByKey = new Map<string, DeviceDefinition>(builtinDefinitionMap)
  const processed = new Set<string>()
  const attempted = new Set<string>()
  const metadataByKey = new Map<string, AssetMetadata>()
  const issues: SessionIssue[] = []
  const issueKeys = new Set<string>()

  function recordIssue(issue: SessionIssue): void {
    if (issueKeys.has(issue.id)) return
    issueKeys.add(issue.id)
    issues.push(issue)
    options.onIssue?.(issue)
  }

  async function fetchEntryMetadata(ref: AssetRef): Promise<AssetMetadata | null> {
    try {
      const response = await requestWithAccess(
        'GET /assets/:id/versions/:version',
        undefined,
        { id: ref.assetId, version: ref.version },
      )
      options.onAccessUntil?.(response.accessUntil)
      const metadata = metadataFrom(response.data, response.data.url)
      metadataByKey.set(assetRefKey(ref), metadata)
      return metadata
    } catch (cause) {
      if (isUnauthorized(cause)) throw cause
      const summary = summarizeError(cause)
      recordIssue(
        makeIssue(
          `asset:${assetRefKey(ref)}`,
          `无法加载资源 ${assetRefKey(ref)}`,
          summary.message,
          true,
        ),
      )
      return null
    }
  }

  async function loadDeviceDefinition(
    ref: AssetRef,
    metadata: AssetMetadata,
  ): Promise<void> {
    if (metadata.url === undefined) {
      recordIssue(
        makeIssue(
          `asset:${assetRefKey(ref)}`,
          `资源 ${assetRefKey(ref)} 缺少加载地址`,
          '资源服务未返回设备定义的访问地址。',
          true,
        ),
      )
      return
    }
    let payload: unknown
    try {
      const response = await fetch(metadata.url)
      if (!response.ok) {
        throw new Error(`读取设备定义失败（HTTP ${response.status}）`)
      }
      payload = await response.json()
    } catch (cause) {
      recordIssue(
        makeIssue(
          `asset:${assetRefKey(ref)}`,
          `无法读取资源 ${assetRefKey(ref)}`,
          summarizeError(cause).message,
          true,
        ),
      )
      return
    }
    let definition: DeviceDefinition
    try {
      definition = parseDeviceDefinition(payload)
    } catch (cause) {
      recordIssue(
        makeIssue(
          `asset:${assetRefKey(ref)}`,
          `资源 ${assetRefKey(ref)} 定义无效`,
          summarizeError(cause).message,
          true,
        ),
      )
      return
    }
    if (assetRefKey(definition.ref) !== assetRefKey(ref)) {
      recordIssue(
        makeIssue(
          `asset:${assetRefKey(ref)}`,
          `资源 ${assetRefKey(ref)} 版本不匹配`,
          `资源内容声明的版本为 ${assetRefKey(definition.ref)}。`,
          true,
        ),
      )
      return
    }
    definitionsByKey.set(assetRefKey(definition.ref), definition)
    processed.add(assetRefKey(ref))
  }

  async function processOne(item: QueuedRef): Promise<AssetRef[]> {
    const key = assetRefKey(item.ref)
    if (processed.has(key) || attempted.has(key)) return []
    attempted.add(key)

    if (builtinAssetKeys.has(key)) {
      processed.add(key)
      return []
    }

    // 外观随三维部件首次显示获取短期地址。
    if (item.entry?.kind === 'visual') {
      processed.add(key)
      return []
    }
    const fetched = await fetchEntryMetadata(item.ref)
    if (fetched === null) return []
    const metadata =
      item.entry === undefined
        ? fetched
        : metadataFrom(item.entry, fetched.url)
    metadataByKey.set(key, metadata)

    const dependencies: AssetRef[] = metadata.dependencies.map((dep) => ({
      assetId: dep.assetId,
      version: dep.version,
    }))

    if (metadata.kind === 'device') {
      await loadDeviceDefinition(item.ref, metadata)
      const definition = definitionsByKey.get(key)
      if (definition !== undefined) {
        for (const visualRef of definition.visuals) processed.add(assetRefKey(visualRef))
        for (const part of definition.parts) dependencies.push(part.definition)
        for (const depthModels of Object.values(definition.models)) {
          if (depthModels === undefined) continue
          if (depthModels.behavior !== undefined) {
            dependencies.push(depthModels.behavior)
          }
          if (depthModels.electrical !== undefined) {
            dependencies.push(depthModels.electrical)
          }
          if (depthModels.mechanical !== undefined) {
            dependencies.push(depthModels.mechanical)
          }
          dependencies.push(...depthModels.libraries)
        }
      }
    } else {
      processed.add(key)
    }
    return dependencies
  }

  async function resolveQueue(initial: QueuedRef[]): Promise<void> {
    const queue = [...initial]
    const queued = new Set<string>()
    for (const item of queue) queued.add(assetRefKey(item.ref))
    while (queue.length > 0) {
      const item = queue.shift() as QueuedRef
      const next = await processOne(item)
      for (const ref of next) {
        const key = assetRefKey(ref)
        if (processed.has(key) || queued.has(key)) continue
        queued.add(key)
        queue.push({ ref })
      }
    }
  }

  async function resolveRefs(
    refs: readonly AssetRef[],
    entries?: readonly AssetEntry[],
    extraRefs: readonly AssetRef[] = [],
  ): Promise<void> {
    const entryByKey = new Map<string, AssetEntry>()
    if (entries !== undefined) {
      for (const entry of entries) entryByKey.set(assetRefKey(entry.ref), entry)
    }
    const queue: QueuedRef[] = []
    const seen = new Set<string>()
    for (const ref of [...refs, ...extraRefs]) {
      const key = assetRefKey(ref)
      if (seen.has(key)) continue
      seen.add(key)
      const entry = entryByKey.get(key)
      queue.push(entry === undefined ? { ref } : { ref, entry })
    }
    await resolveQueue(queue)
  }

  async function loadDeviceLibrary(depth: Depth): Promise<void> {
    const query: PageQuery = { limit: 100 }
    const parts: AssetRef[] = []
    for (;;) {
      const { data, accessUntil } = await requestWithAccess('GET /devices', query)
      options.onAccessUntil?.(accessUntil)
      for (const definition of data.items) {
        if (!definition.models[depth]) continue
        const key = assetRefKey(definition.ref)
        definitionsByKey.set(key, definition)
        processed.add(key)
        for (const part of definition.parts) parts.push(part.definition)
      }
      if (!data.nextCursor) break
      query.cursor = data.nextCursor
    }
    await resolveRefs(parts)
  }

  async function loadVisualUrl(ref: AssetRef): Promise<string> {
    const { data, accessUntil } = await requestWithAccess(
      'GET /assets/:id/versions/:version', undefined, { id: ref.assetId, version: ref.version },
    )
    options.onAccessUntil?.(accessUntil)
    return data.url
  }

  async function resolveContent(ref: AssetRef): Promise<ExperimentDesign> {
    const key = assetRefKey(ref)
    const builtinScene = builtinSceneMap.get(key)
    if (builtinScene !== undefined) return structuredClone(builtinScene)
    if (!processed.has(key) && !attempted.has(key)) {
      await resolveRefs([ref])
    }
    const metadata = metadataByKey.get(key)
    if (metadata === undefined || metadata.url === undefined) {
      const issue = issues.find((item) => item.id === `asset:${key}`)
      throw new Error(issue?.detail ?? `资源 ${key} 未提供可加载的内容地址`)
    }
    const response = await fetch(metadata.url)
    if (!response.ok) {
      throw new Error(`读取资源 ${key} 内容失败（HTTP ${response.status}）`)
    }
    const design = parseDesign(await response.json())
    await resolveRefs(collectDesignRefs(design))
    return design
  }

  return {
    issues,
    definitions: () => [...definitionsByKey.values()],
    visualUrl: ref => builtinAssetKeys.has(assetRefKey(ref)) ? undefined : loadVisualUrl(ref),
    loadDeviceLibrary,
    resolveRefs,
    resolveContent,
  }
}

export function designRefs(design: ExperimentDesign): AssetRef[] {
  return collectDesignRefs(design)
}
