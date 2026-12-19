import {
  expectArray,
  expectBase64,
  expectBoolean,
  expectEnum,
  expectLiteral,
  expectNonNegativeInteger,
  expectNumber,
  expectObject,
  expectString,
  expectStringArray,
  expectTimestamp,
  fail,
  hasOwn,
  indexPath,
  joinPath,
  rejectUnknownKeys,
  requireKeys,
} from './validation'
import {
  LANGUAGES,
  parseConnectionAt,
  parseDeviceInstanceAt,
  parseTargetAt,
  parseTextProgramAt,
  type Connection,
  type DeviceInstance,
  type Id,
  type Language,
  type Sources,
  type Target,
} from './project'
import {
  parseChangeSetAt,
  parseEditCommandAt,
  type ChangeSet,
  type EditCommand,
} from './commands'
import {
  RUN_ACTIONS,
  RUN_STATES,
  parseDiagnosticAt,
  parseMeasurementWindowAt,
  parseRunAckAt,
  type Diagnostic,
  type MeasurementWindow,
  type RunAck,
  type RunAction,
  type RunState,
} from './simulation'

export type AssistantTarget =
  | { kind: 'project'; projectId: Id }
  | { kind: 'template'; templateId: Id }

export interface ConversationView {
  conversationId: Id
  target: AssistantTarget
  title: string
  updatedAt: string
}

export type KnowledgeToolName = 'device.lookup' | 'course.read' | 'knowledge.search'

export interface HistoryTurn {
  turnId: Id
  createdAt: string
  message: string
  reply: string
  status: 'running' | 'complete' | 'cancelled' | 'failed'
  steps: {
    callId: Id
    tool: ToolCall['tool'] | KnowledgeToolName
    summary: string
    runId?: Id
  }[]
}

export interface TurnRequest {
  conversationId: Id
  sessionId: Id
  target: AssistantTarget
  mode: 'guide' | 'operate'
  editSeq: number
  message: string
}

export interface CallKey {
  conversationId: Id
  sessionId: Id
  target: AssistantTarget
  turnId: Id
  callId: Id
}

export type ToolCall = CallKey & { editSeq: number } & (
  | { tool: 'scene.inspect'; input: { target?: Target } }
  | { tool: 'run.inspect'; input: { boardId?: Id } }
  | {
      tool: 'signals.read'
      input: { runId: Id; channelIds: Id[]; from: number; until: number }
    }
  | { tool: 'program.read'; input: { boardId: Id; language: Language } }
  | { tool: 'view.highlight'; input: { target: Target } }
  | {
      tool: 'design.edit'
      input: Exclude<EditCommand, { kind: 'program.write' | 'program.select' }>
    }
  | {
      tool: 'program.edit'
      input: Extract<EditCommand, { kind: 'program.write' | 'program.select' }>
    }
  | { tool: 'run.control'; input: RunAction }
)

export type SceneExcerpt = { devices: DeviceInstance[]; connections: Connection[] }

export interface RunExcerpt {
  state: RunState
  runId: Id | null
  runEditSeq: number | null
  channels: { channelId: Id; target: Target; unit: string; from: number; until: number }[]
  diagnostics: Diagnostic[]
  logs: { boardId: Id; time: number; text: string }[]
}

export type ProgramExcerpt = {
  [L in Language]: { boardId: Id; language: L; source: NonNullable<Sources[L]> }
}[Language]

export type ToolOutput = {
  'scene.inspect': SceneExcerpt
  'run.inspect': RunExcerpt
  'signals.read': MeasurementWindow[]
  'program.read': ProgramExcerpt
  'view.highlight': null
  'design.edit': ChangeSet
  'program.edit': ChangeSet
  'run.control': RunAck
}

export type ToolResult = CallKey & { editSeq: number } & (
  | {
      [K in ToolCall['tool']]: { ok: true; tool: K; result: ToolOutput[K] }
    }[ToolCall['tool']]
  | { ok: false; code: string; message: string }
)

