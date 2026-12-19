import type {
  AssistantModelMessage,
  ModelMessage,
  ToolCallPart,
  ToolModelMessage,
  ToolResultPart,
} from 'ai'
import type { Id } from '@edu/contracts'
import { KNOWLEDGE_TOOL_NAMES, TOOL_NAMES } from '@edu/contracts'
import { toModelToolName, type PlatformToolName } from '../tools/registry'
import type { AiDb } from '../types'
import { streamTextToText } from '../models/stream'
import type { ResolvedModel } from '../types'

export const AUTO_COMPACTION_INPUT_TOKENS = 300_000
export const RETAINED_RECENT_TURNS = 6
export const LARGE_TOOL_RESULT_THRESHOLD = 2000

export interface ConversationContextRow {
  summary: string | null
  summarized_through: number
  title: string
  project_id: Id | null
  template_id: Id | null
}

export interface HistoryTurnRow {
  turn_id: Id
  turn_seq: number
  user_message: string
  reply: string
  status: 'running' | 'complete' | 'cancelled' | 'failed'
}

export interface HistoryToolCallRow {
  tenant_id: Id
  conversation_id: Id
  turn_id: Id
  call_id: Id
  call_order: number
  sdk_tool_call_id: string
  tool: string
  input: unknown
  edit_seq: number
  status: 'pending' | 'confirmed'
  result: unknown
  result_ok: boolean | null
  error_code: string | null
  error_message: string | null
  summary: string | null
  run_id: string | null
  created_at: Date | string
  confirmed_at: Date | string | null
}

function isPlatformToolName(tool: string): tool is PlatformToolName {
  return (
    (TOOL_NAMES as readonly string[]).includes(tool) ||
    (KNOWLEDGE_TOOL_NAMES as readonly string[]).includes(tool)
  )
}

function modelToolName(tool: string): string {
  if (isPlatformToolName(tool)) return toModelToolName(tool)
  return tool.replaceAll('.', '_')
}

function modelInputForHistory(tool: string, input: unknown): unknown {
  if (tool !== 'run.control') return input
  if (typeof input === 'string') return { action: input }
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    const object = input as Record<string, unknown>
    if (typeof object.action === 'string') return object
  }
  return input
}

export function largeToolOutputText(call: HistoryToolCallRow): string {
  if (call.summary === null) {
    return `原调用 ${call.call_id}（工具 ${call.tool}，SDK 调用 ${call.sdk_tool_call_id}）结果摘要：无可用摘要`
  }
  const runText = call.run_id !== null ? `，runId=${call.run_id}` : ''
  return `原调用 ${call.call_id}（工具 ${call.tool}，SDK 调用 ${call.sdk_tool_call_id}${runText}）结果摘要：${call.summary}`
}

function outputTextForStoredCall(call: HistoryToolCallRow): string {
  const serialized = call.result === null || call.result === undefined ? '' : JSON.stringify(call.result)
  if (serialized.length > LARGE_TOOL_RESULT_THRESHOLD) {
    return largeToolOutputText(call)
  }
  if (serialized.length > 0) return serialized
  if (call.summary !== null) return call.summary
  return call.result_ok === true ? '执行成功' : '执行失败'
}

export function historyTurnsToMessages(
  turns: readonly HistoryTurnRow[],
  callsByTurn: Map<Id, HistoryToolCallRow[]>,
): ModelMessage[] {
  const messages: ModelMessage[] = []
  for (const turn of turns) {
    messages.push({ role: 'user', content: turn.user_message })
    const calls = (callsByTurn.get(turn.turn_id) ?? []).filter(
      (call) => call.status === 'confirmed' && call.sdk_tool_call_id.length > 0,
    )
    if (calls.length > 0) {
      const callParts: ToolCallPart[] = calls.map((call) => ({
        type: 'tool-call',
        toolCallId: call.sdk_tool_call_id,
        toolName: modelToolName(call.tool),
        input: modelInputForHistory(call.tool, call.input),
      }))
      const assistantToolMessage: AssistantModelMessage = {
        role: 'assistant',
        content: callParts,
      }
      messages.push(assistantToolMessage)
      const resultParts: ToolResultPart[] = calls.map((call) => ({
        type: 'tool-result',
        toolCallId: call.sdk_tool_call_id,
        toolName: modelToolName(call.tool),
        output: { type: 'text', value: outputTextForStoredCall(call) },
      }))
      const toolMessage: ToolModelMessage = { role: 'tool', content: resultParts }
      messages.push(toolMessage)
    }
    if (turn.reply.trim().length > 0) {
      messages.push({ role: 'assistant', content: turn.reply })
    }
  }
  return messages
}

