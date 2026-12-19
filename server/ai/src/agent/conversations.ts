import { randomUUID } from 'node:crypto'
import { parseAssistantTarget } from '@edu/contracts'
import type { AssistantTarget, ConversationView, HistoryTurn, Id, Page } from '@edu/contracts'
import {
  idempotencyConflictError,
  notFoundError,
  validationError,
} from '../errors'
import type { AiDb, ActorContext, AiModuleTransactions, AiPorts } from '../types'
import { toIso } from '../db'
import {
  checkTargetAccess,
  loadTargetContext,
  parseTargetQuery,
} from '../context/target'
import { ActiveTurnRegistry, requestTurnCancel } from './state'
import type { TargetContext } from '../context/target'

export interface ConversationServiceOptions {
  transactions: AiModuleTransactions
  ports: AiPorts
  now: () => Date
  registry: ActiveTurnRegistry
}

interface ConversationRow {
  tenant_id: Id
  conversation_id: Id
  member_id: Id
  title: string
  create_request_id: Id
  project_id: Id | null
  template_id: Id | null
  summary: string | null
  summarized_through: number
  created_at: Date | string
  updated_at: Date | string
}

interface ConversationListRow extends ConversationRow {
  updated_at_cursor: string
}

interface TurnRow {
  turn_id: Id
  turn_seq: number
  user_message: string
  reply: string
  status: HistoryTurn['status']
  created_at: Date | string
}

interface CallRow {
  turn_id: Id
  call_id: Id
  call_order: number
  tool: string
  summary: string | null
  run_id: Id | null
}

const DEFAULT_PAGE_LIMIT = 20
const MAX_PAGE_LIMIT = 100

function resolveLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_LIMIT
  if (!Number.isInteger(limit) || limit < 0) {
    throw validationError('limit 必须是非负整数', 'limit')
  }
  if (limit === 0) return DEFAULT_PAGE_LIMIT
  return Math.min(limit, MAX_PAGE_LIMIT)
}

function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string): unknown {
  try {
    const text = Buffer.from(cursor, 'base64url').toString('utf8')
    return JSON.parse(text) as unknown
  } catch {
    throw validationError('cursor 无效', 'cursor')
  }
}

function targetFromConversationRow(row: ConversationRow): AssistantTarget {
  if (row.project_id !== null) {
    return { kind: 'project', projectId: row.project_id }
  }
  if (row.template_id !== null) {
    return { kind: 'template', templateId: row.template_id }
  }
  throw new Error('对话目标缺失')
}

function sameTarget(left: AssistantTarget, right: AssistantTarget): boolean {
  if (left.kind === 'project' && right.kind === 'project') {
    return left.projectId === right.projectId
  }
  if (left.kind === 'template' && right.kind === 'template') {
    return left.templateId === right.templateId
  }
  return false
}

function conversationView(row: ConversationRow): ConversationView {
  return {
    conversationId: row.conversation_id,
    target: targetFromConversationRow(row),
    title: row.title,
    updatedAt: toIso(row.updated_at),
  }
}

function parseInputTarget(value: unknown): AssistantTarget {
  try {
    return parseAssistantTarget(value)
  } catch (error) {
    const field = (error as { field?: string }).field
    const message = error instanceof Error ? error.message : '目标无效'
    throw validationError(message, field)
  }
}

async function loadConversationRow(
  db: AiDb,
  tenantId: Id,
  conversationId: Id,
): Promise<ConversationRow | null> {
  const result = await db.query<ConversationRow>(
    `SELECT tenant_id, conversation_id, member_id, title, create_request_id,
            project_id, template_id, summary, summarized_through, created_at, updated_at
     FROM lab_agent_conversation
     WHERE tenant_id = $1 AND conversation_id = $2`,
    [tenantId, conversationId],
  )
  return result.rows[0] ?? null
}

