import type { EditCommand, ExperimentDesign } from '@edu/contracts'
import { resolveDevice } from '@edu/device-model'
import { EngineError } from '../errors'
import { collectAssemblyConnections } from './assembly'
import { createChangeBuilder, type ChangeBuilder } from './change'
import { ensureInstalledAssets } from './shared'
import type { CommandEnvironment } from './types'

type DeviceAddCommand = Extract<EditCommand, { kind: 'device.add' }>
type DeviceRemoveCommand = Extract<EditCommand, { kind: 'device.remove' }>
type DeviceMoveCommand = Extract<EditCommand, { kind: 'device.move' }>
type DeviceParametersCommand = Extract<EditCommand, { kind: 'device.parameters' }>

export function applyDeviceAdd(
  draft: ExperimentDesign,
  command: DeviceAddCommand,
  env: CommandEnvironment,
): ChangeBuilder {
  const device = structuredClone(command.device)
  if (draft.devices.some((existing) => existing.id === device.id)) {
    throw new EngineError('DUPLICATE_ID', `设备实例 ID "${device.id}" 已存在`)
  }
  const resolved = resolveDevice(device, env.definitions, draft.depth)
  const addedConnections = collectAssemblyConnections(device.id, resolved.parts)
  const connectionIds = new Set(draft.connections.map((connection) => connection.id))
  for (const connection of addedConnections) {
    if (connectionIds.has(connection.id)) {
      throw new EngineError('DUPLICATE_ID', `连接 ID "${connection.id}" 已存在`)
    }
    connectionIds.add(connection.id)
  }

  draft.devices.push(device)
  for (const connection of addedConnections) {
    draft.connections.push(connection)
  }
  ensureInstalledAssets(draft, resolved)

  const change = createChangeBuilder()
  change.deviceIds.add(device.id)
  for (const connection of addedConnections) {
    change.connectionIds.add(connection.id)
  }
  change.topologyChanged = true
  return change
}

export function applyDeviceRemove(
  draft: ExperimentDesign,
  command: DeviceRemoveCommand,
): ChangeBuilder {
  const deviceIndex = draft.devices.findIndex((device) => device.id === command.deviceId)
  if (deviceIndex === -1) {
    throw new EngineError('TARGET_NOT_FOUND', `设备 "${command.deviceId}" 不存在`)
  }
  draft.devices.splice(deviceIndex, 1)

  const change = createChangeBuilder()
  change.deviceIds.add(command.deviceId)

  const keptConnections = []
  for (const connection of draft.connections) {
    if (
      connection.a.deviceId === command.deviceId ||
      connection.b.deviceId === command.deviceId
    ) {
      change.connectionIds.add(connection.id)
    } else {
      keptConnections.push(connection)
    }
  }
  draft.connections = keptConnections

  const programIndex = draft.programs.findIndex(
    (program) => program.boardId === command.deviceId,
  )
  if (programIndex !== -1) {
    draft.programs.splice(programIndex, 1)
    change.boardIds.add(command.deviceId)
  }
  if (Object.hasOwn(draft.initial.deviceState, command.deviceId)) {
    const nextState = { ...draft.initial.deviceState }
    delete nextState[command.deviceId]
    draft.initial = { ...draft.initial, deviceState: nextState }
  }

  change.topologyChanged = true
  return change
}

export function applyDeviceMove(
  draft: ExperimentDesign,
  command: DeviceMoveCommand,
): ChangeBuilder {
  const device = draft.devices.find((item) => item.id === command.deviceId)
  if (device === undefined) {
    throw new EngineError('TARGET_NOT_FOUND', `设备 "${command.deviceId}" 不存在`)
  }
  device.transform = structuredClone(command.pose)

  const change = createChangeBuilder()
  change.deviceIds.add(device.id)
  return change
}

export function applyDeviceParameters(
  draft: ExperimentDesign,
  command: DeviceParametersCommand,
): ChangeBuilder {
  const device = draft.devices.find((item) => item.id === command.deviceId)
  if (device === undefined) {
    throw new EngineError('TARGET_NOT_FOUND', `设备 "${command.deviceId}" 不存在`)
  }
  device.parameters = {
    ...device.parameters,
    ...structuredClone(command.values),
  }

  const change = createChangeBuilder()
  change.deviceIds.add(device.id)
  return change
}