export async function loadConversationContext(
  db: AiDb,
  tenantId: Id,
  conversationId: Id,
): Promise<ConversationContextRow | null> {
  const result = await db.query<ConversationContextRow>(
    `SELECT summary, summarized_through, title, project_id, template_id
     FROM lab_agent_conversation
     WHERE tenant_id = $1 AND conversation_id = $2`,
    [tenantId, conversationId],
  )
  return result.rows[0] ?? null
}

export async function loadEndedTurns(
  db: AiDb,
  tenantId: Id,
  conversationId: Id,
  afterTurnSeq: number,
  upToTurnSeq?: number,
): Promise<{ turns: HistoryTurnRow[]; callsByTurn: Map<Id, HistoryToolCallRow[]> }> {
  const params: unknown[] = [tenantId, conversationId, afterTurnSeq]
  let upperClause = ''
  if (upToTurnSeq !== undefined) {
    params.push(upToTurnSeq)
    upperClause = ` AND turn_seq <= $4`
  }
  const turnRows = await db.query<HistoryTurnRow>(
    `SELECT turn_id, turn_seq, user_message, reply, status
     FROM lab_agent_turn
     WHERE tenant_id = $1 AND conversation_id = $2 AND status <> 'running'
       AND turn_seq > $3${upperClause}
     ORDER BY turn_seq ASC`,
    params,
  )
  if (turnRows.rows.length === 0) {
    return { turns: [], callsByTurn: new Map() }
  }
  const turnIds = turnRows.rows.map((turn) => turn.turn_id)
  const callRows = await db.query<HistoryToolCallRow>(
    `SELECT tenant_id, conversation_id, turn_id, call_id, call_order, sdk_tool_call_id,
            tool, input, edit_seq, status, result, result_ok, error_code, error_message,
            summary, run_id, created_at, confirmed_at
     FROM lab_tool_call
     WHERE tenant_id = $1 AND conversation_id = $2 AND turn_id = ANY($3::text[])
     ORDER BY turn_id ASC, call_order ASC`,
    [tenantId, conversationId, turnIds],
  )
  const callsByTurn = new Map<Id, HistoryToolCallRow[]>()
  for (const call of callRows.rows) {
    const list = callsByTurn.get(call.turn_id)
    if (list === undefined) callsByTurn.set(call.turn_id, [call])
    else list.push(call)
  }
  return { turns: turnRows.rows, callsByTurn }
}

