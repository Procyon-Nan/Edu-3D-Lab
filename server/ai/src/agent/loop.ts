import { randomUUID } from 'node:crypto'
import { stepCountIs, streamText, type ModelMessage, type Tool, type ToolResultPart } from 'ai'
import {
  KNOWLEDGE_TOOL_NAMES,
  parseToolResult,
  parseTurnRequest,
  type AgentEvent,
  type Id,
  type KnowledgeToolName,
  type ToolCall,
  type ToolResult,
  type TurnRequest,
} from '@edu/contracts'
import { conflictError, forbiddenError, idempotencyConflictError, notFoundError, validationError } from '../errors'
import type {
  ActorContext,
  AiAgentLimits,
  AiModuleTransactions,
  AiPorts,
  ResolvedModel,
} from '../types'
import {
  AUTO_COMPACTION_INPUT_TOKENS,
  loadHistoryForModel,
  runCompaction,
} from '../context/compaction'
import { buildSystemPrompt } from '../context/prompt'
import { checkTargetAccess, checkTurnPolicy, loadTargetContext } from '../context/target'
import {
  buildToolRegistry,
  resolveKnownPlatformToolName,
  type PlatformToolName,
  type ToolRegistry,
} from '../tools/registry'
import {
  checkBrowserToolPolicy,
  executeKnowledgeTool,
  isAuthorizationError,
  summarizeBrowserResult,
  validateBrowserToolCall,
  type BrowserToolCallInput,
} from '../tools/executor'
import {
  AgentEventChannel,
  clearTurnDeadline,
  ActiveTurnRegistry,
  requestTurnCancel,
  setTurnDeadline,
  TurnCancelledError,
  TurnFailure,
  type ActiveTurn,
  type PendingCall,
} from './state'

export interface AgentLoopOptions {
  transactions: AiModuleTransactions
  ports: AiPorts
  registry: ActiveTurnRegistry
  now: () => Date
  limits: AiAgentLimits
  resolveModel: (purpose: 'assistant' | 'compaction' | 'review') => Promise<ResolvedModel>
}

type EventPayload = AgentEvent extends infer Event
  ? Event extends AgentEvent
    ? Omit<Event, 'conversationId' | 'turnId' | 'seq'>
    : never
  : never

function emitEvent(turn: ActiveTurn, payload: EventPayload): void {
  turn.seq += 1
  const event = {
    ...payload,
    conversationId: turn.conversationId,
    turnId: turn.turnId,
    seq: turn.seq,
  } as AgentEvent
  turn.channel.push(event)
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { code?: unknown }
    if (typeof candidate.code === 'string') return candidate.code
  }
  return 'INTERNAL_ERROR'
}

function isAbortError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { name?: unknown; code?: unknown }
    return candidate.name === 'AbortError' || candidate.code === 'ABORT_ERR'
  }
  return false
}

function sameTarget(left: ToolCall['target'], right: ToolCall['target']): boolean {
  if (left.kind === 'project' && right.kind === 'project') {
    return left.projectId === right.projectId
  }
  if (left.kind === 'template' && right.kind === 'template') {
    return left.templateId === right.templateId
  }
  return false
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`
  }
  const object = value as Record<string, unknown>
  const entries = Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize(object[key])}`)
  return `{${entries.join(',')}}`
}

function throwIfStopped(turn: ActiveTurn): void {
  if (turn.deleted || turn.cancelRequested) {
    throw new TurnCancelledError()
  }
  if (turn.failure !== null) {
    throw turn.failure
  }
}

async function verifyAuthorization(turn: ActiveTurn, options: AgentLoopOptions): Promise<void> {
  throwIfStopped(turn)
  const access = await options.ports.entitlements.checkAccess(turn.actor, turn.context.required)
  throwIfStopped(turn)
  if (!access.allowed) {
    const missing: string[] = []
    if (access.missingProducts.length > 0) missing.push(`产品 ${access.missingProducts.join('、')}`)
    if (access.missingCourses.length > 0) missing.push(`课程 ${access.missingCourses.join('、')}`)
    if (access.missingServices.length > 0) missing.push(`服务 ${access.missingServices.join('、')}`)
    throw new TurnFailure(
      'MISSING_ENTITLEMENT',
      missing.length > 0 ? `授权已失效，缺少${missing.join('；')}` : '授权已失效',
    )
  }
  if (access.accessUntil !== null) {
    const until = new Date(access.accessUntil)
    if (!Number.isNaN(until.getTime()) && options.now().getTime() >= until.getTime()) {
      throw new TurnFailure('MISSING_ENTITLEMENT', '授权已到期')
    }
  }
  setTurnDeadline(turn, access.accessUntil, options.now())
}

interface RawToolCall {
  sdkToolCallId: string
  modelToolName: string
  input: unknown
}

interface ModelStepOutcome {
  responseMessages: ModelMessage[]
  toolCalls: RawToolCall[]
  usage: { inputTokens: number | undefined } | undefined
  finishReason: string
}

