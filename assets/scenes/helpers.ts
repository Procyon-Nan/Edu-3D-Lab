import type {
  BoardProgram,
  Connection,
  DeviceInstance,
  ExperimentDesign,
  ParametersMap,
  ProductId,
  Depth,
} from '@edu/contracts'
import { definitionById } from '../definitions/index'
import { expandDeviceAssembly } from '../src/assembly'
import { sceneAssetClosure } from '../src/dependencies'

export function preinstalled(instanceId: string, definitionId: string = instanceId): Connection[] {
  const definition = definitionById[definitionId]
  if (!definition) {
    throw new Error(`Unknown definition ${definitionId}`)
  }
  return expandDeviceAssembly(instanceId, definition, definitionById)
}

export interface SceneInput {
  depth: Depth
  products: ProductId[]
  devices: DeviceInstance[]
  connections: Connection[]
  programs?: BoardProgram[]
  environment: ParametersMap
  deviceState: Record<string, ParametersMap>
}

export function createScene(input: SceneInput): ExperimentDesign {
  return {
    schemaVersion: 1,
    depth: input.depth,
    products: input.products,
    devices: input.devices,
    connections: input.connections,
    programs: input.programs ?? [],
    initial: {
      environment: input.environment,
      deviceState: input.deviceState,
    },
    assets: sceneAssetClosure(input.devices),
  }
}
