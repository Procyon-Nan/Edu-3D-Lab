import type { AssetRef, Depth } from '@edu/contracts'

export const ASSET_VERSION = '1.0.0'
export const DISPLAY_CONFIG_VERSION = '1.0.0'

export const LIBRARY_ASSET_IDS = {
  micropython: 'library-esp32-micropython',
  arduino: 'library-esp32-arduino',
  servo: 'library-esp32-servo',
} as const

export function assetRef(assetId: string, version: string = ASSET_VERSION): AssetRef {
  return { assetId, version }
}

export function deviceRef(deviceId: string): AssetRef {
  return assetRef(deviceId)
}

export function modelAssetId(
  domain: 'behavior' | 'electrical' | 'mechanical',
  family: string,
  depth: Depth,
): string {
  return `${domain}-${family}-${depth}`
}

export function modelRef(
  domain: 'behavior' | 'electrical' | 'mechanical',
  family: string,
  depth: Depth,
): AssetRef {
  return assetRef(modelAssetId(domain, family, depth))
}

export function visualAssetId(deviceId: string): string {
  return `visual-${deviceId}`
}

export function visualRef(deviceId: string): AssetRef {
  return assetRef(visualAssetId(deviceId))
}

export function materialAssetId(materialId: string): string {
  return `material-${materialId}`
}

export function materialRef(materialId: string): AssetRef {
  return assetRef(materialAssetId(materialId))
}

export function displayConfigRef(): AssetRef {
  return assetRef('display-config', DISPLAY_CONFIG_VERSION)
}

export function libraryRef(library: keyof typeof LIBRARY_ASSET_IDS): AssetRef {
  return assetRef(LIBRARY_ASSET_IDS[library])
}

export function sceneAssetId(key: string): string {
  return `scene-${key}`
}

export function sceneRef(key: string): AssetRef {
  return assetRef(sceneAssetId(key))
}
