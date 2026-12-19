import { ContractError, ERROR_CODES } from '@edu/contracts'
import type { AssetRef, DeviceDefinition, ExperimentDesign } from '@edu/contracts'
import type { ResolvedDeviceDetails } from '@edu/device-model'
import type { CommandEnvironment } from './types'

export function definitionRefKey(ref: AssetRef): string {
  return `${ref.assetId}\u0000${ref.version}`
}

export function requireDefinition(
  env: CommandEnvironment,
  ref: AssetRef,
): DeviceDefinition {
  const definition = env.definitionIndex.get(definitionRefKey(ref))
  if (definition === undefined) {
    throw new ContractError(
      ERROR_CODES.ASSET_VERSION_MISSING,
      `未提供设备定义 ${ref.assetId}@${ref.version}`,
    )
  }
  return definition
}

export function ensureInstalledAssets(
  design: ExperimentDesign,
  resolved: ResolvedDeviceDetails,
): void {
  const seen = new Set(design.assets.map(definitionRefKey))
  const append = (ref: AssetRef): void => {
    const key = definitionRefKey(ref)
    if (seen.has(key)) {
      return
    }
    seen.add(key)
    design.assets.push({ assetId: ref.assetId, version: ref.version })
  }
  for (const part of resolved.parts) {
    append(part.definition.ref)
    for (const library of part.model.libraries) {
      append(library)
    }
  }
}
