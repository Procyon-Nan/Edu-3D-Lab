import { ContractError } from '@edu/contracts'
import type { ChangeSet, Id, ToolCall, ToolOutput, ToolResult } from '@edu/contracts'
import { EngineError } from '@edu/engine'
import { runRegisteredTool, toolRegistry } from './registry'
import {
  assertAccessPermitted,
  assertCallMatches,
  assertEditSeq,
  claimTurn,
  getSessionState,
  stableStringify,
  ToolError,
} from './state'
import type {
  ToolSession,
  ToolSessionOptions,
} from './types'

/**
 * 绑定当前工作台会话与 Web 注入端口，供执行器持有轮次、幂等与历史组状态。
 */
export function createToolSession(options: ToolSessionOptions): ToolSession {
  const session: ToolSession = {
    engine: options.engine,
    context: options.context,
    run: options.run,
    measurements: options.measurements,
    view: options.view,
  }
  getSessionState(session)
  return session
}

function callBase(call: ToolCall) {
  return {
    conversationId: call.conversationId,
    sessionId: call.sessionId,
    target: call.target,
    turnId: call.turnId,
    callId: call.callId,
  }
}

function failureResult(
  call: ToolCall,
  session: ToolSession,
  code: string,
  message: string,
): ToolResult {
  return {
    ...callBase(call),
    editSeq: session.engine.editSeq,
    ok: false,
    code,
    message,
  }
}

function failureFromError(
  call: ToolCall,
  session: ToolSession,
  error: unknown,
): ToolResult {
  if (error instanceof ToolError) {
    return failureResult(call, session, error.code, error.message)
  }
  if (error instanceof EngineError) {
    return failureResult(call, session, error.code, error.message)
  }
  if (error instanceof ContractError) {
    return failureResult(call, session, error.code, error.message)
  }
  if (error instanceof Error) {
    return failureResult(call, session, 'EXECUTION_FAILED', error.message)
  }
  return failureResult(call, session, 'EXECUTION_FAILED', String(error))
}

function successResult(
  call: ToolCall,
  session: ToolSession,
  output: ToolOutput[ToolCall['tool']],
): ToolResult {
  let editSeq = session.engine.editSeq
  if (call.tool === 'design.edit' || call.tool === 'program.edit') {
    editSeq = (output as ChangeSet).editSeq
  }
  const result = {
    ...callBase(call),
    editSeq,
    ok: true,
    tool: call.tool,
    result: output,
  }
  return result as unknown as ToolResult
}

async function runCall(call: ToolCall, session: ToolSession): Promise<ToolResult> {
  try {
    const output = await runRegisteredTool(call, session)
    return successResult(call, session, output)
  } catch (error) {
    return failureFromError(call, session, error)
  }
}

/**
 * 执行浏览器工具调用；同一活动轮次内重复调用复用原 Promise 与结果，并复用原 CallKey。
 */
export function execute(call: ToolCall, session: ToolSession): Promise<ToolResult> {
  const state = getSessionState(session)
  if (state.disposed) {
    return Promise.resolve(
      failureResult(call, session, 'SESSION_DISPOSED', '工具会话已清理'),
    )
  }
  let context
  try {
    context = session.context()
    assertCallMatches(call, context, state)
  } catch (error) {
    return Promise.resolve(failureFromError(call, session, error))
  }
  const turn = claimTurn(call, state)
  const signature = stableStringify(call)
  const cached = turn.calls.get(call.callId)
  if (cached !== undefined) {
    if (cached.signature !== signature) {
      return Promise.resolve(
        failureResult(
          call,
          session,
          'IDEMPOTENCY_CONFLICT',
          `调用 "${call.callId}" 已存在不同的请求正文`,
        ),
      )
    }
    return cached.promise
  }
  try {
    const access = toolRegistry[call.tool].access
    assertAccessPermitted(access, session, context)
    if (access !== 'read') {
      assertEditSeq(call, session.engine)
    }
  } catch (error) {
    return Promise.resolve(failureFromError(call, session, error))
  }
  const promise = runCall(call, session)
  turn.calls.set(call.callId, { signature, promise })
  return promise
}

/**
 * 停止、断流、目标切换、提交或到期时先关闭本轮执行入口，再结束引擎历史组。
 */
export function endTurn(session: ToolSession, turnId: Id): void {
  const state = getSessionState(session)
  state.closedTurns.add(turnId)
  if (state.activeTurnId === turnId) {
    state.activeTurnId = null
  }
  const turn = state.turns.get(turnId)
  if (turn !== undefined) {
    turn.calls.clear()
    state.turns.delete(turnId)
  }
  if (state.openGroupTurnId === turnId) {
    state.openGroupTurnId = null
    session.engine.endGroup(turnId)
  }
}

/**
 * 清理执行器内部状态并关闭未结束的历史组；引擎、调度和视图由 Web 负责释放。
 */
export function disposeSession(session: ToolSession): void {
  const state = getSessionState(session)
  if (state.disposed) {
    return
  }
  state.disposed = true
  state.activeTurnId = null
  const groupTurnId = state.openGroupTurnId
  state.openGroupTurnId = null
  state.turns.clear()
  state.closedTurns.clear()
  if (groupTurnId !== null) {
    session.engine.endGroup(groupTurnId)
  }
}
