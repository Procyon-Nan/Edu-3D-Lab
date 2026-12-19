import type {
  ChangeSet,
  EditCommand,
  RunAck,
  RunState,
  ToolCall,
} from '@edu/contracts'
import {
  assertAccessPermitted,
  assertCallMatches,
  assertEditSeq,
  getSessionState,
  ToolError,
} from './state'
import type { ToolSession } from './types'

type ToolCallOf<K extends ToolCall['tool']> = Extract<ToolCall, { tool: K }>
type WriteCall = ToolCallOf<'design.edit'> | ToolCallOf<'program.edit'>

function isEditableRunState(state: RunState): boolean {
  return (
    state === 'idle' ||
    state === 'ready' ||
    state === 'stopped' ||
    state === 'failed'
  )
}

function assertEditPolicy(command: EditCommand, session: ToolSession): void {
  const assignment = session.engine.policy.assignment
  if (assignment === undefined) {
    return
  }
  if (command.kind === 'program.write' || command.kind === 'program.select') {
    if (
      assignment.language !== 'free' &&
      command.language !== assignment.language
    ) {
      throw new ToolError(
        'LANGUAGE_LOCKED',
        `作业指定编程方式为 "${assignment.language}"，不能使用 "${command.language}"`,
      )
    }
    return
  }
  if (assignment.lockHardware) {
    throw new ToolError(
      'HARDWARE_LOCKED',
      `作业已锁定硬件和场景，命令 "${command.kind}" 不被允许`,
    )
  }
}

function requestSimulationStop(session: ToolSession): Promise<RunAck> | null {
  const engineState = session.engine.runState
  const summaryState = session.run.summary().state
  if (engineState === 'disposed' || summaryState === 'disposed') {
    throw new ToolError('RUN_STATE', '仿真已释放，不能执行编辑')
  }
  if (isEditableRunState(engineState) && isEditableRunState(summaryState)) {
    return null
  }
  return session.run.control('stop')
}

async function runEdit(call: WriteCall, session: ToolSession): Promise<ChangeSet> {
  const state = getSessionState(session)
  const initialContext = session.context()
  assertCallMatches(call, initialContext, state)
  assertAccessPermitted('write', session, initialContext)
  assertEditSeq(call, session.engine)
  const command = call.input
  assertEditPolicy(command, session)

  const stop = requestSimulationStop(session)
  if (stop !== null) {
    const ack = await stop
    const context = session.context()
    assertCallMatches(call, context, state)
    assertAccessPermitted('write', session, context)
    assertEditSeq(call, session.engine)
    session.engine.setRunState(ack.state)
    if (!isEditableRunState(ack.state)) {
      throw new ToolError(
        'RUN_STATE',
        `仿真停止后状态仍为 "${ack.state}"，不能执行编辑`,
      )
    }
    assertEditPolicy(command, session)
  }

  const engine = session.engine
  engine.beginGroup(call.turnId)
  state.openGroupTurnId = call.turnId
  return engine.dispatch(command, {
    source: 'agent',
    turnId: call.turnId,
    callId: call.callId,
  })
}

export function applyDesignEdit(
  call: ToolCallOf<'design.edit'>,
  session: ToolSession,
): Promise<ChangeSet> {
  return runEdit(call, session)
}

export function applyProgramEdit(
  call: ToolCallOf<'program.edit'>,
  session: ToolSession,
): Promise<ChangeSet> {
  return runEdit(call, session)
}

export async function controlRun(
  call: ToolCallOf<'run.control'>,
  session: ToolSession,
): Promise<RunAck> {
  const state = getSessionState(session)
  const context = session.context()
  assertCallMatches(call, context, state)
  assertAccessPermitted('run', session, context)
  assertEditSeq(call, session.engine)
  const ack = await session.run.control(call.input)
  assertCallMatches(call, session.context(), state)
  assertEditSeq(call, session.engine)
  session.engine.setRunState(ack.state)
  return ack
}
