import { ref } from 'vue'
import type {
  AssistantTarget,
  ConversationView,
  HistoryTurn,
  KnowledgeToolName,
  MeasurementWindow,
  PageQuery,
  RunAck,
  RunAction,
  RunExcerpt,
  Target,
  ToolCall,
  ToolResult,
  TurnRequest,
} from '@edu/contracts'
import {
  createToolSession,
  disposeSession,
  endTurn,
  execute,
  type ToolSession,
} from '@edu/ai-tools'
import type { Engine } from '@edu/engine'
import { ApiError, requestWithAccess, streamTurn } from '../api'
import { isUnauthorized, redirectToLogin, summarizeError } from './errors'

export type AssistantMode = 'guide' | 'operate'
export type AssistantPermission = 'off' | 'guide' | 'full'

export interface AssistantToolRecord {
  callId: string
  tool: ToolCall['tool']
  status: 'running' | 'ok' | 'error' | 'cancelled'
  summary: string
}

export interface AssistantKnowledgeRecord {
  callId: string
  tool: KnowledgeToolName
  summary: string
}

export interface AssistantLiveTurn {
  turnId: string | null
  userMessage: string
  reply: string
  tools: AssistantToolRecord[]
  knowledge: AssistantKnowledgeRecord[]
  status: 'streaming' | 'complete' | 'cancelled' | 'failed'
  failureCode: string | null
  failureMessage: string | null
  completedCalls: string[]
}

export interface AssistantOptions {
  target: AssistantTarget
  sessionId: string
  engine: Engine
  permission: () => AssistantPermission
  canEdit: () => boolean
  isExpired: () => boolean
  getEditSeq: () => number
  runSummary: () => RunExcerpt
  controlRun: (action: RunAction) => Promise<RunAck>
  readMeasurements: (channelIds: string[]) => Promise<MeasurementWindow[]>
  highlight: (target: Target) => void
  onAccessUntil?: (until: number | null) => void
}

export interface AssistantController {
  readonly conversations: ConversationView[]
  readonly conversationsLoading: boolean
  readonly conversationsLoadingMore: boolean
  readonly conversationsError: string
  readonly conversationsCursor: string | null
  readonly currentConversationId: string | null
  readonly turns: HistoryTurn[]
  readonly turnsLoading: boolean
  readonly turnsLoadingMore: boolean
  readonly turnsError: string
  readonly turnsCursor: string | null
  readonly liveTurn: AssistantLiveTurn | null
  readonly actionError: string
  readonly creating: boolean
  readonly deleting: boolean
  readonly sending: boolean
  initialize(): Promise<void>
  reloadConversations(): Promise<void>
  loadMoreConversations(): Promise<void>
  selectConversation(conversationId: string): Promise<void>
  createConversation(): Promise<ConversationView | null>
  deleteCurrentConversation(): Promise<void>
  loadOlderTurns(): Promise<void>
  send(message: string, mode: AssistantMode): Promise<void>
  stopActiveTurn(): Promise<void>
  closeActiveTurn(): Promise<void>
  dispose(): void
}

interface ActiveTurn {
  token: number
  conversationId: string
  turnId: string | null
  controller: AbortController
  mode: AssistantMode
  ended: boolean
  live: AssistantLiveTurn
}

const TOOL_LABELS: Record<ToolCall['tool'], string> = {
  'scene.inspect': '查看场景',
  'run.inspect': '查看运行摘要',
  'signals.read': '读取信号样本',
  'program.read': '读取程序',
  'view.highlight': '高亮目标',
  'design.edit': '修改设计',
  'program.edit': '修改程序',
  'run.control': '控制运行仿真',
}

const KNOWLEDGE_LABELS: Record<KnowledgeToolName, string> = {
  'device.lookup': '设备资料查询',
  'course.read': '课程内容读取',
  'knowledge.search': '知识库检索',
}

export function knowledgeToolLabel(tool: KnowledgeToolName): string {
  return KNOWLEDGE_LABELS[tool]
}

export function toolLabel(tool: ToolCall['tool']): string {
  return TOOL_LABELS[tool]
}

export function stepLabel(tool: ToolCall['tool'] | KnowledgeToolName): string {
  if (
    tool === 'device.lookup' ||
    tool === 'course.read' ||
    tool === 'knowledge.search'
  ) {
    return KNOWLEDGE_LABELS[tool]
  }
  return TOOL_LABELS[tool]
}

