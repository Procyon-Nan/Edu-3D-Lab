import type { EditCommand, ExperimentDesign } from '@edu/contracts'
import { EngineError } from '../errors'
import { createChangeBuilder, type ChangeBuilder } from './change'

type ConnectCommand = Extract<EditCommand, { kind: 'connect' }>
type DisconnectCommand = Extract<EditCommand, { kind: 'disconnect' }>

export function applyConnect(
  draft: ExperimentDesign,
  command: ConnectCommand,
): ChangeBuilder {
  const connection = structuredClone(command.connection)
  if (draft.connections.some((item) => item.id === connection.id)) {
    throw new EngineError('DUPLICATE_ID', `连接 ID "${connection.id}" 已存在`)
  }
  draft.connections.push(connection)

  const change = createChangeBuilder()
  change.connectionIds.add(connection.id)
  change.topologyChanged = true
  return change
}

export function applyDisconnect(
  draft: ExperimentDesign,
  command: DisconnectCommand,
): ChangeBuilder {
  const index = draft.connections.findIndex(
    (connection) => connection.id === command.connectionId,
  )
  if (index === -1) {
    throw new EngineError('TARGET_NOT_FOUND', `连接 "${command.connectionId}" 不存在`)
  }
  draft.connections.splice(index, 1)

  const change = createChangeBuilder()
  change.connectionIds.add(command.connectionId)
  change.topologyChanged = true
  return change
}