export type AgentEvent = { conversationId: Id; turnId: Id; seq: number } & (
  | { kind: 'started' }
  | { kind: 'text'; delta: string }
  | { kind: 'tool'; call: ToolCall }
  | { kind: 'knowledge'; callId: Id; tool: KnowledgeToolName; summary: string }
  | { kind: 'end'; outcome: 'complete' | 'cancelled'; completedCalls: Id[] }
  | {
      kind: 'end'
      outcome: 'failed'
      completedCalls: Id[]
      reason: { code: string; message: string }
    }
)

export type ReviewJob = { jobId: Id; tenantId: Id; kind: 'review'; targetId: Id }

export type ReviewStatus = { jobId: Id } & (
  | { status: 'pending' | 'running' }
  | { status: 'completed'; draft: ReviewDraft }
  | { status: 'failed'; message: string }
)

export type ReviewDraft = {
  projectId: Id
  items: ReviewItem[]
}

export type ReviewItem = { criterionId: Id } & (
  | {
      status: 'suggested'
      suggestedScore: number
      feedback: string
      evidence: { source: string; observation: string }[]
    }
  | { status: 'needsVerification'; reason: string }
)

export const TOOL_NAMES: readonly ToolCall['tool'][] = [
  'scene.inspect',
  'run.inspect',
  'signals.read',
  'program.read',
  'view.highlight',
  'design.edit',
  'program.edit',
  'run.control',
]

export const KNOWLEDGE_TOOL_NAMES: readonly KnowledgeToolName[] = [
  'device.lookup',
  'course.read',
  'knowledge.search',
]

const ALL_TOOL_NAMES: readonly (ToolCall['tool'] | KnowledgeToolName)[] = [
  ...TOOL_NAMES,
  ...KNOWLEDGE_TOOL_NAMES,
]

export function parseAssistantTargetAt(value: unknown, path: string): AssistantTarget {
  const object = expectObject(value, path)
  requireKeys(object, ['kind'], path)
  const kindPath = joinPath(path, 'kind')
  const kind = expectString(object.kind, kindPath)
  if (kind === 'project') {
    rejectUnknownKeys(object, ['kind', 'projectId'], path)
    requireKeys(object, ['projectId'], path)
    return {
      kind,
      projectId: expectString(object.projectId, joinPath(path, 'projectId')),
    }
  }
  if (kind === 'template') {
    rejectUnknownKeys(object, ['kind', 'templateId'], path)
    requireKeys(object, ['templateId'], path)
    return {
      kind,
      templateId: expectString(object.templateId, joinPath(path, 'templateId')),
    }
  }
  fail('INVALID_INPUT', kindPath, `未知的助手目标类型: ${kind}`)
}

export function parseConversationViewAt(value: unknown, path: string): ConversationView {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['conversationId', 'target', 'title', 'updatedAt'], path)
  requireKeys(object, ['conversationId', 'target', 'title', 'updatedAt'], path)
  return {
    conversationId: expectString(object.conversationId, joinPath(path, 'conversationId')),
    target: parseAssistantTargetAt(object.target, joinPath(path, 'target')),
    title: expectString(object.title, joinPath(path, 'title')),
    updatedAt: expectTimestamp(object.updatedAt, joinPath(path, 'updatedAt')),
  }
}

export function parseHistoryTurnAt(value: unknown, path: string): HistoryTurn {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['turnId', 'createdAt', 'message', 'reply', 'status', 'steps'],
    path,
  )
  requireKeys(
    object,
    ['turnId', 'createdAt', 'message', 'reply', 'status', 'steps'],
    path,
  )
  const stepsPath = joinPath(path, 'steps')
  const stepItems = expectArray(object.steps, stepsPath)
  const steps = stepItems.map((item, index) => {
    const itemPath = indexPath(stepsPath, index)
    const stepObject = expectObject(item, itemPath)
    rejectUnknownKeys(stepObject, ['callId', 'tool', 'summary', 'runId'], itemPath)
    requireKeys(stepObject, ['callId', 'tool', 'summary'], itemPath)
    const step: HistoryTurn['steps'][number] = {
      callId: expectString(stepObject.callId, joinPath(itemPath, 'callId')),
      tool: expectEnum(stepObject.tool, joinPath(itemPath, 'tool'), ALL_TOOL_NAMES),
      summary: expectString(stepObject.summary, joinPath(itemPath, 'summary')),
    }
    if (hasOwn(stepObject, 'runId')) {
      step.runId = expectString(stepObject.runId, joinPath(itemPath, 'runId'))
    }
    return step
  })
  return {
    turnId: expectString(object.turnId, joinPath(path, 'turnId')),
    createdAt: expectTimestamp(object.createdAt, joinPath(path, 'createdAt')),
    message: expectString(object.message, joinPath(path, 'message')),
    reply: expectString(object.reply, joinPath(path, 'reply')),
    status: expectEnum(object.status, joinPath(path, 'status'), [
      'running',
      'complete',
      'cancelled',
      'failed',
    ] as const),
    steps,
  }
}