async function runModelStep(
  turn: ActiveTurn,
  model: ResolvedModel,
  system: string,
  messages: ModelMessage[],
  sdkTools: Record<string, Tool>,
): Promise<ModelStepOutcome> {
  throwIfStopped(turn)
  let stepUsage: { inputTokens: number | undefined } | undefined
  let streamError: unknown = null
  const toolCalls: RawToolCall[] = []
  const result = streamText({
    model,
    system,
    messages,
    tools: sdkTools,
    stopWhen: stepCountIs(1),
    maxRetries: 0,
    abortSignal: turn.abort.signal,
    onStepFinish: (step) => {
      stepUsage = step.usage
    },
  })
  try {
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') {
        const delta = part.text
        if (delta.length > 0) {
          turn.replyText += delta
          emitEvent(turn, { kind: 'text', delta })
        }
      } else if (part.type === 'tool-call') {
        toolCalls.push({
          sdkToolCallId: part.toolCallId,
          modelToolName: part.toolName,
          input: part.input,
        })
      } else if (part.type === 'error') {
        streamError = part.error
      } else if (part.type === 'tool-error') {
        streamError = part.error
      }
    }
  } catch (error) {
    throwIfStopped(turn)
    throw error
  }
  throwIfStopped(turn)
  if (streamError !== null) {
    throw new TurnFailure('MODEL_ERROR', `模型调用失败: ${describeError(streamError)}`)
  }
  const response = await result.response
  const finishReason = await result.finishReason
  const responseMessages = response.messages as ModelMessage[]
  return {
    responseMessages,
    toolCalls,
    usage: stepUsage,
    finishReason,
  }
}

async function persistToolCallStart(
  turn: ActiveTurn,
  options: AgentLoopOptions,
  call: {
    callId: Id
    callOrder: number
    sdkToolCallId: string
    tool: string
    input: unknown
    editSeq: number
  },
): Promise<void> {
  await options.transactions.withTenantContext(turn.tenantId, async (db) => {
    const active = await db.query<{ status: string }>(
      `SELECT t.status
       FROM lab_agent_turn t
       JOIN lab_agent_conversation c
         ON c.tenant_id = t.tenant_id AND c.conversation_id = t.conversation_id
       WHERE t.tenant_id = $1 AND t.conversation_id = $2 AND t.turn_id = $3
         AND c.member_id = $4`,
      [turn.tenantId, turn.conversationId, turn.turnId, turn.memberId],
    )
    const row = active.rows[0]
    if (row === undefined || row.status !== 'running') {
      throw new TurnCancelledError()
    }
    await db.query(
      `INSERT INTO lab_tool_call (
         tenant_id, conversation_id, turn_id, call_id, call_order, sdk_tool_call_id,
         tool, input, edit_seq, status, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, 'pending', now())`,
      [
        turn.tenantId,
        turn.conversationId,
        turn.turnId,
        call.callId,
        call.callOrder,
        call.sdkToolCallId,
        call.tool,
        JSON.stringify(call.input === undefined ? null : call.input),
        call.editSeq,
      ],
    )
  })
}

async function persistConfirmedToolCall(
  turn: ActiveTurn,
  options: AgentLoopOptions,
  input: {
    callId: Id
    callOrder: number
    sdkToolCallId: string
    tool: string
    input: unknown
    editSeq: number
    result: unknown
    resultOk: boolean
    errorCode: string | null
    errorMessage: string | null
    summary: string
    runId: Id | null
  },
): Promise<void> {
  await options.transactions.withTenantContext(turn.tenantId, async (db) => {
    const active = await db.query<{ status: string }>(
      `SELECT t.status
       FROM lab_agent_turn t
       JOIN lab_agent_conversation c
         ON c.tenant_id = t.tenant_id AND c.conversation_id = t.conversation_id
       WHERE t.tenant_id = $1 AND t.conversation_id = $2 AND t.turn_id = $3
         AND c.member_id = $4`,
      [turn.tenantId, turn.conversationId, turn.turnId, turn.memberId],
    )
    const row = active.rows[0]
    if (row === undefined || row.status !== 'running') {
      throw new TurnCancelledError()
    }
    await db.query(
      `INSERT INTO lab_tool_call (
         tenant_id, conversation_id, turn_id, call_id, call_order, sdk_tool_call_id,
         tool, input, edit_seq, status, result, result_ok, error_code, error_message,
         summary, run_id, created_at, confirmed_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, 'confirmed', $10::jsonb, $11, $12, $13,
         $14, $15, now(), now()
       )`,
      [
        turn.tenantId,
        turn.conversationId,
        turn.turnId,
        input.callId,
        input.callOrder,
        input.sdkToolCallId,
        input.tool,
        JSON.stringify(input.input === undefined ? null : input.input),
        input.editSeq,
        JSON.stringify(input.result === undefined ? null : input.result),
        input.resultOk,
        input.errorCode,
        input.errorMessage,
        input.summary,
        input.runId,
      ],
    )
  })
}