export function createConversationService(options: ConversationServiceOptions) {
  const { transactions, ports, registry } = options

  async function authorizeConversationTarget(
    actor: ActorContext,
    target: AssistantTarget,
  ): Promise<TargetContext> {
    const context = await loadTargetContext(ports, actor, target)
    await checkTargetAccess(ports, actor, context)
    return context
  }

  async function listConversations(
    actor: ActorContext,
    query: { kind: AssistantTarget['kind']; projectId?: Id; templateId?: Id; cursor?: string; limit?: number },
  ): Promise<Page<ConversationView>> {
    const target = parseTargetQuery(query)
    await authorizeConversationTarget(actor, target)
    const limit = resolveLimit(query.limit)
    let cursorUpdatedAt: string | null = null
    let cursorConversationId: string | null = null
    if (query.cursor !== undefined) {
      const decoded = decodeCursor(query.cursor) as {
        updatedAt?: unknown
        conversationId?: unknown
      }
      if (
        typeof decoded.updatedAt !== 'string' ||
        typeof decoded.conversationId !== 'string'
      ) {
        throw validationError('cursor 无效', 'cursor')
      }
      cursorUpdatedAt = decoded.updatedAt
      cursorConversationId = decoded.conversationId
    }

    return transactions.withTenantContext(actor.tenantId, async (db) => {
      const params: unknown[] = [actor.tenantId, actor.memberId]
      let targetClause: string
      if (target.kind === 'project') {
        params.push(target.projectId)
        targetClause = `project_id = $3`
      } else {
        params.push(target.templateId)
        targetClause = `template_id = $3`
      }
      let cursorClause = ''
      if (cursorUpdatedAt !== null && cursorConversationId !== null) {
        params.push(cursorUpdatedAt, cursorConversationId)
        cursorClause = ` AND (updated_at < $${params.length - 1}::timestamptz OR (updated_at = $${params.length - 1}::timestamptz AND conversation_id < $${params.length}))`
      }
      const limitParamIndex = params.length + 1
      params.push(limit + 1)
      const result = await db.query<ConversationListRow>(
        `SELECT tenant_id, conversation_id, member_id, title, create_request_id,
                project_id, template_id, summary, summarized_through, created_at, updated_at,
                updated_at::text AS updated_at_cursor
         FROM lab_agent_conversation
         WHERE tenant_id = $1 AND member_id = $2 AND ${targetClause}${cursorClause}
         ORDER BY updated_at DESC, conversation_id DESC
         LIMIT $${limitParamIndex}`,
        params,
      )
      const hasMore = result.rows.length > limit
      const rows = hasMore ? result.rows.slice(0, limit) : result.rows
      const page: Page<ConversationView> = {
        items: rows.map(conversationView),
      }
      const last = rows[rows.length - 1]
      if (hasMore && last !== undefined) {
        page.nextCursor = encodeCursor({
          updatedAt: last.updated_at_cursor,
          conversationId: last.conversation_id,
        })
      }
      return page
    })
  }

  async function createConversation(
    actor: ActorContext,
    input: { target: AssistantTarget; requestId: Id },
  ): Promise<ConversationView> {
    const target = parseInputTarget(input.target)
    if (typeof input.requestId !== 'string' || input.requestId.length === 0) {
      throw validationError('requestId 不能为空', 'requestId')
    }
    const context = await loadTargetContext(ports, actor, target)
    await checkTargetAccess(ports, actor, context)
    const title = context.title ?? '新对话'
    const projectId = target.kind === 'project' ? target.projectId : null
    const templateId = target.kind === 'template' ? target.templateId : null

    return transactions.withTenantContext(actor.tenantId, async (db) => {
      const existing = await db.query<ConversationRow>(
        `SELECT tenant_id, conversation_id, member_id, title, create_request_id,
                project_id, template_id, summary, summarized_through, created_at, updated_at
         FROM lab_agent_conversation
         WHERE tenant_id = $1 AND member_id = $2 AND create_request_id = $3`,
        [actor.tenantId, actor.memberId, input.requestId],
      )
      const existingRow = existing.rows[0]
      if (existingRow !== undefined) {
        if (!sameTarget(targetFromConversationRow(existingRow), target)) {
          throw idempotencyConflictError()
        }
        return conversationView(existingRow)
      }
      const conversationId = randomUUID()
      const inserted = await db.query<ConversationRow>(
        `INSERT INTO lab_agent_conversation (
           tenant_id, conversation_id, member_id, title, create_request_id,
           project_id, template_id, summary, summarized_through, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, 0, now(), now())
         ON CONFLICT (tenant_id, member_id, create_request_id) DO NOTHING
         RETURNING tenant_id, conversation_id, member_id, title, create_request_id,
                   project_id, template_id, summary, summarized_through, created_at, updated_at`,
        [
          actor.tenantId,
          conversationId,
          actor.memberId,
          title,
          input.requestId,
          projectId,
          templateId,
        ],
      )
      const row = inserted.rows[0]
      if (row !== undefined) {
        return conversationView(row)
      }
      const raced = await db.query<ConversationRow>(
        `SELECT tenant_id, conversation_id, member_id, title, create_request_id,
                project_id, template_id, summary, summarized_through, created_at, updated_at
         FROM lab_agent_conversation
         WHERE tenant_id = $1 AND member_id = $2 AND create_request_id = $3`,
        [actor.tenantId, actor.memberId, input.requestId],
      )
      const racedRow = raced.rows[0]
      if (racedRow === undefined) {
        throw new Error('创建对话后未读取到记录')
      }
      if (!sameTarget(targetFromConversationRow(racedRow), target)) {
        throw idempotencyConflictError()
      }
      return conversationView(racedRow)
    })
  }

  async function authorizeConversationAccess(
    actor: ActorContext,
    conversationId: Id,
  ): Promise<ConversationRow> {
    const row = await transactions.withTenantContext(actor.tenantId, (db) =>
      loadConversationRow(db, actor.tenantId, conversationId),
    )
    if (row === null || row.member_id !== actor.memberId) {
      throw notFoundError('对话不存在')
    }
    await authorizeConversationTarget(actor, targetFromConversationRow(row))
    return row
  }

  async function listTurns(
    actor: ActorContext,
    conversationId: Id,
    query: { cursor?: string; limit?: number },
  ): Promise<Page<HistoryTurn>> {
    await authorizeConversationAccess(actor, conversationId)
    const limit = resolveLimit(query.limit)
    let beforeSeq: number | null = null
    if (query.cursor !== undefined) {
      const decoded = decodeCursor(query.cursor) as { beforeSeq?: unknown }
      if (
        typeof decoded.beforeSeq !== 'number' ||
        !Number.isInteger(decoded.beforeSeq) ||
        decoded.beforeSeq <= 0
      ) {
        throw validationError('cursor 无效', 'cursor')
      }
      beforeSeq = decoded.beforeSeq
    }
    return transactions.withTenantContext(actor.tenantId, async (db) => {
      const params: unknown[] = [actor.tenantId, conversationId]
      let cursorClause = ''
      if (beforeSeq !== null) {
        params.push(beforeSeq)
        cursorClause = ` AND turn_seq < $${params.length}`
      }
      params.push(limit + 1)
      const result = await db.query<TurnRow>(
        `SELECT turn_id, turn_seq, user_message, reply, status, created_at
         FROM lab_agent_turn
         WHERE tenant_id = $1 AND conversation_id = $2${cursorClause}
         ORDER BY turn_seq DESC
         LIMIT $${params.length}`,
        params,
      )
      const hasMore = result.rows.length > limit
      const selected = hasMore ? result.rows.slice(0, limit) : result.rows
      selected.reverse()
      const turnIds = selected.map((turn) => turn.turn_id)
      const callsByTurn = new Map<Id, CallRow[]>()
      if (turnIds.length > 0) {
        const callResult = await db.query<CallRow>(
          `SELECT turn_id, call_id, call_order, tool, summary, run_id
           FROM lab_tool_call
           WHERE tenant_id = $1 AND conversation_id = $2
             AND turn_id = ANY($3::text[])
             AND status = 'confirmed' AND summary IS NOT NULL
           ORDER BY turn_id ASC, call_order ASC`,
          [actor.tenantId, conversationId, turnIds],
        )
        for (const call of callResult.rows) {
          const list = callsByTurn.get(call.turn_id)
          if (list === undefined) callsByTurn.set(call.turn_id, [call])
          else list.push(call)
        }
      }
      const items: HistoryTurn[] = selected.map((turn) => {
        const steps = (callsByTurn.get(turn.turn_id) ?? []).map((call) => {
          const step: HistoryTurn['steps'][number] = {
            callId: call.call_id,
            tool: call.tool as HistoryTurn['steps'][number]['tool'],
            summary: call.summary ?? '',
          }
          if (call.run_id !== null) {
            step.runId = call.run_id
          }
          return step
        })
        return {
          turnId: turn.turn_id,
          createdAt: toIso(turn.created_at),
          message: turn.user_message,
          reply: turn.reply,
          status: turn.status,
          steps,
        }
      })
      const page: Page<HistoryTurn> = { items }
      const oldest = selected[0]
      if (hasMore && oldest !== undefined) {
        page.nextCursor = encodeCursor({ beforeSeq: oldest.turn_seq })
      }
      return page
    })
  }

  async function deleteConversation(actor: ActorContext, conversationId: Id): Promise<void> {
    await authorizeConversationAccess(actor, conversationId)
    for (const turn of registry.forConversation(conversationId)) {
      if (turn.actor.tenantId === actor.tenantId && turn.memberId === actor.memberId) {
        turn.deleted = true
        requestTurnCancel(turn)
      }
    }
    await transactions.withTenantContext(actor.tenantId, async (db) => {
      const locked = await db.query<{ conversation_id: Id }>(
        `SELECT conversation_id
         FROM lab_agent_conversation
         WHERE tenant_id = $1 AND conversation_id = $2 AND member_id = $3
         FOR UPDATE`,
        [actor.tenantId, conversationId, actor.memberId],
      )
      if (locked.rows.length === 0) {
        throw notFoundError('对话不存在')
      }
      await db.query(
        `DELETE FROM lab_agent_conversation
         WHERE tenant_id = $1 AND conversation_id = $2 AND member_id = $3`,
        [actor.tenantId, conversationId, actor.memberId],
      )
    })
  }

  return {
    listConversations,
    createConversation,
    listTurns,
    deleteConversation,
  }
}