export function parseTurnRequestAt(value: unknown, path: string): TurnRequest {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['conversationId', 'sessionId', 'target', 'mode', 'editSeq', 'message'],
    path,
  )
  requireKeys(
    object,
    ['conversationId', 'sessionId', 'target', 'mode', 'editSeq', 'message'],
    path,
  )
  return {
    conversationId: expectString(object.conversationId, joinPath(path, 'conversationId')),
    sessionId: expectString(object.sessionId, joinPath(path, 'sessionId')),
    target: parseAssistantTargetAt(object.target, joinPath(path, 'target')),
    mode: expectEnum(object.mode, joinPath(path, 'mode'), ['guide', 'operate'] as const),
    editSeq: expectNonNegativeInteger(object.editSeq, joinPath(path, 'editSeq')),
    message: expectString(object.message, joinPath(path, 'message')),
  }
}

export function parseCallKeyAt(value: unknown, path: string): CallKey {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['conversationId', 'sessionId', 'target', 'turnId', 'callId'],
    path,
  )
  requireKeys(
    object,
    ['conversationId', 'sessionId', 'target', 'turnId', 'callId'],
    path,
  )
  return {
    conversationId: expectString(object.conversationId, joinPath(path, 'conversationId')),
    sessionId: expectString(object.sessionId, joinPath(path, 'sessionId')),
    target: parseAssistantTargetAt(object.target, joinPath(path, 'target')),
    turnId: expectString(object.turnId, joinPath(path, 'turnId')),
    callId: expectString(object.callId, joinPath(path, 'callId')),
  }
}

