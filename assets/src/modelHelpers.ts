import type { AssetRef, Depth, DeviceDefinition } from '@edu/contracts'
import { assetRef } from './refs'

export interface ModelRefsInput {
  behavior?: string
  electrical?: string
  mechanical?: string
  libraries?: AssetRef[]
}

export function buildDepthModels(input: ModelRefsInput): DeviceDefinition['models'] {
  const depths: Depth[] = ['basic', 'standard', 'advanced']
  const models: DeviceDefinition['models'] = {}
  for (const depth of depths) {
    const entry: NonNullable<DeviceDefinition['models'][Depth]> = {
      libraries: input.libraries ?? [],
    }
    if (input.behavior) {
      entry.behavior = assetRef(`behavior-${input.behavior}-${depth}`)
    }
    if (input.electrical) {
      entry.electrical = assetRef(`electrical-${input.electrical}-${depth}`)
    }
    if (input.mechanical) {
      entry.mechanical = assetRef(`mechanical-${input.mechanical}-${depth}`)
    }
    models[depth] = entry
  }
  return models
}