interface ToolCallAllocation {
  callId: Id
  callOrder: number
  modelName: string
}

function allocateToolCall(
  turn: ActiveTurn,
  registry: ToolRegistry,
  raw: RawToolCall,
  tool: ToolCall['tool'] | KnowledgeToolName,
): ToolCallAllocation {
  if (turn.toolCallCount >= turn.limits.maxToolCalls) {
    throw new TurnFailure('BUDGET_EXHAUSTED', '本轮工具调用预算已耗尽')
  }
  turn.toolCallCount += 1
  return {
    callId: randomUUID(),
    callOrder: turn.toolCallCount,
    modelName: registry.platformToModelName.get(tool) ?? raw.modelToolName,
  }
}

async function executeKnowledgeCall(
  turn: ActiveTurn,
  options: AgentLoopOptions,
  registry: ToolRegistry,
  raw: RawToolCall,
  tool: KnowledgeToolName,
  stepStartEditSeq: number,
): Promise<ToolResultPart> {
  throwIfStopped(turn)
  const { callId, callOrder, modelName } = allocateToolCall(turn, registry, raw, tool)
  await persistToolCallStart(turn, options, {
    callId,
    callOrder,
    sdkToolCallId: raw.sdkToolCallId,
    tool,
    input: raw.input,
    editSeq: stepStartEditSeq,
  })

  let outputText: string
  let summary: string
  let storedResult: unknown
  let resultOk = true
  let errorCode: string | null = null
  let errorMessage: string | null = null

  try {
    const executed = await executeKnowledgeTool(
      turn.actor,
      options.ports,
      turn.context,
      tool,
      raw.input,
    )
    outputText = executed.outputText
    summary = executed.summary
    storedResult = { ok: true, tool, result: executed.result }
  } catch (error) {
    throwIfStopped(turn)
    if (isAuthorizationError(error)) {
      const code = typeof error.code === 'string' ? error.code : 'MISSING_ENTITLEMENT'
      const message = typeof error.message === 'string' ? error.message : '授权失效'
      throw new TurnFailure(code, message)
    }
    resultOk = false
    const code =
      typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
        ? ((error as { code: string }).code)
        : 'TOOL_ERROR'
    const message = describeError(error)
    errorCode = code
    errorMessage = message
    summary = `${tool} 执行失败 [${code}]: ${message}`
    storedResult = { ok: false, code, message }
    outputText = JSON.stringify({ ok: false, code, message })
  }

  await options.transactions.withTenantContext(turn.tenantId, async (db) => {
    const active = await db.query<{ status: string }>(
      `SELECT t.status
       FROM lab_agent_turn t
       JOIN lab_agent_conversation c
         ON c.tenant_id = t.tenant_id AND c.conversation_id = t.conversation_id
       WHERE t.tenant_id = $1 AND t.conversation_id = $2 AND t.turn_id = $3
         AND c.member_id = $4`,
      [turn.tenantId, turn.conversationId, turn.turnId, turn.memberId],
    )
    const row = active.rows[0]
    if (row === undefined || row.status !== 'running') {
      throw new TurnCancelledError()
    }
    const updated = await db.query<{ call_id: Id }>(
      `UPDATE lab_tool_call
       SET status = 'confirmed', result = $5::jsonb, result_ok = $6,
           error_code = $7, error_message = $8, summary = $9, confirmed_at = now()
       WHERE tenant_id = $1 AND conversation_id = $2 AND turn_id = $3 AND call_id = $4
         AND status = 'pending'
       RETURNING call_id`,
      [
        turn.tenantId,
        turn.conversationId,
        turn.turnId,
        callId,
        JSON.stringify(storedResult === undefined ? null : storedResult),
        resultOk,
        errorCode,
        errorMessage,
        summary,
      ],
    )
    if (updated.rows.length === 0) {
      throw conflictError('TURN_ENDED', '本轮工具调用已结束')
    }
  })

  throwIfStopped(turn)
  turn.confirmedCalls.push(callId)
  emitEvent(turn, { kind: 'knowledge', callId, tool, summary })
  return {
    type: 'tool-result',
    toolCallId: raw.sdkToolCallId,
    toolName: modelName,
    output: { type: 'text', value: outputText },
  }
}