export function parseToolCallAt(value: unknown, path: string): ToolCall {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    [
      'conversationId',
      'sessionId',
      'target',
      'turnId',
      'callId',
      'editSeq',
      'tool',
      'input',
    ],
    path,
  )
  requireKeys(
    object,
    [
      'conversationId',
      'sessionId',
      'target',
      'turnId',
      'callId',
      'editSeq',
      'tool',
      'input',
    ],
    path,
  )
  const base = {
    conversationId: expectString(object.conversationId, joinPath(path, 'conversationId')),
    sessionId: expectString(object.sessionId, joinPath(path, 'sessionId')),
    target: parseAssistantTargetAt(object.target, joinPath(path, 'target')),
    turnId: expectString(object.turnId, joinPath(path, 'turnId')),
    callId: expectString(object.callId, joinPath(path, 'callId')),
    editSeq: expectNonNegativeInteger(object.editSeq, joinPath(path, 'editSeq')),
  }
  const toolPath = joinPath(path, 'tool')
  const toolText = expectString(object.tool, toolPath)
  if (!(TOOL_NAMES as readonly string[]).includes(toolText)) {
    fail('UNSUPPORTED_MESSAGE', toolPath, `未知的工具名称: ${toolText}`)
  }
  const tool = toolText as ToolCall['tool']
  const inputPath = joinPath(path, 'input')
  if (tool === 'scene.inspect') {
    const inputObject = expectObject(object.input, inputPath)
    rejectUnknownKeys(inputObject, ['target'], inputPath)
    const input: { target?: Target } = {}
    if (hasOwn(inputObject, 'target')) {
      input.target = parseTargetAt(inputObject.target, joinPath(inputPath, 'target'))
    }
    return { ...base, tool, input }
  }
  if (tool === 'run.inspect') {
    const inputObject = expectObject(object.input, inputPath)
    rejectUnknownKeys(inputObject, ['boardId'], inputPath)
    const input: { boardId?: Id } = {}
    if (hasOwn(inputObject, 'boardId')) {
      input.boardId = expectString(inputObject.boardId, joinPath(inputPath, 'boardId'))
    }
    return { ...base, tool, input }
  }
  if (tool === 'signals.read') {
    const inputObject = expectObject(object.input, inputPath)
    rejectUnknownKeys(inputObject, ['runId', 'channelIds', 'from', 'until'], inputPath)
    requireKeys(inputObject, ['runId', 'channelIds', 'from', 'until'], inputPath)
    return {
      ...base,
      tool,
      input: {
        runId: expectString(inputObject.runId, joinPath(inputPath, 'runId')),
        channelIds: expectStringArray(
          inputObject.channelIds,
          joinPath(inputPath, 'channelIds'),
        ),
        from: expectNumber(inputObject.from, joinPath(inputPath, 'from')),
        until: expectNumber(inputObject.until, joinPath(inputPath, 'until')),
      },
    }
  }
  if (tool === 'program.read') {
    const inputObject = expectObject(object.input, inputPath)
    rejectUnknownKeys(inputObject, ['boardId', 'language'], inputPath)
    requireKeys(inputObject, ['boardId', 'language'], inputPath)
    return {
      ...base,
      tool,
      input: {
        boardId: expectString(inputObject.boardId, joinPath(inputPath, 'boardId')),
        language: expectEnum(
          inputObject.language,
          joinPath(inputPath, 'language'),
          LANGUAGES,
        ),
      },
    }
  }
  if (tool === 'view.highlight') {
    const inputObject = expectObject(object.input, inputPath)
    rejectUnknownKeys(inputObject, ['target'], inputPath)
    requireKeys(inputObject, ['target'], inputPath)
    return {
      ...base,
      tool,
      input: {
        target: parseTargetAt(inputObject.target, joinPath(inputPath, 'target')),
      },
    }
  }
  if (tool === 'design.edit') {
    const input = parseEditCommandAt(object.input, inputPath)
    if (input.kind === 'program.write' || input.kind === 'program.select') {
      fail(
        'INVALID_INPUT',
        joinPath(inputPath, 'kind'),
        `工具 design.edit 不接受命令 ${input.kind}`,
      )
    }
    return { ...base, tool, input }
  }
  if (tool === 'program.edit') {
    const input = parseEditCommandAt(object.input, inputPath)
    if (input.kind !== 'program.write' && input.kind !== 'program.select') {
      fail(
        'INVALID_INPUT',
        joinPath(inputPath, 'kind'),
        `工具 program.edit 只接受 program.write 或 program.select`,
      )
    }
    return { ...base, tool, input }
  }
  return {
    ...base,
    tool: 'run.control',
    input: expectEnum(object.input, inputPath, RUN_ACTIONS),
  }
}

export function parseSceneExcerptAt(value: unknown, path: string): SceneExcerpt {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['devices', 'connections'], path)
  requireKeys(object, ['devices', 'connections'], path)
  const devicesPath = joinPath(path, 'devices')
  const deviceItems = expectArray(object.devices, devicesPath)
  const connectionsPath = joinPath(path, 'connections')
  const connectionItems = expectArray(object.connections, connectionsPath)
  return {
    devices: deviceItems.map((item, index) =>
      parseDeviceInstanceAt(item, indexPath(devicesPath, index)),
    ),
    connections: connectionItems.map((item, index) =>
      parseConnectionAt(item, indexPath(connectionsPath, index)),
    ),
  }
}

