import type {
  EditCommand,
  ExperimentDesign,
  Language,
  Sources,
  TextProgram,
} from '@edu/contracts'
import { EngineError } from '../errors'
import { createChangeBuilder, type ChangeBuilder } from './change'

type ProgramWriteCommand = Extract<EditCommand, { kind: 'program.write' }>
type ProgramSelectCommand = Extract<EditCommand, { kind: 'program.select' }>

function assignLanguageSource(
  target: Sources,
  language: Language,
  source: NonNullable<Sources[Language]>,
): void {
  if (language === 'blocks') {
    target.blocks = structuredClone(source as { ubp: string })
    return
  }
  if (language === 'micropython') {
    target.micropython = structuredClone(source as TextProgram)
    return
  }
  target.arduino = structuredClone(source as TextProgram)
}

export function applyProgramWrite(
  draft: ExperimentDesign,
  command: ProgramWriteCommand,
): ChangeBuilder {
  if (!draft.devices.some((device) => device.id === command.boardId)) {
    throw new EngineError('TARGET_NOT_FOUND', `开发板设备 "${command.boardId}" 不存在`)
  }
  const source = command.sources[command.language]
  if (source === undefined) {
    throw new EngineError(
      'INVALID_COMMAND',
      `program.write 缺少 ${command.language} 来源`,
    )
  }

  const program = draft.programs.find((item) => item.boardId === command.boardId)
  if (program === undefined) {
    const sources: Sources = {}
    assignLanguageSource(sources, command.language, source)
    draft.programs.push({
      boardId: command.boardId,
      activeLanguage: command.language,
      sources,
    })
  } else {
    assignLanguageSource(program.sources, command.language, source)
  }

  const change = createChangeBuilder()
  change.boardIds.add(command.boardId)
  return change
}

export function applyProgramSelect(
  draft: ExperimentDesign,
  command: ProgramSelectCommand,
): ChangeBuilder {
  if (!draft.devices.some((device) => device.id === command.boardId)) {
    throw new EngineError('TARGET_NOT_FOUND', `开发板设备 "${command.boardId}" 不存在`)
  }
  const program = draft.programs.find((item) => item.boardId === command.boardId)
  if (program === undefined) {
    draft.programs.push({
      boardId: command.boardId,
      activeLanguage: command.language,
      sources: {},
    })
  } else {
    program.activeLanguage = command.language
  }

  const change = createChangeBuilder()
  change.boardIds.add(command.boardId)
  return change
}
