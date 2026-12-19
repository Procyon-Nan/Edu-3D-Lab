import type {
  AssetRef,
  Connection,
  DeviceDefinition,
  DeviceDraft,
  Depth,
  ExperimentDesign,
  ParametersMap,
} from '@edu/contracts'
import { deviceDefinitionFromDraft } from '@edu/contracts'
import { dedupeRefs, deviceDirectDependencies } from '@edu/assets'
import { resolveDesignGeometry } from '@edu/device-model'
import { collectAssemblyConnections } from '@edu/engine'
import { identityPose } from './pose'
import { cloneValue } from './shared'

export const DRAFT_DEVICE_ID = 'draft-device'

export function draftDefinitionRef(deviceId: string): AssetRef {
  return { assetId: `draft-${deviceId}`, version: 'draft' }
}

export function buildDraftDefinition(draft: DeviceDraft, deviceId: string): DeviceDefinition {
  return deviceDefinitionFromDraft(cloneValue(draft), draftDefinitionRef(deviceId))
}

export function defaultDeviceParameters(definition: DeviceDefinition): ParametersMap {
  const parameters: ParametersMap = {}
  for (const [key, declaration] of Object.entries(definition.parameters)) {
    parameters[key] = declaration.value
  }
  return parameters
}

export function buildDraftDesign(
  definition: DeviceDefinition,
  depth: Depth,
  definitions: DeviceDefinition[],
  testConnections: readonly Connection[],
): ExperimentDesign {
  const design: ExperimentDesign = {
    schemaVersion: 1,
    depth,
    products: [],
    devices: [
      {
        id: DRAFT_DEVICE_ID,
        definition: definition.ref,
        transform: identityPose(),
        parameters: defaultDeviceParameters(definition),
      },
    ],
    connections: [],
    programs: [],
    initial: { environment: {}, deviceState: {} },
    assets: dedupeRefs([definition.ref, ...deviceDirectDependencies(definition)]),
  }
  const [device] = resolveDesignGeometry(design, definitions)
  design.connections = [
    ...collectAssemblyConnections(DRAFT_DEVICE_ID, device!.parts),
    ...cloneValue(testConnections),
  ]
  return design
}