export function parseRunExcerptAt(value: unknown, path: string): RunExcerpt {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['state', 'runId', 'runEditSeq', 'channels', 'diagnostics', 'logs'],
    path,
  )
  requireKeys(
    object,
    ['state', 'runId', 'runEditSeq', 'channels', 'diagnostics', 'logs'],
    path,
  )
  const runIdPath = joinPath(path, 'runId')
  const runEditSeqPath = joinPath(path, 'runEditSeq')
  const channelsPath = joinPath(path, 'channels')
  const channelItems = expectArray(object.channels, channelsPath)
  const channels = channelItems.map((item, index) => {
    const itemPath = indexPath(channelsPath, index)
    const channelObject = expectObject(item, itemPath)
    rejectUnknownKeys(
      channelObject,
      ['channelId', 'target', 'unit', 'from', 'until'],
      itemPath,
    )
    requireKeys(
      channelObject,
      ['channelId', 'target', 'unit', 'from', 'until'],
      itemPath,
    )
    return {
      channelId: expectString(channelObject.channelId, joinPath(itemPath, 'channelId')),
      target: parseTargetAt(channelObject.target, joinPath(itemPath, 'target')),
      unit: expectString(channelObject.unit, joinPath(itemPath, 'unit')),
      from: expectNumber(channelObject.from, joinPath(itemPath, 'from')),
      until: expectNumber(channelObject.until, joinPath(itemPath, 'until')),
    }
  })
  const diagnosticsPath = joinPath(path, 'diagnostics')
  const diagnosticItems = expectArray(object.diagnostics, diagnosticsPath)
  const diagnostics = diagnosticItems.map((item, index) =>
    parseDiagnosticAt(item, indexPath(diagnosticsPath, index)),
  )
  const logsPath = joinPath(path, 'logs')
  const logItems = expectArray(object.logs, logsPath)
  const logs = logItems.map((item, index) => {
    const itemPath = indexPath(logsPath, index)
    const logObject = expectObject(item, itemPath)
    rejectUnknownKeys(logObject, ['boardId', 'time', 'text'], itemPath)
    requireKeys(logObject, ['boardId', 'time', 'text'], itemPath)
    return {
      boardId: expectString(logObject.boardId, joinPath(itemPath, 'boardId')),
      time: expectNumber(logObject.time, joinPath(itemPath, 'time')),
      text: expectString(logObject.text, joinPath(itemPath, 'text')),
    }
  })
  return {
    state: expectEnum(object.state, joinPath(path, 'state'), RUN_STATES),
    runId: object.runId === null ? null : expectString(object.runId, runIdPath),
    runEditSeq:
      object.runEditSeq === null
        ? null
        : expectNonNegativeInteger(object.runEditSeq, runEditSeqPath),
    channels,
    diagnostics,
    logs,
  }
}

export function parseProgramExcerptAt(value: unknown, path: string): ProgramExcerpt {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['boardId', 'language', 'source'], path)
  requireKeys(object, ['boardId', 'language', 'source'], path)
  const boardId = expectString(object.boardId, joinPath(path, 'boardId'))
  const language = expectEnum(object.language, joinPath(path, 'language'), LANGUAGES)
  const sourcePath = joinPath(path, 'source')
  if (language === 'blocks') {
    const source = expectObject(object.source, sourcePath)
    rejectUnknownKeys(source, ['ubp'], sourcePath)
    requireKeys(source, ['ubp'], sourcePath)
    return {
      boardId,
      language,
      source: { ubp: expectBase64(source.ubp, joinPath(sourcePath, 'ubp')) },
    }
  }
  if (language === 'micropython') {
    return {
      boardId,
      language,
      source: parseTextProgramAt(object.source, sourcePath),
    }
  }
  return {
    boardId,
    language: 'arduino',
    source: parseTextProgramAt(object.source, sourcePath),
  }
}

function parseToolOutputAt(
  tool: ToolCall['tool'],
  value: unknown,
  path: string,
): ToolOutput[ToolCall['tool']] {
  if (tool === 'scene.inspect') {
    return parseSceneExcerptAt(value, path)
  }
  if (tool === 'run.inspect') {
    return parseRunExcerptAt(value, path)
  }
  if (tool === 'signals.read') {
    const items = expectArray(value, path)
    return items.map((item, index) =>
      parseMeasurementWindowAt(item, indexPath(path, index)),
    )
  }
  if (tool === 'program.read') {
    return parseProgramExcerptAt(value, path)
  }
  if (tool === 'view.highlight') {
    return expectLiteral(value, path, null)
  }
  if (tool === 'design.edit' || tool === 'program.edit') {
    return parseChangeSetAt(value, path)
  }
  return parseRunAckAt(value, path)
}