async function recordServerFailedToolResult(
  turn: ActiveTurn,
  options: AgentLoopOptions,
  allocation: ToolCallAllocation,
  raw: RawToolCall,
  tool: PlatformToolName,
  stepStartEditSeq: number,
  error: { code: string; message: string },
  resultEditSeq = stepStartEditSeq,
): Promise<ToolResultPart> {
  const { callId, callOrder, modelName } = allocation
  const summary = `${tool} 调用被拒绝 [${error.code}]: ${error.message}`
  const storedResult = {
    conversationId: turn.conversationId,
    sessionId: turn.sessionId,
    target: turn.target,
    turnId: turn.turnId,
    callId,
    editSeq: resultEditSeq,
    ok: false,
    code: error.code,
    message: error.message,
  }
  await persistConfirmedToolCall(turn, options, {
    callId,
    callOrder,
    sdkToolCallId: raw.sdkToolCallId,
    tool,
    input: raw.input,
    editSeq: resultEditSeq,
    result: storedResult,
    resultOk: false,
    errorCode: error.code,
    errorMessage: error.message,
    summary,
    runId: null,
  })
  throwIfStopped(turn)
  turn.confirmedCalls.push(callId)
  return {
    type: 'tool-result',
    toolCallId: raw.sdkToolCallId,
    toolName: modelName,
    output: {
      type: 'text',
      value: JSON.stringify({ ok: false, code: error.code, message: error.message }),
    },
  }
}

async function executeBrowserCall(
  turn: ActiveTurn,
  options: AgentLoopOptions,
  registry: ToolRegistry,
  raw: RawToolCall,
  tool: ToolCall['tool'],
  stepStartEditSeq: number,
): Promise<ToolResultPart> {
  throwIfStopped(turn)
  const allocation = allocateToolCall(turn, registry, raw, tool)
  const { callId, callOrder, modelName } = allocation

  if (turn.currentEditSeq !== stepStartEditSeq) {
    return recordServerFailedToolResult(
      turn,
      options,
      allocation,
      raw,
      tool,
      stepStartEditSeq,
      {
        code: 'EDIT_SEQ_CONFLICT',
        message: `设计编辑序号已变化（当前 ${turn.currentEditSeq}），请重新读取现场后再操作`,
      },
      turn.currentEditSeq,
    )
  }

  const baseInput: BrowserToolCallInput = {
    conversationId: turn.conversationId,
    sessionId: turn.sessionId,
    target: turn.target,
    turnId: turn.turnId,
    callId,
    editSeq: stepStartEditSeq,
    tool,
    rawInput: raw.input,
  }

  let call: ToolCall
  try {
    call = validateBrowserToolCall(baseInput)
    checkBrowserToolPolicy({
      tool: call.tool,
      toolInput: call.input,
      mode: turn.mode,
      readOnly: turn.context.readOnly,
      lockHardware: turn.lockHardware,
      language: turn.language,
    })
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : 'VALIDATION_ERROR'
    const message = describeError(error)
    return recordServerFailedToolResult(turn, options, allocation, raw, tool, stepStartEditSeq, {
      code,
      message,
    })
  }

  await persistToolCallStart(turn, options, {
    callId,
    callOrder,
    sdkToolCallId: raw.sdkToolCallId,
    tool,
    input: call.input,
    editSeq: call.editSeq,
  })

  throwIfStopped(turn)
  const result = await new Promise<ToolResult>((resolve, reject) => {
    const pending: PendingCall = {
      call,
      sdkToolCallId: raw.sdkToolCallId,
      modelToolName: modelName,
      resolved: false,
      resolve,
      reject,
    }
    turn.pending = pending
    emitEvent(turn, { kind: 'tool', call })
  })
  throwIfStopped(turn)
  turn.currentEditSeq = result.editSeq
  const described = summarizeBrowserResult(call, result)
  return {
    type: 'tool-result',
    toolCallId: raw.sdkToolCallId,
    toolName: modelName,
    output: { type: 'text', value: described.outputText },
  }
}

async function attemptCompaction(turn: ActiveTurn, options: AgentLoopOptions): Promise<void> {
  try {
    const result = await runCompaction({
      withTenantContext: options.transactions.withTenantContext,
      resolveCompactionModel: () => options.resolveModel('compaction'),
      tenantId: turn.tenantId,
      conversationId: turn.conversationId,
      abortSignal: turn.abort.signal,
    })
    throwIfStopped(turn)
    if (result.compacted) {
      const loaded = await options.transactions.withTenantContext(turn.tenantId, (db) =>
        loadHistoryForModel(db, turn.tenantId, turn.conversationId),
      )
      turn.summary = loaded.summary
      turn.historyMessages = loaded.historyMessages
    }
  } catch (error) {
    if (turn.cancelRequested || turn.deleted) throw new TurnCancelledError()
    if (turn.failure !== null) throw turn.failure
    if (isAbortError(error)) throw new TurnCancelledError()
    // 压缩失败沿用原上下文
    if (error instanceof TurnFailure) throw error
  }
}

