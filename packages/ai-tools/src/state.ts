import type {
  AssistantTarget,
  Id,
  ToolCall,
  ToolResult,
} from '@edu/contracts'
import type { Engine } from '@edu/engine'
import type { ToolAccess, ToolSession, ToolSessionContext } from './types'

export class ToolError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'ToolError'
    this.code = code
  }
}

export interface CallRecord {
  signature: string
  promise: Promise<ToolResult>
}

export interface TurnState {
  calls: Map<string, CallRecord>
}

export interface SessionState {
  disposed: boolean
  activeTurnId: Id | null
  closedTurns: Set<Id>
  turns: Map<Id, TurnState>
  openGroupTurnId: Id | null
}

const sessionStates = new WeakMap<ToolSession, SessionState>()

export function getSessionState(session: ToolSession): SessionState {
  let state = sessionStates.get(session)
  if (state === undefined) {
    state = {
      disposed: false,
      activeTurnId: null,
      closedTurns: new Set<Id>(),
      turns: new Map<Id, TurnState>(),
      openGroupTurnId: null,
    }
    sessionStates.set(session, state)
  }
  return state
}

export function sameTarget(a: AssistantTarget, b: AssistantTarget): boolean {
  if (a.kind === 'project' && b.kind === 'project') {
    return a.projectId === b.projectId
  }
  if (a.kind === 'template' && b.kind === 'template') {
    return a.templateId === b.templateId
  }
  return false
}

export function assertCallMatches(
  call: ToolCall,
  context: ToolSessionContext,
  state: SessionState,
): void {
  if (state.disposed) {
    throw new ToolError('SESSION_DISPOSED', '工具会话已清理')
  }
  if (call.sessionId !== context.sessionId) {
    throw new ToolError(
      'SESSION_MISMATCH',
      `调用属于工作台会话 "${call.sessionId}"，当前为 "${context.sessionId}"`,
    )
  }
  if (call.conversationId !== context.conversationId) {
    throw new ToolError(
      'CONVERSATION_MISMATCH',
      `调用属于对话 "${call.conversationId}"，当前为 "${context.conversationId}"`,
    )
  }
  if (!sameTarget(call.target, context.target)) {
    throw new ToolError('TARGET_MISMATCH', '调用目标与当前项目或模板不一致')
  }
  if (state.closedTurns.has(call.turnId)) {
    throw new ToolError('TURN_CLOSED', `轮次 "${call.turnId}" 已结束`)
  }
  if (state.activeTurnId !== null && state.activeTurnId !== call.turnId) {
    throw new ToolError(
      'TURN_MISMATCH',
      `调用轮次 "${call.turnId}" 不是当前活动轮次 "${state.activeTurnId}"`,
    )
  }
}

export function claimTurn(call: ToolCall, state: SessionState): TurnState {
  if (state.activeTurnId === null) {
    state.activeTurnId = call.turnId
  }
  let turn = state.turns.get(call.turnId)
  if (turn === undefined) {
    turn = { calls: new Map() }
    state.turns.set(call.turnId, turn)
  }
  return turn
}

export function assertAccessPermitted(
  access: ToolAccess,
  session: ToolSession,
  context: ToolSessionContext,
): void {
  const policy = session.engine.policy
  const assignment = policy.assignment
  if (assignment?.assistantMode === 'off') {
    throw new ToolError('ASSISTANT_FORBIDDEN', '当前作业已禁用 AI 实验助手')
  }
  if (access === 'read') {
    return
  }
  if (context.mode !== 'operate') {
    throw new ToolError('MODE_FORBIDDEN', '本轮选择指导模式，只允许读取和高亮')
  }
  if (assignment !== undefined && assignment.assistantMode !== 'full') {
    throw new ToolError(
      'ASSISTANT_FORBIDDEN',
      `作业助手权限为 "${assignment.assistantMode}"，不允许操作`,
    )
  }
  if (access === 'run') {
    return
  }
  if (!context.canEdit) {
    throw new ToolError('EDIT_FORBIDDEN', '当前身份或目标状态不允许修改')
  }
  if (policy.readOnly) {
    throw new ToolError('READ_ONLY', '项目处于只读状态，不能修改设计')
  }
}

export function assertEditSeq(call: ToolCall, engine: Engine): void {
  const current = engine.editSeq
  if (call.editSeq !== current) {
    throw new ToolError(
      'EDIT_SEQ_MISMATCH',
      `调用的设计版本 ${call.editSeq} 与当前版本 ${current} 不一致`,
    )
  }
}

export function hasDevice(engine: Engine, deviceId: Id): boolean {
  return engine.snapshot().devices.some((device) => device.id === deviceId)
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).sort()
    const entries = keys.map(
      (key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`,
    )
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value) ?? 'undefined'
}
