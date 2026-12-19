import {
  parseDesign,
  validateAssembly,
  type BoardProgram,
  type Connection,
  type DeviceDefinition,
  type DeviceInstance,
  type ExperimentDesign,
  type Id,
} from '@edu/contracts'
import {
  resolveDevice,
  type ResolvedDeviceDetails,
  type ResolvedPort,
} from '@edu/device-model'

export interface PreparedDesign {
  design: ExperimentDesign
  resolvedDevices: ResolvedDeviceDetails[]
}

export function prepareDesign(
  design: ExperimentDesign,
  definitions: DeviceDefinition[],
): PreparedDesign {
  const parsed = parseDesign(design)
  validateAssembly(parsed, definitions)
  const resolvedDevices = parsed.devices.map((device) =>
    resolveDevice(device, definitions, parsed.depth),
  )
  return { design: parsed, resolvedDevices }
}

function portKey(deviceId: Id, partPath: readonly string[], portId: string): string {
  return JSON.stringify([deviceId, partPath, portId])
}

export class Scene {
  readonly design: ExperimentDesign
  readonly devices: ReadonlyMap<Id, DeviceInstance>
  readonly connections: ReadonlyMap<Id, Connection>
  readonly programs: ReadonlyMap<Id, BoardProgram>
  readonly ports: ReadonlyMap<string, ResolvedPort>
  readonly resolvedDevices: readonly ResolvedDeviceDetails[]

  constructor(prepared: PreparedDesign) {
    this.design = prepared.design
    this.resolvedDevices = prepared.resolvedDevices
    this.devices = new Map(
      prepared.design.devices.map((device) => [device.id, device]),
    )
    this.connections = new Map(
      prepared.design.connections.map((connection) => [connection.id, connection]),
    )
    this.programs = new Map(
      prepared.design.programs.map((program) => [program.boardId, program]),
    )
    const ports = new Map<string, ResolvedPort>()
    for (const device of prepared.resolvedDevices) {
      for (const port of device.ports) {
        ports.set(portKey(port.deviceId, port.partPath, port.portId), port)
      }
    }
    this.ports = ports
  }
}

export function createScene(
  design: ExperimentDesign,
  definitions: DeviceDefinition[],
): Scene {
  return new Scene(prepareDesign(design, definitions))
}
