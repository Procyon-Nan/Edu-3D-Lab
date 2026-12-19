import type { EditCommand, ExperimentDesign } from '@edu/contracts'
import { createChangeBuilder, type ChangeBuilder } from './change'

type InitialSetCommand = Extract<EditCommand, { kind: 'initial.set' }>

export function applyInitialSet(
  draft: ExperimentDesign,
  command: InitialSetCommand,
): ChangeBuilder {
  draft.initial = structuredClone(command.initial)
  return createChangeBuilder()
}