export function parseToolOutput<K extends ToolCall['tool']>(
  tool: K,
  input: unknown,
): ToolOutput[K] {
  return parseToolOutputAt(tool, input, '') as ToolOutput[K]
}

export function parseToolResultAt(value: unknown, path: string): ToolResult {
  const object = expectObject(value, path)
  requireKeys(
    object,
    [
      'conversationId',
      'sessionId',
      'target',
      'turnId',
      'callId',
      'editSeq',
      'ok',
    ],
    path,
  )
  const base = {
    conversationId: expectString(object.conversationId, joinPath(path, 'conversationId')),
    sessionId: expectString(object.sessionId, joinPath(path, 'sessionId')),
    target: parseAssistantTargetAt(object.target, joinPath(path, 'target')),
    turnId: expectString(object.turnId, joinPath(path, 'turnId')),
    callId: expectString(object.callId, joinPath(path, 'callId')),
    editSeq: expectNonNegativeInteger(object.editSeq, joinPath(path, 'editSeq')),
  }
  const okPath = joinPath(path, 'ok')
  const ok = expectBoolean(object.ok, okPath)
  if (ok) {
    rejectUnknownKeys(
      object,
      [
        'conversationId',
        'sessionId',
        'target',
        'turnId',
        'callId',
        'editSeq',
        'ok',
        'tool',
        'result',
      ],
      path,
    )
    requireKeys(object, ['tool', 'result'], path)
    const toolPath = joinPath(path, 'tool')
    const toolText = expectString(object.tool, toolPath)
    if (!(TOOL_NAMES as readonly string[]).includes(toolText)) {
      fail('UNSUPPORTED_MESSAGE', toolPath, `未知的工具名称: ${toolText}`)
    }
    const tool = toolText as ToolCall['tool']
    const result = parseToolOutputAt(tool, object.result, joinPath(path, 'result'))
    return { ...base, ok: true, tool, result } as ToolResult
  }
  rejectUnknownKeys(
    object,
    [
      'conversationId',
      'sessionId',
      'target',
      'turnId',
      'callId',
      'editSeq',
      'ok',
      'code',
      'message',
    ],
    path,
  )
  requireKeys(object, ['code', 'message'], path)
  return {
    ...base,
    ok: false,
    code: expectString(object.code, joinPath(path, 'code')),
    message: expectString(object.message, joinPath(path, 'message')),
  }
}

