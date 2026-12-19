import type { AssetRef, Id } from '@edu/contracts'
import { formatPartPath } from './path'

export type DeviceModelErrorCode =
  | 'ASSET_NOT_FOUND'
  | 'MODEL_NOT_AVAILABLE'
  | 'CYCLIC_ASSEMBLY'
  | 'INVALID_PART_OVERRIDE'
  | 'INVALID_PARAMETER'
  | 'INVALID_MOTOR_PARAMETER'
  | 'UNKNOWN_BEHAVIOR'
  | 'MISSING_MODEL_REFERENCE'
  | 'MISSING_COUPLING_PORT'
  | 'DEVICE_NOT_FOUND'
  | 'PART_NOT_FOUND'
  | 'PORT_NOT_FOUND'
  | 'PORT_KIND_MISMATCH'
  | 'MOUNT_NOT_FOUND'
  | 'INVALID_CHANNEL_ID'
  | 'INVALID_BEHAVIOR_INPUT'

export interface DeviceModelErrorInit {
  code: DeviceModelErrorCode
  message: string
  deviceId?: Id | undefined
  partPath?: readonly string[] | undefined
  portId?: string | undefined
  assetRef?: AssetRef | undefined
}

export class DeviceModelError extends Error {
  readonly code: DeviceModelErrorCode
  readonly deviceId: Id | undefined
  readonly partPath: readonly string[]
  readonly portId: string | undefined
  readonly assetRef: AssetRef | undefined

  constructor(init: DeviceModelErrorInit) {
    super(init.message)
    this.name = 'DeviceModelError'
    this.code = init.code
    this.deviceId = init.deviceId
    this.partPath = init.partPath === undefined ? [] : [...init.partPath]
    this.portId = init.portId
    this.assetRef = init.assetRef
  }
}

export function locationLabel(deviceId: Id, partPath: readonly string[], portId?: string): string {
  const port = portId === undefined ? '' : ` 端口 "${portId}"`
  return `设备 "${deviceId}" 部件 ${formatPartPath(partPath)}${port}`
}