async function finalizeTurn(
  turn: ActiveTurn,
  outcome: 'complete' | 'cancelled' | 'failed',
  reason: { code: string; message: string } | null,
  options: AgentLoopOptions,
): Promise<void> {
  const status = outcome
  await options.transactions.withTenantContext(turn.tenantId, async (db) => {
    const updated = await db.query<{ turn_id: Id }>(
      `UPDATE lab_agent_turn
       SET reply = $4,
           status = CASE WHEN status = 'running' THEN $5 ELSE status END,
           end_reason_code = $6,
           end_reason_message = $7,
           updated_at = now(),
           completed_at = COALESCE(completed_at, now())
       WHERE tenant_id = $1 AND conversation_id = $2 AND turn_id = $3
       RETURNING turn_id`,
      [
        turn.tenantId,
        turn.conversationId,
        turn.turnId,
        turn.replyText,
        status,
        reason?.code ?? null,
        reason?.message ?? null,
      ],
    )
    if (updated.rows.length > 0) {
      await db.query(
        `UPDATE lab_agent_conversation
         SET updated_at = now()
         WHERE tenant_id = $1 AND conversation_id = $2`,
        [turn.tenantId, turn.conversationId],
      )
    }
  })
}

async function runTurn(turn: ActiveTurn, options: AgentLoopOptions): Promise<void> {
  let outcome: 'complete' | 'cancelled' | 'failed' = 'complete'
  let reason: { code: string; message: string } | null = null
  try {
    emitEvent(turn, { kind: 'started' })
    throwIfStopped(turn)
    const loaded = await options.transactions.withTenantContext(turn.tenantId, (db) =>
      loadHistoryForModel(db, turn.tenantId, turn.conversationId),
    )
    turn.summary = loaded.summary
    turn.historyMessages = loaded.historyMessages
    throwIfStopped(turn)
    const model = await options.resolveModel('assistant')
    throwIfStopped(turn)
    const registry = buildToolRegistry({
      mode: turn.mode,
      lockHardware: turn.lockHardware,
      language: turn.language,
      readOnly: turn.context.readOnly,
      hasGuide: turn.context.steps.length > 0,
      hasCourseSource: turn.context.courseSource !== null,
    })

    while (true) {
      throwIfStopped(turn)
      await verifyAuthorization(turn, options)
      if (turn.stepCount >= turn.limits.maxSteps) {
        throw new TurnFailure('BUDGET_EXHAUSTED', '本轮模型调用步数预算已耗尽')
      }
      turn.stepCount += 1
      const stepStartEditSeq = turn.currentEditSeq
      const system = buildSystemPrompt(
        turn.context,
        turn.mode,
        stepStartEditSeq,
        turn.summary,
      )
      const messages: ModelMessage[] = [...turn.historyMessages, ...turn.currentMessages]
      const step = await runModelStep(turn, model, system, messages, registry.sdkTools)
      throwIfStopped(turn)

      if (step.finishReason === 'length') {
        throw new TurnFailure('MODEL_TRUNCATED', '模型输出被截断')
      }
      if (step.finishReason === 'content-filter') {
        throw new TurnFailure('MODEL_ERROR', '模型输出被内容过滤')
      }
      if (step.finishReason === 'error') {
        throw new TurnFailure('MODEL_ERROR', '模型生成失败')
      }

      turn.currentMessages.push(...step.responseMessages)

      if (step.toolCalls.length === 0) {
        if (step.finishReason === 'tool-calls') {
          throw new TurnFailure('MODEL_ERROR', '模型声明了工具调用但没有返回调用')
        }
        if (
          step.usage !== undefined &&
          step.usage.inputTokens !== undefined &&
          step.usage.inputTokens >= AUTO_COMPACTION_INPUT_TOKENS
        ) {
          await attemptCompaction(turn, options)
        }
        outcome = 'complete'
        break
      }

      const resultParts: ToolResultPart[] = []
      for (const raw of step.toolCalls) {
        throwIfStopped(turn)
        await verifyAuthorization(turn, options)
        let platformTool = registry.modelNameToPlatform.get(raw.modelToolName)
        let knownButDisallowed = false
        if (platformTool === undefined) {
          const known = resolveKnownPlatformToolName(raw.modelToolName)
          if (known === undefined) {
            throw new TurnFailure('MODEL_ERROR', `模型调用了未知工具: ${raw.modelToolName}`)
          }
          platformTool = known
          knownButDisallowed = true
        }
        if (knownButDisallowed) {
          const allocation = allocateToolCall(turn, registry, raw, platformTool)
          const part = await recordServerFailedToolResult(
            turn,
            options,
            allocation,
            raw,
            platformTool,
            stepStartEditSeq,
            {
              code: 'FORBIDDEN',
              message: `本轮模式或作业策略不允许调用工具 ${platformTool}`,
            },
          )
          resultParts.push(part)
        } else if ((KNOWLEDGE_TOOL_NAMES as readonly string[]).includes(platformTool)) {
          const part = await executeKnowledgeCall(
            turn,
            options,
            registry,
            raw,
            platformTool as KnowledgeToolName,
            stepStartEditSeq,
          )
          resultParts.push(part)
        } else {
          const part = await executeBrowserCall(
            turn,
            options,
            registry,
            raw,
            platformTool as ToolCall['tool'],
            stepStartEditSeq,
          )
          resultParts.push(part)
        }
      }
      turn.currentMessages.push({ role: 'tool', content: resultParts })

      if (
        step.usage !== undefined &&
        step.usage.inputTokens !== undefined &&
        step.usage.inputTokens >= AUTO_COMPACTION_INPUT_TOKENS
      ) {
        await attemptCompaction(turn, options)
      }
    }
  } catch (error) {
    if (turn.deleted || turn.cancelRequested || error instanceof TurnCancelledError) {
      outcome = 'cancelled'
      reason = null
    } else if (turn.failure !== null) {
      outcome = 'failed'
      reason = { code: turn.failure.code, message: turn.failure.message }
    } else if (error instanceof TurnFailure) {
      outcome = 'failed'
      reason = { code: error.code, message: error.message }
    } else {
      outcome = 'failed'
      reason = {
        code: isAbortError(error) ? 'ABORTED' : errorCode(error),
        message: describeError(error),
      }
    }
  } finally {
    turn.terminal = true
    clearTurnDeadline(turn)
    options.registry.remove(turn)
  }

  try {
    await finalizeTurn(turn, outcome, reason, options)
  } catch (error) {
    if (!turn.deleted) {
      outcome = 'failed'
      reason = {
        code: 'STORAGE_ERROR',
        message: `保存轮次状态失败: ${describeError(error)}`,
      }
    }
  }

  if (outcome === 'failed' && reason !== null) {
    emitEvent(turn, {
      kind: 'end',
      outcome: 'failed',
      completedCalls: [...turn.confirmedCalls],
      reason,
    })
  } else {
    emitEvent(turn, {
      kind: 'end',
      outcome: outcome === 'failed' ? 'cancelled' : outcome,
      completedCalls: [...turn.confirmedCalls],
    })
  }
  turn.channel.close()
}

