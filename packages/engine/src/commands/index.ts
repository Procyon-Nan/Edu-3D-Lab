import type { EditCommand, ExperimentDesign } from '@edu/contracts'
import { EngineError } from '../errors'
import {
  createChangeBuilder,
  mergeChangeBuilder,
  type ChangeBuilder,
} from './change'
import { applyConnect, applyDisconnect } from './connection'
import {
  applyDeviceAdd,
  applyDeviceMove,
  applyDeviceParameters,
  applyDeviceRemove,
} from './device'
import { applyInitialSet } from './initial'
import { applyPartSet } from './part'
import { applyProgramSelect, applyProgramWrite } from './program'
import type { CommandEnvironment } from './types'

export {
  cloneChangeBuilder,
  copyChangeSet,
  createChangeBuilder,
  mergeChangeBuilder,
  toChangeSet,
} from './change'
export type { ChangeBuilder } from './change'
export type { CommandEnvironment } from './types'

export function applyCommands(
  draft: ExperimentDesign,
  commands: readonly EditCommand[],
  env: CommandEnvironment,
): ChangeBuilder {
  const change = createChangeBuilder()
  for (const command of commands) {
    const commandChange = applyCommand(draft, command, env)
    mergeChangeBuilder(change, commandChange)
  }
  return change
}

function applyCommand(
  draft: ExperimentDesign,
  command: EditCommand,
  env: CommandEnvironment,
): ChangeBuilder {
  switch (command.kind) {
    case 'device.add':
      return applyDeviceAdd(draft, command, env)
    case 'device.remove':
      return applyDeviceRemove(draft, command)
    case 'device.move':
      return applyDeviceMove(draft, command)
    case 'device.parameters':
      return applyDeviceParameters(draft, command)
    case 'part.set':
      return applyPartSet(draft, command, env)
    case 'connect':
      return applyConnect(draft, command)
    case 'disconnect':
      return applyDisconnect(draft, command)
    case 'initial.set':
      return applyInitialSet(draft, command)
    case 'program.write':
      return applyProgramWrite(draft, command)
    case 'program.select':
      return applyProgramSelect(draft, command)
  }
  const unknown: never = command
  throw new EngineError(
    'INVALID_COMMAND',
    `未知的编辑命令类型: ${String((unknown as { kind?: unknown }).kind)}`,
  )
}
