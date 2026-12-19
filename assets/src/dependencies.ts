import type { AssetRef, DeviceDefinition, DeviceInstance } from '@edu/contracts'
import { definitionById } from '../definitions/index'
import { behaviors, electricals, mechanicals } from '../definitions/models'
import { visualModels } from '../materials/visuals'
import { materialById } from '../materials/materials'
import { assetRef, materialRef, visualAssetId } from './refs'

const modelAssetIds = new Set<string>([
  ...behaviors.map((item) => item.assetId),
  ...electricals.map((item) => item.assetId),
  ...mechanicals.map((item) => item.assetId),
])

export function deviceModelRefs(definition: DeviceDefinition): AssetRef[] {
  const refs: AssetRef[] = []
  for (const depth of ['basic', 'standard', 'advanced'] as const) {
    const entry = definition.models[depth]
    if (!entry) {
      continue
    }
    if (entry.behavior) refs.push(entry.behavior)
    if (entry.electrical) refs.push(entry.electrical)
    if (entry.mechanical) refs.push(entry.mechanical)
    refs.push(...entry.libraries)
  }
  return refs
}

export function deviceDirectDependencies(definition: DeviceDefinition): AssetRef[] {
  return dedupeRefs([
    ...definition.parts.map((part) => part.definition),
    ...definition.visuals,
    ...deviceModelRefs(definition),
  ])
}

export function dedupeRefs(refs: AssetRef[]): AssetRef[] {
  const seen = new Map<string, AssetRef>()
  for (const ref of refs) {
    seen.set(`${ref.assetId}@${ref.version}`, ref)
  }
  return [...seen.values()].sort((a, b) =>
    a.assetId === b.assetId ? a.version.localeCompare(b.version) : a.assetId.localeCompare(b.assetId),
  )
}

function visualDependencies(visualAssetIdValue: string): AssetRef[] {
  const visual = visualModels[visualAssetIdValue]
  const materialsUsed = new Set<string>()
  for (const primitive of visual.primitives) {
    materialsUsed.add(primitive.materialId)
  }
  for (const label of visual.labels) {
    materialsUsed.add(label.materialId ?? 'silkscreen-white')
  }
  return [...materialsUsed].sort().map((materialId) => {
    if (!materialById[materialId]) {
      throw new Error(`Visual ${visualAssetIdValue} references unknown material ${materialId}`)
    }
    return materialRef(materialId)
  })
}

export function collectAssetClosure(
  initialRefs: AssetRef[],
  definitions: DeviceDefinition[] = Object.values(definitionById),
): AssetRef[] {
  const definitionMap = new Map(definitions.map((definition) => [definition.ref.assetId, definition]))
  const collected = new Map<string, AssetRef>()
  const queue: AssetRef[] = [...initialRefs]

  while (queue.length > 0) {
    const ref = queue.shift() as AssetRef
    const key = `${ref.assetId}@${ref.version}`
    if (collected.has(key)) {
      continue
    }
    collected.set(key, ref)

    const definition = definitionMap.get(ref.assetId)
    if (definition) {
      queue.push(...deviceDirectDependencies(definition))
      continue
    }

    if (ref.assetId.startsWith('visual-')) {
      if (!visualModels[ref.assetId]) {
        throw new Error(`Unknown visual asset ${ref.assetId}`)
      }
      queue.push(...visualDependencies(ref.assetId))
      continue
    }

    if (ref.assetId.startsWith('material-')) {
      const materialId = ref.assetId.slice('material-'.length)
      if (!materialById[materialId]) {
        throw new Error(`Unknown material asset ${ref.assetId}`)
      }
      continue
    }

    if (ref.assetId.startsWith('library-')) {
      continue
    }

    if (modelAssetIds.has(ref.assetId)) {
      continue
    }

    throw new Error(`Unknown asset reference ${ref.assetId}@${ref.version}`)
  }

  return dedupeRefs([...collected.values()])
}

export function sceneAssetClosure(devices: DeviceInstance[], extraRefs: AssetRef[] = []): AssetRef[] {
  const initial = devices.map((device) => device.definition)
  return collectAssetClosure([...initial, ...extraRefs])
}

export function visualRefForDevice(deviceId: string): AssetRef {
  const assetId = visualAssetId(deviceId)
  if (!visualModels[assetId]) {
    throw new Error(`Unknown visual asset ${assetId}`)
  }
  return assetRef(assetId)
}