export async function loadHistoryForModel(
  db: AiDb,
  tenantId: Id,
  conversationId: Id,
): Promise<{
  summary: string | null
  summarizedThrough: number
  historyMessages: ModelMessage[]
}> {
  const conversation = await loadConversationContext(db, tenantId, conversationId)
  if (conversation === null) {
    throw new Error('对话不存在')
  }
  const { turns, callsByTurn } = await loadEndedTurns(
    db,
    tenantId,
    conversationId,
    conversation.summarized_through,
  )
  return {
    summary: conversation.summary,
    summarizedThrough: conversation.summarized_through,
    historyMessages: historyTurnsToMessages(turns, callsByTurn),
  }
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}…`
}

function renderTurnsForSummary(
  turns: readonly HistoryTurnRow[],
  callsByTurn: Map<Id, HistoryToolCallRow[]>,
): string {
  const blocks: string[] = []
  for (const turn of turns) {
    const lines: string[] = []
    lines.push(`第 ${turn.turn_seq} 轮（${turn.status}）`)
    lines.push(`用户: ${turn.user_message}`)
    const calls = callsByTurn.get(turn.turn_id) ?? []
    for (const call of calls) {
      if (call.status !== 'confirmed') continue
      const inputText = truncate(
        call.input === null || call.input === undefined ? '{}' : JSON.stringify(call.input),
        500,
      )
      const resultText = truncate(call.summary ?? '无摘要', 800)
      const runText = call.run_id !== null ? ` runId=${call.run_id}` : ''
      lines.push(
        `工具调用 ${call.call_order} [${call.tool}] 调用标识=${call.call_id}${runText} 输入=${inputText} 结果=${resultText}`,
      )
    }
    lines.push(`助手: ${turn.reply}`)
    blocks.push(lines.join('\n'))
  }
  return blocks.join('\n\n')
}

export interface CompactionResult {
  compacted: boolean
  concurrencyReloaded: boolean
  summary: string | null
  summarizedThrough: number
}

const COMPACTION_SYSTEM_PROMPT = `你是实验教学对话的滚动摘要生成器。请把已有摘要和新增的对话轮次合并为一份新的中文摘要。
摘要只保留有助于后续实验助手继续帮助用户的事实：实验目标与要求、用户明确提出的约束、已完成并确认的操作及其结果、运行标识与关键测量、未解决的问题与待验证项。
不要新增未出现的事实，不要保留寒暄和重复内容，不要输出评分答案或批阅草稿，只输出摘要正文。`

export async function runCompaction(input: {
  withTenantContext: <T>(tenantId: Id, work: (db: AiDb) => Promise<T>) => Promise<T>
  resolveCompactionModel: () => Promise<ResolvedModel>
  tenantId: Id
  conversationId: Id
  abortSignal?: AbortSignal
}): Promise<CompactionResult> {
  const planning = await input.withTenantContext(input.tenantId, async (db) => {
    const conversation = await loadConversationContext(db, input.tenantId, input.conversationId)
    if (conversation === null) {
      throw new Error('对话不存在')
    }
    const recentSeqs = await db.query<{ turn_seq: number }>(
      `SELECT turn_seq
       FROM lab_agent_turn
       WHERE tenant_id = $1 AND conversation_id = $2 AND status <> 'running'
       ORDER BY turn_seq DESC
       LIMIT $3`,
      [input.tenantId, input.conversationId, RETAINED_RECENT_TURNS + 1],
    )
    if (recentSeqs.rows.length <= RETAINED_RECENT_TURNS) {
      return { conversation, newCutoff: conversation.summarized_through, turnsToSummarize: null }
    }
    const newCutoff = recentSeqs.rows[RETAINED_RECENT_TURNS].turn_seq
    if (newCutoff <= conversation.summarized_through) {
      return { conversation, newCutoff: conversation.summarized_through, turnsToSummarize: null }
    }
    const loaded = await loadEndedTurns(
      db,
      input.tenantId,
      input.conversationId,
      conversation.summarized_through,
      newCutoff,
    )
    if (loaded.turns.length === 0) {
      return { conversation, newCutoff: conversation.summarized_through, turnsToSummarize: null }
    }
    return { conversation, newCutoff, turnsToSummarize: loaded }
  })

  if (planning.turnsToSummarize === null) {
    return {
      compacted: false,
      concurrencyReloaded: false,
      summary: planning.conversation.summary,
      summarizedThrough: planning.conversation.summarized_through,
    }
  }

  const transcript = renderTurnsForSummary(
    planning.turnsToSummarize.turns,
    planning.turnsToSummarize.callsByTurn,
  )
  const previousSummary = planning.conversation.summary
  const prompt = `已有摘要:\n${previousSummary !== null && previousSummary.trim().length > 0 ? previousSummary : '（无）'}\n\n新增轮次:\n${transcript}`
  const model = await input.resolveCompactionModel()
  const summaryText = (
    await streamTextToText({
      model,
      system: COMPACTION_SYSTEM_PROMPT,
      prompt,
      ...(input.abortSignal !== undefined ? { abortSignal: input.abortSignal } : {}),
    })
  ).trim()
  if (summaryText.length === 0) {
    throw new Error('摘要模型返回空内容')
  }

  const expectedOldCutoff = planning.conversation.summarized_through
  const newCutoff = planning.newCutoff
  return input.withTenantContext(input.tenantId, async (db) => {
    const updated = await db.query<{ conversation_id: Id }>(
      `UPDATE lab_agent_conversation
       SET summary = $3, summarized_through = $4
       WHERE tenant_id = $1 AND conversation_id = $2 AND summarized_through = $5
       RETURNING conversation_id`,
      [input.tenantId, input.conversationId, summaryText, newCutoff, expectedOldCutoff],
    )
    if (updated.rows.length > 0) {
      return {
        compacted: true,
        concurrencyReloaded: false,
        summary: summaryText,
        summarizedThrough: newCutoff,
      }
    }
    const current = await loadConversationContext(db, input.tenantId, input.conversationId)
    if (current === null) {
      throw new Error('对话不存在')
    }
    return {
      compacted: true,
      concurrencyReloaded: true,
      summary: current.summary,
      summarizedThrough: current.summarized_through,
    }
  })
}
