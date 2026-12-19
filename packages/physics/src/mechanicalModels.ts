import type { AssetRef } from '@edu/contracts'
import { ASSET_VERSION, mechanicals, type MechanicalModelSpec } from '@edu/assets/models'

export type {
  ColliderSpec as MechanicalColliderSpec,
  MechanicalJointSpec,
  MechanicalModelSpec,
} from '@edu/assets/models'

const models = new Map(mechanicals.map(model => [model.assetId, model.payload]))

export function findMechanicalModel(ref: AssetRef): MechanicalModelSpec | undefined {
  if (ref.version !== ASSET_VERSION) return undefined
  return models.get(ref.assetId)
}
