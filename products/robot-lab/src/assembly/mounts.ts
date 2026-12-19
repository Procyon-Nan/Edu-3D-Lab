import type {
  AssetRef,
  DeviceDefinition,
  Id,
  MountSpec,
  PortSpec,
  Pose,
} from '@edu/contracts'
import { clonePose, composePose } from './geometry'
import type { ResolvedAssemblyDevice } from './resolve'

export interface MountPort {
  portId: string
  local: Pose
  mount: MountSpec
}

export interface ResolvedMountTarget {
  deviceId: Id
  partPath: string[]
  partWorld: Pose
  definition: DeviceDefinition
  portId: string
  local: Pose
  world: Pose
  mount: MountSpec
}

export type MechanicalPortSpec = Extract<PortSpec, { kind: 'mechanical' }>

export function listMechanicalPorts(definition: DeviceDefinition): MechanicalPortSpec[] {
  return definition.ports.filter(
    (port): port is MechanicalPortSpec => port.kind === 'mechanical',
  )
}

export function listMountPorts(definition: DeviceDefinition): MountPort[] {
  const result: MountPort[] = []
  for (const port of listMechanicalPorts(definition)) {
    if (port.mount === undefined) continue
    result.push({
      portId: port.id,
      local: clonePose(port.local),
      mount: structuredClone(port.mount),
    })
  }
  return result
}

export function findMechanicalPort(
  definition: DeviceDefinition,
  portId: string,
): MechanicalPortSpec | undefined {
  return listMechanicalPorts(definition).find((port) => port.id === portId)
}

export function listMountTargets(
  devices: readonly ResolvedAssemblyDevice[],
  options?: { editableOnly?: boolean },
): ResolvedMountTarget[] {
  const result: ResolvedMountTarget[] = []
  for (const device of devices) {
    for (const part of device.parts) {
      if (options?.editableOnly === true && !part.editable) continue
      for (const mountPort of listMountPorts(part.definition)) {
        result.push({
          deviceId: device.instance.id,
          partPath: [...part.path],
          partWorld: clonePose(part.world),
          definition: part.definition,
          portId: mountPort.portId,
          local: mountPort.local,
          world: composePose(part.world, mountPort.local),
          mount: mountPort.mount,
        })
      }
    }
  }
  return result
}

export function mountTargetKey(target: ResolvedMountTarget): string {
  return JSON.stringify([target.deviceId, target.partPath, target.portId])
}

export function definitionRefOf(definition: DeviceDefinition): AssetRef {
  return { assetId: definition.ref.assetId, version: definition.ref.version }
}
