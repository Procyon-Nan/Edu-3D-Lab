import type { Id } from '@edu/contracts'
import type { Drive, MotorSpeedDrive, ResolvedDevice } from '@edu/device-model'
import { bindMotorSpeedDrives } from '@edu/device-model'
import { endpointKey } from '@edu/circuit-solver'

export interface BoundMotorSpeedDrive {
  readonly speedDrive: MotorSpeedDrive
  readonly plusNodeId: Id
  readonly minusNodeId: Id
}

export function bindMotorSpeedDriveTargets(
  resolved: ResolvedDevice[],
  endpointNodes: ReadonlyMap<string, Id>,
): BoundMotorSpeedDrive[] {
  return bindMotorSpeedDrives(resolved).map((speedDrive) => {
    const label = `"${speedDrive.motorTarget.deviceId}" 部件 ${JSON.stringify(speedDrive.motorTarget.partPath)}`
    const plusNodeId = endpointNodes.get(
      endpointKey(speedDrive.voltagePositiveEndpoint),
    )
    if (plusNodeId === undefined) {
      throw new Error(`电机速度驱动 ${label} 缺少 M+ 节点`)
    }
    const minusNodeId = endpointNodes.get(
      endpointKey(speedDrive.voltageNegativeEndpoint),
    )
    if (minusNodeId === undefined) {
      throw new Error(`电机速度驱动 ${label} 缺少 M- 节点`)
    }
    return { speedDrive, plusNodeId, minusNodeId }
  })
}

export function motorSpeedDriveEvents(
  bindings: readonly BoundMotorSpeedDrive[],
  readVoltage: (nodeId: Id) => number,
  time: number,
): Drive[] {
  const events: Drive[] = []
  for (const binding of bindings) {
    const voltage = readVoltage(binding.plusNodeId) - readVoltage(binding.minusNodeId)
    const target = binding.speedDrive.wheelTarget
    events.push({
      target: { deviceId: target.deviceId, partPath: [...target.partPath] },
      time,
      value: binding.speedDrive.toWheelSpeed(voltage),
    })
  }
  return events
}