function parseTurnRequestInput(request: TurnRequest): TurnRequest {
  try {
    return parseTurnRequest(request)
  } catch (error) {
    const field = (error as { field?: string }).field
    const message = error instanceof Error ? error.message : '轮次请求无效'
    throw validationError(message, field)
  }
}

export function createAgentLoop(options: AgentLoopOptions) {
  const { transactions, ports, registry } = options

  async function loadConversationForTurn(
    actor: ActorContext,
    request: TurnRequest,
  ): Promise<{ projectId: Id | null; templateId: Id | null }> {
    const row = await transactions.withTenantContext(actor.tenantId, async (db) => {
      const result = await db.query<{
        member_id: Id
        project_id: Id | null
        template_id: Id | null
      }>(
        `SELECT member_id, project_id, template_id
         FROM lab_agent_conversation
         WHERE tenant_id = $1 AND conversation_id = $2`,
        [actor.tenantId, request.conversationId],
      )
      return result.rows[0] ?? null
    })
    if (row === null || row.member_id !== actor.memberId) {
      throw notFoundError('对话不存在')
    }
    const matches =
      request.target.kind === 'project'
        ? row.project_id === request.target.projectId && row.template_id === null
        : row.template_id === request.target.templateId && row.project_id === null
    if (!matches) {
      throw validationError('请求目标与所选对话不一致', 'target')
    }
    return { projectId: row.project_id, templateId: row.template_id }
  }

  async function startTurn(actor: ActorContext, rawRequest: TurnRequest): Promise<AsyncIterable<AgentEvent>> {
    const request = parseTurnRequestInput(rawRequest)
    await loadConversationForTurn(actor, request)
    const context = await loadTargetContext(ports, actor, request.target)
    await checkTargetAccess(ports, actor, context)
    const restrictions = checkTurnPolicy(context, request.mode)
    const turnId = randomUUID()
    const tenantId = actor.tenantId
    const conversationId = request.conversationId
    const projectId = request.target.kind === 'project' ? request.target.projectId : null
    const templateId = request.target.kind === 'template' ? request.target.templateId : null

    await transactions.withTenantContext(tenantId, async (db) => {
      const locked = await db.query<{
        member_id: Id
        project_id: Id | null
        template_id: Id | null
      }>(
        `SELECT member_id, project_id, template_id
         FROM lab_agent_conversation
         WHERE tenant_id = $1 AND conversation_id = $2
         FOR UPDATE`,
        [tenantId, conversationId],
      )
      const conversation = locked.rows[0]
      if (conversation === undefined || conversation.member_id !== actor.memberId) {
        throw notFoundError('对话不存在')
      }
      const matches =
        request.target.kind === 'project'
          ? conversation.project_id === request.target.projectId && conversation.template_id === null
          : conversation.template_id === request.target.templateId && conversation.project_id === null
      if (!matches) {
        throw validationError('请求目标与所选对话不一致', 'target')
      }
      const nextSeqResult = await db.query<{ next_seq: number }>(
        `SELECT COALESCE(MAX(turn_seq), 0) + 1 AS next_seq
         FROM lab_agent_turn
         WHERE tenant_id = $1 AND conversation_id = $2`,
        [tenantId, conversationId],
      )
      const nextSeq = Number(nextSeqResult.rows[0]?.next_seq ?? 1)
      await db.query(
        `INSERT INTO lab_agent_turn (
           tenant_id, conversation_id, turn_id, turn_seq, member_id, session_id,
           mode, edit_seq, project_id, template_id, user_message, reply, status,
           created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, '', 'running', now(), now())`,
        [
          tenantId,
          conversationId,
          turnId,
          nextSeq,
          actor.memberId,
          request.sessionId,
          request.mode,
          request.editSeq,
          projectId,
          templateId,
          request.message,
        ],
      )
      await db.query(
        `UPDATE lab_agent_conversation
         SET updated_at = now()
         WHERE tenant_id = $1 AND conversation_id = $2`,
        [tenantId, conversationId],
      )
    })

    const channel = new AgentEventChannel()
    const startedAt = options.now()
    const turn: ActiveTurn = {
      actor,
      tenantId,
      conversationId,
      turnId,
      memberId: actor.memberId,
      sessionId: request.sessionId,
      target: request.target,
      mode: request.mode,
      context,
      lockHardware: restrictions.lockHardware,
      language: restrictions.language,
      limits: options.limits,
      abort: new AbortController(),
      cancelRequested: false,
      deleted: false,
      failure: null,
      pending: null,
      accepted: new Map(),
      confirmedCalls: [],
      acceptQueue: Promise.resolve(),
      currentEditSeq: request.editSeq,
      replyText: '',
      seq: 0,
      stepCount: 0,
      toolCallCount: 0,
      summary: null,
      historyMessages: [],
      currentMessages: [{ role: 'user', content: request.message }],
      startedAt,
      deadlineTimer: null,
      terminal: false,
      channel,
    }
    channel.setOnReturn(() => {
      if (!turn.terminal) {
        requestTurnCancel(turn)
      }
    })
    registry.register(turn)
    void runTurn(turn, options)
    return channel
  }

  async function acceptToolResult(
    actor: ActorContext,
    turnId: Id,
    rawResult: ToolResult,
  ): Promise<void> {
    let result: ToolResult
    try {
      result = parseToolResult(rawResult)
    } catch (error) {
      const field = (error as { field?: string }).field
      const message = error instanceof Error ? error.message : '工具结果无效'
      throw validationError(message, field)
    }
    const turn = registry.get(turnId)
    if (turn === undefined) {
      const row = await transactions.withTenantContext(actor.tenantId, async (db) => {
        const resultRow = await db.query<{ member_id: Id; status: string }>(
          `SELECT c.member_id, t.status
           FROM lab_agent_turn t
           JOIN lab_agent_conversation c
             ON c.tenant_id = t.tenant_id AND c.conversation_id = t.conversation_id
           WHERE t.tenant_id = $1 AND t.turn_id = $2`,
          [actor.tenantId, turnId],
        )
        return resultRow.rows[0] ?? null
      })
      if (row === null || row.member_id !== actor.memberId) {
        throw notFoundError('轮次不存在')
      }
      throw conflictError('TURN_ENDED', '本轮已结束，不能继续推进')
    }
    if (turn.tenantId !== actor.tenantId || turn.memberId !== actor.memberId) {
      throw forbiddenError('不能提交其他用户的轮次结果')
    }
    if (result.turnId !== turnId) {
      throw validationError('工具结果的轮次与路径不一致', 'turnId')
    }
    if (
      result.conversationId !== turn.conversationId ||
      result.sessionId !== turn.sessionId ||
      !sameTarget(result.target, turn.target)
    ) {
      throw validationError('工具结果与当前轮次绑定不一致', 'callId')
    }

    const runAccept = async (): Promise<void> => {
      if (turn.deleted || turn.cancelRequested || turn.terminal) {
        throw conflictError('TURN_ENDED', '本轮已结束，不能继续推进')
      }
      const canonical = canonicalize(result)
      const already = turn.accepted.get(result.callId)
      if (already !== undefined) {
        if (already.canonical === canonical) return
        throw idempotencyConflictError()
      }
      const pending = turn.pending
      if (pending === null || pending.call.callId !== result.callId) {
        throw conflictError('TURN_CALL_MISMATCH', '没有等待中的匹配工具调用')
      }
      if (result.ok) {
        if (result.tool !== pending.call.tool) {
          throw validationError('工具结果的工具名称与待处理调用不一致', 'tool')
        }
        if (pending.call.tool === 'program.read' && result.tool === 'program.read') {
          const expected = pending.call.input
          const actual = result.result
          if (
            actual.boardId !== expected.boardId ||
            actual.language !== expected.language
          ) {
            throw validationError('读取程序结果与请求的板卡或语言不一致', 'result')
          }
        }
        if (pending.call.tool === 'signals.read' && result.tool === 'signals.read') {
          const requested = pending.call.input
          for (const window of result.result) {
            if (window.runId !== requested.runId) {
              throw validationError('测量窗口不属于请求的运行标识', 'result')
            }
          }
        }
      }
      const described = summarizeBrowserResult(pending.call, result)
      await transactions.withTenantContext(turn.tenantId, async (db) => {
        const active = await db.query<{ status: string }>(
          `SELECT t.status
           FROM lab_agent_turn t
           JOIN lab_agent_conversation c
             ON c.tenant_id = t.tenant_id AND c.conversation_id = t.conversation_id
           WHERE t.tenant_id = $1 AND t.conversation_id = $2 AND t.turn_id = $3
             AND c.member_id = $4`,
          [turn.tenantId, turn.conversationId, turn.turnId, turn.memberId],
        )
        const row = active.rows[0]
        if (row === undefined || row.status !== 'running') {
          throw conflictError('TURN_ENDED', '本轮已结束，不能继续推进')
        }
        const updated = await db.query<{ call_id: Id }>(
          `UPDATE lab_tool_call
           SET status = 'confirmed', result = $5::jsonb, result_ok = $6,
               error_code = $7, error_message = $8, summary = $9, run_id = $10,
               confirmed_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND turn_id = $3
             AND call_id = $4 AND status = 'pending'
           RETURNING call_id`,
          [
            turn.tenantId,
            turn.conversationId,
            turn.turnId,
            result.callId,
            JSON.stringify(result),
            result.ok,
            result.ok ? null : result.code,
            result.ok ? null : result.message,
            described.summary,
            described.runId,
          ],
        )
        if (updated.rows.length === 0) {
          throw conflictError('TURN_ENDED', '该工具调用已结束')
        }
      })
      turn.accepted.set(result.callId, { result, canonical })
      const currentPending = turn.pending
      if (
        currentPending !== null &&
        currentPending.call.callId === result.callId &&
        !currentPending.resolved
      ) {
        currentPending.resolved = true
        turn.pending = null
        turn.confirmedCalls.push(result.callId)
        currentPending.resolve(result)
      }
    }

    const next = turn.acceptQueue.then(runAccept, runAccept)
    turn.acceptQueue = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  async function loadConfirmedCallIds(
    db: import('../types').AiDb,
    tenantId: Id,
    turnId: Id,
  ): Promise<Id[]> {
    const result = await db.query<{ call_id: Id }>(
      `SELECT call_id
       FROM lab_tool_call
       WHERE tenant_id = $1 AND turn_id = $2 AND status = 'confirmed'
       ORDER BY call_order ASC`,
      [tenantId, turnId],
    )
    return result.rows.map((row) => row.call_id)
  }

  async function cancelTurn(
    actor: ActorContext,
    turnId: Id,
  ): Promise<{ completedCalls: Id[] }> {
    const active = registry.get(turnId)
    if (active !== undefined) {
      if (active.tenantId !== actor.tenantId || active.memberId !== actor.memberId) {
        throw forbiddenError('不能取消其他用户的轮次')
      }
      const completedCalls = [...active.confirmedCalls]
      requestTurnCancel(active)
      await transactions.withTenantContext(actor.tenantId, async (db) => {
        const updated = await db.query<{ turn_id: Id }>(
          `UPDATE lab_agent_turn
           SET status = 'cancelled', updated_at = now(), completed_at = COALESCE(completed_at, now())
           WHERE tenant_id = $1 AND conversation_id = $2 AND turn_id = $3 AND status = 'running'
           RETURNING turn_id`,
          [actor.tenantId, active.conversationId, turnId],
        )
        if (updated.rows.length > 0) {
          await db.query(
            `UPDATE lab_agent_conversation
             SET updated_at = now()
             WHERE tenant_id = $1 AND conversation_id = $2`,
            [actor.tenantId, active.conversationId],
          )
        }
      })
      return { completedCalls }
    }

    return transactions.withTenantContext(actor.tenantId, async (db) => {
      const result = await db.query<{
        member_id: Id
        status: string
        conversation_id: Id
      }>(
        `SELECT c.member_id, t.status, t.conversation_id
         FROM lab_agent_turn t
         JOIN lab_agent_conversation c
           ON c.tenant_id = t.tenant_id AND c.conversation_id = t.conversation_id
         WHERE t.tenant_id = $1 AND t.turn_id = $2`,
        [actor.tenantId, turnId],
      )
      const row = result.rows[0]
      if (row === undefined || row.member_id !== actor.memberId) {
        throw notFoundError('轮次不存在')
      }
      if (row.status === 'running') {
        await db.query(
          `UPDATE lab_agent_turn
           SET status = 'cancelled', updated_at = now(), completed_at = COALESCE(completed_at, now())
           WHERE tenant_id = $1 AND turn_id = $2 AND status = 'running'`,
          [actor.tenantId, turnId],
        )
      }
      const completedCalls = await loadConfirmedCallIds(db, actor.tenantId, turnId)
      return { completedCalls }
    })
  }

  return {
    startTurn,
    acceptToolResult,
    cancelTurn,
  }
}