export function parseAgentEventAt(value: unknown, path: string): AgentEvent {
  const object = expectObject(value, path)
  requireKeys(object, ['conversationId', 'turnId', 'seq', 'kind'], path)
  const conversationId = expectString(
    object.conversationId,
    joinPath(path, 'conversationId'),
  )
  const turnId = expectString(object.turnId, joinPath(path, 'turnId'))
  const seq = expectNonNegativeInteger(object.seq, joinPath(path, 'seq'))
  const kindPath = joinPath(path, 'kind')
  const kind = expectString(object.kind, kindPath)
  if (kind === 'started') {
    rejectUnknownKeys(object, ['conversationId', 'turnId', 'seq', 'kind'], path)
    return { conversationId, turnId, seq, kind }
  }
  if (kind === 'text') {
    rejectUnknownKeys(object, ['conversationId', 'turnId', 'seq', 'kind', 'delta'], path)
    requireKeys(object, ['delta'], path)
    return {
      conversationId,
      turnId,
      seq,
      kind,
      delta: expectString(object.delta, joinPath(path, 'delta')),
    }
  }
  if (kind === 'tool') {
    rejectUnknownKeys(object, ['conversationId', 'turnId', 'seq', 'kind', 'call'], path)
    requireKeys(object, ['call'], path)
    return {
      conversationId,
      turnId,
      seq,
      kind,
      call: parseToolCallAt(object.call, joinPath(path, 'call')),
    }
  }
  if (kind === 'knowledge') {
    rejectUnknownKeys(
      object,
      ['conversationId', 'turnId', 'seq', 'kind', 'callId', 'tool', 'summary'],
      path,
    )
    requireKeys(object, ['callId', 'tool', 'summary'], path)
    return {
      conversationId,
      turnId,
      seq,
      kind,
      callId: expectString(object.callId, joinPath(path, 'callId')),
      tool: expectEnum(object.tool, joinPath(path, 'tool'), KNOWLEDGE_TOOL_NAMES),
      summary: expectString(object.summary, joinPath(path, 'summary')),
    }
  }
  if (kind === 'end') {
    requireKeys(object, ['outcome', 'completedCalls'], path)
    const completedCalls = expectStringArray(
      object.completedCalls,
      joinPath(path, 'completedCalls'),
    )
    const outcomePath = joinPath(path, 'outcome')
    const outcome = expectString(object.outcome, outcomePath)
    if (outcome === 'complete' || outcome === 'cancelled') {
      rejectUnknownKeys(
        object,
        ['conversationId', 'turnId', 'seq', 'kind', 'outcome', 'completedCalls'],
        path,
      )
      return { conversationId, turnId, seq, kind, outcome, completedCalls }
    }
    if (outcome === 'failed') {
      rejectUnknownKeys(
        object,
        [
          'conversationId',
          'turnId',
          'seq',
          'kind',
          'outcome',
          'completedCalls',
          'reason',
        ],
        path,
      )
      requireKeys(object, ['reason'], path)
      const reasonPath = joinPath(path, 'reason')
      const reasonObject = expectObject(object.reason, reasonPath)
      rejectUnknownKeys(reasonObject, ['code', 'message'], reasonPath)
      requireKeys(reasonObject, ['code', 'message'], reasonPath)
      return {
        conversationId,
        turnId,
        seq,
        kind,
        outcome,
        completedCalls,
        reason: {
          code: expectString(reasonObject.code, joinPath(reasonPath, 'code')),
          message: expectString(reasonObject.message, joinPath(reasonPath, 'message')),
        },
      }
    }
    fail('INVALID_INPUT', outcomePath, `未知的结束结果: ${outcome}`)
  }
  fail('UNSUPPORTED_MESSAGE', kindPath, `未知的 AgentEvent 类型: ${kind}`)
}

export function parseReviewJobAt(value: unknown, path: string): ReviewJob {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['jobId', 'tenantId', 'kind', 'targetId'], path)
  requireKeys(object, ['jobId', 'tenantId', 'kind', 'targetId'], path)
  return {
    jobId: expectString(object.jobId, joinPath(path, 'jobId')),
    tenantId: expectString(object.tenantId, joinPath(path, 'tenantId')),
    kind: expectLiteral(object.kind, joinPath(path, 'kind'), 'review'),
    targetId: expectString(object.targetId, joinPath(path, 'targetId')),
  }
}

export function parseReviewItemAt(value: unknown, path: string): ReviewItem {
  const object = expectObject(value, path)
  requireKeys(object, ['criterionId', 'status'], path)
  const criterionId = expectString(object.criterionId, joinPath(path, 'criterionId'))
  const status = expectString(object.status, joinPath(path, 'status'))
  if (status === 'suggested') {
    rejectUnknownKeys(
      object,
      ['criterionId', 'status', 'suggestedScore', 'feedback', 'evidence'],
      path,
    )
    requireKeys(object, ['suggestedScore', 'feedback', 'evidence'], path)
    const evidencePath = joinPath(path, 'evidence')
    const evidenceItems = expectArray(object.evidence, evidencePath)
    const evidence = evidenceItems.map((item, index) => {
      const itemPath = indexPath(evidencePath, index)
      const evidenceObject = expectObject(item, itemPath)
      rejectUnknownKeys(evidenceObject, ['source', 'observation'], itemPath)
      requireKeys(evidenceObject, ['source', 'observation'], itemPath)
      return {
        source: expectString(evidenceObject.source, joinPath(itemPath, 'source')),
        observation: expectString(
          evidenceObject.observation,
          joinPath(itemPath, 'observation'),
        ),
      }
    })
    return {
      criterionId,
      status,
      suggestedScore: expectNumber(
        object.suggestedScore,
        joinPath(path, 'suggestedScore'),
      ),
      feedback: expectString(object.feedback, joinPath(path, 'feedback')),
      evidence,
    }
  }
  if (status === 'needsVerification') {
    rejectUnknownKeys(object, ['criterionId', 'status', 'reason'], path)
    requireKeys(object, ['reason'], path)
    return {
      criterionId,
      status,
      reason: expectString(object.reason, joinPath(path, 'reason')),
    }
  }
  fail('INVALID_INPUT', joinPath(path, 'status'), `未知的批阅项状态: ${status}`)
}

