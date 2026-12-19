import type {
  AssetRef,
  Connection,
  DeviceDefinition,
  DeviceInstance,
  Endpoint,
  ExperimentDesign,
  Id,
  ParametersMap,
  PartOverride,
} from '@edu/contracts'
import { describePin, gpioNumberOfPort, type BoardPin } from './pins'

export interface BoardInfo {
  boardId: Id
  deviceId: Id
  partPath: string[]
  definitionRef: AssetRef
  definition: DeviceDefinition
  parameters: ParametersMap
  name: string
  annotation: string | null
  pins: BoardPin[]
  libraries: AssetRef[]
}

export interface PinConnection {
  connectionId: Id
  peer: Endpoint
  peerText: string
}

export function samePartPath(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  return a.every((segment, index) => segment === b[index])
}

function pathKey(path: readonly string[]): string {
  return path.join('\u0000')
}

function isBoardDefinition(definition: DeviceDefinition): boolean {
  const assetId = definition.ref.assetId.toLowerCase()
  if (/(^|[-_])esp32([-_]|$)/.test(assetId)) return true
  const electrical = definition.ports.filter((port) => port.kind === 'electrical')
  const gpioCount = electrical.filter((port) => gpioNumberOfPort(port.id) !== null).length
  const hasPower = electrical.some((port) => /^(?:3v3|5v|vcc|vbus|vin)/i.test(port.id))
  const hasGround = electrical.some((port) => /^gnd/i.test(port.id))
  return gpioCount >= 2 && hasPower && hasGround
}

function defaultParameters(definition: DeviceDefinition): ParametersMap {
  const values: ParametersMap = {}
  for (const [key, meta] of Object.entries(definition.parameters)) {
    values[key] = meta.value
  }
  return values
}

function definitionName(definition: DeviceDefinition): { name: string; annotation: string | null } {
  const annotationEntry = definition.annotations.find((entry) => entry.partPath.length === 0)
  if (!annotationEntry) return { name: definition.ref.assetId, annotation: null }
  const short = annotationEntry.text.split(/[：:]/)[0]?.trim()
  return { name: short && short.length > 0 ? short : definition.ref.assetId, annotation: annotationEntry.text }
}

function buildBoard(
  device: DeviceInstance,
  definition: DeviceDefinition,
  partPath: string[],
  nodeParameters: ParametersMap,
  depth: ExperimentDesign['depth'],
): BoardInfo {
  const pins: BoardPin[] = definition.ports
    .filter((port) => port.kind === 'electrical')
    .map((port) => ({ id: port.id, port, meta: describePin(port) }))
  const parameters = { ...defaultParameters(definition), ...nodeParameters }
  const naming = definitionName(definition)
  const libraries = definition.models[depth]?.libraries ?? []
  return {
    boardId: device.id,
    deviceId: device.id,
    partPath,
    definitionRef: definition.ref,
    definition,
    parameters,
    name: naming.name,
    annotation: naming.annotation,
    pins,
    libraries: [...libraries],
  }
}

function findBoardInDevice(
  device: DeviceInstance,
  depth: ExperimentDesign['depth'],
  getDefinition: (ref: AssetRef) => DeviceDefinition | undefined,
): BoardInfo | null {
  const rootDefinition = getDefinition(device.definition)
  if (!rootDefinition) return null
  const overrides = new Map<string, PartOverride>()
  for (const override of device.partOverrides ?? []) {
    overrides.set(pathKey(override.partPath), override)
  }

  const visit = (
    definition: DeviceDefinition,
    partPath: string[],
    nodeParameters: ParametersMap,
  ): BoardInfo | null => {
    if (isBoardDefinition(definition)) {
      return buildBoard(device, definition, partPath, nodeParameters, depth)
    }
    for (const part of definition.parts) {
      const childPath = [...partPath, part.key]
      const override = overrides.get(pathKey(childPath))
      if (override) {
        if (override.part === null) continue
        const childDefinition = getDefinition(override.part.definition)
        if (!childDefinition) continue
        const found = visit(childDefinition, childPath, override.part.parameters)
        if (found) return found
        continue
      }
      const childDefinition = getDefinition(part.definition)
      if (!childDefinition) continue
      const found = visit(childDefinition, childPath, {})
      if (found) return found
    }
    return null
  }

  return visit(rootDefinition, [], device.parameters)
}

export function discoverBoards(
  design: ExperimentDesign,
  getDefinition: (ref: AssetRef) => DeviceDefinition | undefined,
): BoardInfo[] {
  const boards: BoardInfo[] = []
  for (const device of design.devices) {
    const board = findBoardInDevice(device, design.depth, getDefinition)
    if (board) boards.push(board)
  }
  return boards
}

export function endpointDisplay(endpoint: Endpoint): string {
  const prefix = endpoint.partPath.length > 0
    ? `${endpoint.deviceId}.${endpoint.partPath.join('.')}`
    : endpoint.deviceId
  return `${prefix} · ${endpoint.portId}`
}

export function boardConnections(
  design: ExperimentDesign,
  board: BoardInfo,
): Map<string, PinConnection[]> {
  const result = new Map<string, PinConnection[]>()
  const pinIds = new Set(board.pins.map((pin) => pin.id))
  const push = (pinId: string, connectionId: Id, peer: Endpoint): void => {
    const list = result.get(pinId)
    const entry: PinConnection = { connectionId, peer, peerText: endpointDisplay(peer) }
    if (list) list.push(entry)
    else result.set(pinId, [entry])
  }
  for (const connection of design.connections as Connection[]) {
    if (connection.kind !== 'wire') continue
    for (const side of [connection.a, connection.b] as const) {
      if (side.deviceId !== board.deviceId) continue
      if (!samePartPath(side.partPath, board.partPath)) continue
      if (!pinIds.has(side.portId)) continue
      const peer = side === connection.a ? connection.b : connection.a
      push(side.portId, connection.id, peer)
    }
  }
  return result
}