function describeToolResult(result: ToolResult): string {
  if (!result.ok) {
    return `失败（${result.code}）：${result.message}`
  }
  switch (result.tool) {
    case 'scene.inspect':
      return `设备 ${result.result.devices.length} 个，连接 ${result.result.connections.length} 条`
    case 'run.inspect':
      return `状态 ${result.result.state}${result.result.runId ? ` · 运行 ${result.result.runId}` : ''}`
    case 'signals.read':
      return `读取 ${result.result.length} 个通道窗口`
    case 'program.read':
      return `${result.result.language} · ${result.result.boardId}`
    case 'view.highlight':
      return '已高亮目标部件'
    case 'design.edit':
      return `设计版本 #${result.editSeq}：设备 ${result.result.deviceIds.length}，连接 ${result.result.connectionIds.length}，程序 ${result.result.boardIds.length}`
    case 'program.edit':
      return `设计版本 #${result.editSeq}：程序板 ${result.result.boardIds.length}`
    case 'run.control':
      return `仿真状态 ${result.result.state}`
  }
}

function makeRequestId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`.replace(/[^a-zA-Z0-9_.:-]/g, '-')
}

function assistantErrorText(cause: unknown): string {
  if (isUnauthorized(cause)) {
    redirectToLogin()
    return '会话已失效，正在返回登录页。'
  }
  return summarizeError(cause).message
}

export function createAssistant(options: AssistantOptions): AssistantController {
  const { target } = options
  const conversations = ref<ConversationView[]>([])
  const conversationsLoading = ref(false)
  const conversationsLoadingMore = ref(false)
  const conversationsError = ref('')
  const conversationsCursor = ref<string | null>(null)
  const currentConversationId = ref<string | null>(null)
  const turns = ref<HistoryTurn[]>([])
  const turnsLoading = ref(false)
  const turnsLoadingMore = ref(false)
  const turnsError = ref('')
  const turnsCursor = ref<string | null>(null)
  const liveTurn = ref<AssistantLiveTurn | null>(null)
  const actionError = ref('')
  const creating = ref(false)
  const deleting = ref(false)
  const sending = ref(false)

  const storageKey = `edu3d-lab.assistant.conversation:${target.kind}:${
    target.kind === 'project' ? target.projectId : target.templateId
  }`

  let disposed = false
  let turnCounter = 0
  let historyToken = 0
  let active: ActiveTurn | null = null
  let toolSession: ToolSession | null = null
  let pendingCreateRequestId: string | null = null
  const deletedConversationIds = new Set<string>()

  function targetQuery(): { kind: 'project'; projectId: string } | { kind: 'template'; templateId: string } {
    if (target.kind === 'project') {
      return { kind: 'project', projectId: target.projectId }
    }
    return { kind: 'template', templateId: target.templateId }
  }

  function readSavedConversationId(): string | null {
    return localStorage.getItem(storageKey)
  }

  function writeSavedConversationId(conversationId: string | null): void {
    if (conversationId === null) {
      localStorage.removeItem(storageKey)
    } else {
      localStorage.setItem(storageKey, conversationId)
    }
  }

  function ensureToolSession(): ToolSession {
    if (toolSession === null) {
      toolSession = createToolSession({
        engine: options.engine,
        context: () => ({
          sessionId: options.sessionId,
          conversationId: active?.conversationId ?? currentConversationId.value ?? '',
          target: options.target,
          mode: active?.mode ?? 'guide',
          canEdit: options.canEdit(),
        }),
        run: {
          summary: () => options.runSummary(),
          control: (action) => options.controlRun(action),
        },
        measurements: {
          read: (channelIds) => options.readMeasurements(channelIds),
        },
        view: {
          highlight: (next) => options.highlight(next),
        },
      })
    }
    return toolSession
  }

  function isAccepting(turn: ActiveTurn): boolean {
    return (
      !disposed &&
      active === turn &&
      !turn.ended &&
      !options.isExpired() &&
      !deletedConversationIds.has(turn.conversationId)
    )
  }

  async function loadTurns(conversationId: string, older: boolean): Promise<void> {
    const token = ++historyToken
    if (older) turnsLoadingMore.value = true
    else turnsLoading.value = true
    turnsError.value = ''
    try {
      const query: PageQuery = { limit: 20 }
      if (older && turnsCursor.value !== null) query.cursor = turnsCursor.value
      const response = await requestWithAccess(
        'GET /agent/conversations/:id/turns',
        query,
        { id: conversationId },
      )
      options.onAccessUntil?.(response.accessUntil)
      if (disposed || token !== historyToken) return
      if (currentConversationId.value !== conversationId) return
      const liveId = liveTurn.value?.turnId ?? null
      const items = response.data.items.filter((turn) => turn.turnId !== liveId)
      if (older) {
        const existing = new Set(turns.value.map((turn) => turn.turnId))
        const olderItems = items.filter((turn) => !existing.has(turn.turnId))
        turns.value = [...olderItems, ...turns.value]
      } else {
        turns.value = [...items]
      }
      turnsCursor.value = response.data.nextCursor ?? null
    } catch (cause) {
      if (disposed || token !== historyToken) return
      turnsError.value = assistantErrorText(cause)
    } finally {
      if (token === historyToken) {
        turnsLoading.value = false
        turnsLoadingMore.value = false
      }
    }
  }

  async function applySelection(conversationId: string | null): Promise<void> {
    historyToken += 1
    currentConversationId.value = conversationId
    liveTurn.value = null
    turns.value = []
    turnsCursor.value = null
    turnsError.value = ''
    turnsLoading.value = false
    turnsLoadingMore.value = false
    writeSavedConversationId(conversationId)
    if (conversationId !== null) {
      await loadTurns(conversationId, false)
    }
  }

  async function loadConversations(append: boolean): Promise<void> {
    if (options.permission() === 'off' || options.isExpired()) return
    if (append) conversationsLoadingMore.value = true
    else conversationsLoading.value = true
    conversationsError.value = ''
    try {
      const query: PageQuery & ReturnType<typeof targetQuery> = {
        ...targetQuery(),
        limit: 50,
      }
      if (append && conversationsCursor.value !== null) {
        query.cursor = conversationsCursor.value
      }
      const response = await requestWithAccess('GET /agent/conversations', query)
      options.onAccessUntil?.(response.accessUntil)
      if (disposed) return
      if (append) {
        const existing = new Set(conversations.value.map((item) => item.conversationId))
        conversations.value = [
          ...conversations.value,
          ...response.data.items.filter((item) => !existing.has(item.conversationId)),
        ]
      } else {
        conversations.value = [...response.data.items]
        const saved = readSavedConversationId()
        const selected =
          response.data.items.find((item) => item.conversationId === saved) ??
          response.data.items[0]
        if (selected !== undefined) {
          await applySelection(selected.conversationId)
        } else {
          await applySelection(null)
        }
      }
      conversationsCursor.value = response.data.nextCursor ?? null
    } catch (cause) {
      if (disposed) return
      conversationsError.value = assistantErrorText(cause)
    } finally {
      conversationsLoading.value = false
      conversationsLoadingMore.value = false
    }
  }

  async function closeActiveTurn(): Promise<void> {
    const current = active
    if (current === null) return
    active = null
    current.ended = true
    const live = current.live
    if (liveTurn.value === live) live.status = 'cancelled'
    if (current.turnId !== null && toolSession !== null) {
      endTurn(toolSession, current.turnId)
    }
    current.controller.abort()
    if (current.turnId === null) return
    try {
      const response = await requestWithAccess(
        'POST /agent/turns/:id/cancel',
        undefined,
        { id: current.turnId },
      )
      options.onAccessUntil?.(response.accessUntil)
      if (!disposed && liveTurn.value === live) {
        live.status = 'cancelled'
        live.completedCalls = [...response.data.completedCalls]
      }
    } catch (cause) {
      if (!disposed && liveTurn.value === live) {
        live.failureCode = 'CANCEL_FAILED'
        live.failureMessage = `取消轮次失败：${assistantErrorText(cause)}`
      }
    }
  }

  async function selectConversation(conversationId: string): Promise<void> {
    if (conversationId === currentConversationId.value && turnsError.value === '') {
      return
    }
    if (deletedConversationIds.has(conversationId)) return
    await closeActiveTurn()
    if (disposed) return
    await applySelection(conversationId)
  }

  async function createConversationInternal(closeTurn: boolean): Promise<ConversationView | null> {
    if (creating.value) return null
    if (options.permission() === 'off') return null
    creating.value = true
    actionError.value = ''
    try {
      if (closeTurn) await closeActiveTurn()
      if (pendingCreateRequestId === null) {
        pendingCreateRequestId = makeRequestId('conversation')
      }
      const response = await requestWithAccess('POST /agent/conversations', {
        target: options.target,
        requestId: pendingCreateRequestId,
      })
      options.onAccessUntil?.(response.accessUntil)
      if (disposed) return null
      pendingCreateRequestId = null
      const created = response.data
      conversations.value = [
        created,
        ...conversations.value.filter((item) => item.conversationId !== created.conversationId),
      ]
      await applySelection(created.conversationId)
      return created
    } catch (cause) {
      if (!disposed) actionError.value = assistantErrorText(cause)
      return null
    } finally {
      creating.value = false
    }
  }

  async function createConversation(): Promise<ConversationView | null> {
    return createConversationInternal(true)
  }

  async function deleteCurrentConversation(): Promise<void> {
    const id = currentConversationId.value
    if (id === null || deleting.value) return
    deleting.value = true
    actionError.value = ''
    try {
      await closeActiveTurn()
      deletedConversationIds.add(id)
      const response = await requestWithAccess('DELETE /agent/conversations/:id', undefined, {
        id,
      })
      options.onAccessUntil?.(response.accessUntil)
      if (disposed) return
      conversations.value = conversations.value.filter((item) => item.conversationId !== id)
      if (currentConversationId.value === id) {
        await applySelection(null)
        const next = conversations.value[0]
        if (next !== undefined) {
          await applySelection(next.conversationId)
        }
      }
    } catch (cause) {
      deletedConversationIds.delete(id)
      if (!disposed) actionError.value = assistantErrorText(cause)
    } finally {
      deleting.value = false
    }
  }

  async function send(messageText: string, requestedMode: AssistantMode): Promise<void> {
    const message = messageText.trim()
    if (message.length === 0 || sending.value || disposed) return
    if (options.permission() === 'off' || options.isExpired()) return
    const mode: AssistantMode =
      options.permission() === 'guide' ? 'guide' : requestedMode
    actionError.value = ''

    let conversationId = currentConversationId.value
    if (conversationId === null) {
      const created = await createConversationInternal(false)
      if (created === null) return
      conversationId = created.conversationId
    }
    if (disposed || active !== null) return

    if (liveTurn.value !== null) {
      const previous = liveTurn.value
      liveTurn.value = null
      if (previous.turnId !== null) {
        await loadTurns(conversationId, false)
        if (disposed || active !== null) return
      }
    }

    const liveDraft: AssistantLiveTurn = {
      turnId: null,
      userMessage: message,
      reply: '',
      tools: [],
      knowledge: [],
      status: 'streaming',
      failureCode: null,
      failureMessage: null,
      completedCalls: [],
    }
    liveTurn.value = liveDraft
    const live = liveTurn.value as AssistantLiveTurn
    const token = ++turnCounter
    const controller = new AbortController()
    const turnState: ActiveTurn = {
      token,
      conversationId,
      turnId: null,
      controller,
      mode,
      ended: false,
      live,
    }
    active = turnState
    sending.value = true
    const session = ensureToolSession()
    const request: TurnRequest = {
      conversationId,
      sessionId: options.sessionId,
      target: options.target,
      mode,
      editSeq: options.getEditSeq(),
      message,
    }
    let sawEnd = false
    let lastSeq = -1
    try {
      for await (const event of streamTurn(request, controller.signal)) {
        if (!isAccepting(turnState)) break
        if (event.conversationId !== conversationId) continue
        if (turnState.turnId !== null && event.turnId !== turnState.turnId) continue
        if (event.seq <= lastSeq) continue
        lastSeq = event.seq
        if (event.kind === 'started') {
          if (turnState.turnId === null) {
            turnState.turnId = event.turnId
            live.turnId = event.turnId
          }
          continue
        }
        if (turnState.turnId === null) {
          turnState.turnId = event.turnId
          live.turnId = event.turnId
        }
        if (event.kind === 'text') {
          live.reply += event.delta
          continue
        }
        if (event.kind === 'knowledge') {
          live.knowledge = [
            ...live.knowledge,
            { callId: event.callId, tool: event.tool, summary: event.summary },
          ]
          continue
        }
        if (event.kind === 'tool') {
          const call = event.call
          const record: AssistantToolRecord = {
            callId: call.callId,
            tool: call.tool,
            status: 'running',
            summary: '正在执行…',
          }
          live.tools = [...live.tools, record]
          const result = await execute(call, session)
          if (!isAccepting(turnState)) {
            record.status = 'cancelled'
            record.summary = '轮次已停止，未回传执行结果'
            live.tools = live.tools.map((item) =>
              item.callId === record.callId ? { ...record } : item,
            )
            break
          }
          record.status = result.ok ? 'ok' : 'error'
          record.summary = describeToolResult(result)
          live.tools = live.tools.map((item) =>
            item.callId === record.callId ? { ...record } : item,
          )
          try {
            const delivery = await requestWithAccess(
              'POST /agent/turns/:id/results',
              result,
              { id: turnState.turnId },
            )
            options.onAccessUntil?.(delivery.accessUntil)
          } catch (cause) {
            if (!isAccepting(turnState)) break
            live.status = 'failed'
            live.failureCode = 'TOOL_RESULT_FAILED'
            live.failureMessage = `工具结果回传失败：${assistantErrorText(cause)}`
            if (turnState.turnId !== null) endTurn(session, turnState.turnId)
            turnState.ended = true
            controller.abort()
            break
          }
          continue
        }
        if (event.kind === 'end') {
          sawEnd = true
          live.status = event.outcome
          live.completedCalls = [...event.completedCalls]
          if (event.outcome === 'failed') {
            live.failureCode = event.reason.code
            live.failureMessage = event.reason.message
          }
          endTurn(session, event.turnId)
          turnState.ended = true
          break
        }
      }
      if (!sawEnd && isAccepting(turnState)) {
        live.status = 'failed'
        live.failureCode = 'STREAM_CLOSED'
        live.failureMessage = '助手连接已断开，已保留本地已完成的修改。'
        if (turnState.turnId !== null) endTurn(session, turnState.turnId)
      }
    } catch (cause) {
      if (turnState.turnId === null && !turnState.ended && isAccepting(turnState)) {
        live.status = 'failed'
        live.failureCode = cause instanceof ApiError ? cause.detail.code : 'STREAM_ERROR'
        live.failureMessage = assistantErrorText(cause)
      } else if (!turnState.ended && isAccepting(turnState)) {
        live.status = 'failed'
        live.failureCode = 'STREAM_ERROR'
        live.failureMessage = assistantErrorText(cause)
        if (turnState.turnId !== null) endTurn(session, turnState.turnId)
      }
    } finally {
      if (active === turnState) active = null
      if (live.status === 'streaming') {
        live.status = controller.signal.aborted ? 'cancelled' : 'failed'
        if (live.failureMessage === null && live.status === 'failed') {
          live.failureMessage = '助手请求未完成'
        }
      }
      if (turnState.turnId !== null && !sawEnd) {
        endTurn(session, turnState.turnId)
      }
      sending.value = false
      if (!disposed && currentConversationId.value === turnState.conversationId) {
        void loadTurns(turnState.conversationId, false)
      }
    }
  }

  async function initialize(): Promise<void> {
    if (options.permission() === 'off' || options.isExpired()) return
    await loadConversations(false)
  }

  const controller: AssistantController = {
    get conversations() {
      return conversations.value
    },
    get conversationsLoading() {
      return conversationsLoading.value
    },
    get conversationsLoadingMore() {
      return conversationsLoadingMore.value
    },
    get conversationsError() {
      return conversationsError.value
    },
    get conversationsCursor() {
      return conversationsCursor.value
    },
    get currentConversationId() {
      return currentConversationId.value
    },
    get turns() {
      return turns.value
    },
    get turnsLoading() {
      return turnsLoading.value
    },
    get turnsLoadingMore() {
      return turnsLoadingMore.value
    },
    get turnsError() {
      return turnsError.value
    },
    get turnsCursor() {
      return turnsCursor.value
    },
    get liveTurn() {
      return liveTurn.value
    },
    get actionError() {
      return actionError.value
    },
    get creating() {
      return creating.value
    },
    get deleting() {
      return deleting.value
    },
    get sending() {
      return sending.value
    },
    initialize,
    reloadConversations: () => loadConversations(false),
    loadMoreConversations: () => loadConversations(true),
    selectConversation,
    createConversation,
    deleteCurrentConversation,
    async loadOlderTurns() {
      const id = currentConversationId.value
      if (id === null || turnsCursor.value === null || turnsLoadingMore.value) return
      await loadTurns(id, true)
    },
    send,
    stopActiveTurn: closeActiveTurn,
    closeActiveTurn,
    dispose() {
      if (disposed) return
      disposed = true
      historyToken += 1
      const current = active
      active = null
      if (current !== null) {
        current.ended = true
        current.controller.abort()
        if (current.turnId !== null && toolSession !== null) {
          endTurn(toolSession, current.turnId)
        }
        if (current.turnId !== null) {
          void requestWithAccess(
            'POST /agent/turns/:id/cancel',
            undefined,
            { id: current.turnId },
          ).catch(() => undefined)
        }
      }
      if (toolSession !== null) {
        disposeSession(toolSession)
        toolSession = null
      }
    },
  }

  void initialize()
  return controller
}