export function parseReviewDraftAt(value: unknown, path: string): ReviewDraft {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['projectId', 'items'], path)
  requireKeys(object, ['projectId', 'items'], path)
  const itemsPath = joinPath(path, 'items')
  const itemItems = expectArray(object.items, itemsPath)
  return {
    projectId: expectString(object.projectId, joinPath(path, 'projectId')),
    items: itemItems.map((item, index) =>
      parseReviewItemAt(item, indexPath(itemsPath, index)),
    ),
  }
}

export function parseReviewStatusAt(value: unknown, path: string): ReviewStatus {
  const object = expectObject(value, path)
  requireKeys(object, ['jobId', 'status'], path)
  const jobId = expectString(object.jobId, joinPath(path, 'jobId'))
  const statusPath = joinPath(path, 'status')
  const status = expectString(object.status, statusPath)
  if (status === 'pending' || status === 'running') {
    rejectUnknownKeys(object, ['jobId', 'status'], path)
    return { jobId, status }
  }
  if (status === 'completed') {
    rejectUnknownKeys(object, ['jobId', 'status', 'draft'], path)
    requireKeys(object, ['draft'], path)
    return {
      jobId,
      status,
      draft: parseReviewDraftAt(object.draft, joinPath(path, 'draft')),
    }
  }
  if (status === 'failed') {
    rejectUnknownKeys(object, ['jobId', 'status', 'message'], path)
    requireKeys(object, ['message'], path)
    return {
      jobId,
      status,
      message: expectString(object.message, joinPath(path, 'message')),
    }
  }
  fail('INVALID_INPUT', statusPath, `未知的批阅任务状态: ${status}`)
}

export function parseAssistantTarget(input: unknown): AssistantTarget {
  return parseAssistantTargetAt(input, '')
}

export function parseConversationView(input: unknown): ConversationView {
  return parseConversationViewAt(input, '')
}

export function parseHistoryTurn(input: unknown): HistoryTurn {
  return parseHistoryTurnAt(input, '')
}

export function parseTurnRequest(input: unknown): TurnRequest {
  return parseTurnRequestAt(input, '')
}

export function parseCallKey(input: unknown): CallKey {
  return parseCallKeyAt(input, '')
}

export function parseToolCall(input: unknown): ToolCall {
  return parseToolCallAt(input, '')
}

export function parseSceneExcerpt(input: unknown): SceneExcerpt {
  return parseSceneExcerptAt(input, '')
}

export function parseRunExcerpt(input: unknown): RunExcerpt {
  return parseRunExcerptAt(input, '')
}

export function parseProgramExcerpt(input: unknown): ProgramExcerpt {
  return parseProgramExcerptAt(input, '')
}

export function parseToolResult(input: unknown): ToolResult {
  return parseToolResultAt(input, '')
}

export function parseAgentEvent(input: unknown): AgentEvent {
  return parseAgentEventAt(input, '')
}

export function parseReviewJob(input: unknown): ReviewJob {
  return parseReviewJobAt(input, '')
}

export function parseReviewStatus(input: unknown): ReviewStatus {
  return parseReviewStatusAt(input, '')
}

export function parseReviewDraft(input: unknown): ReviewDraft {
  return parseReviewDraftAt(input, '')
}

export function parseReviewItem(input: unknown): ReviewItem {
  return parseReviewItemAt(input, '')
}
