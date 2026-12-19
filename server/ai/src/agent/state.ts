import type { ModelMessage } from 'ai'
import type {
  AgentEvent,
  AssignmentPolicy,
  AssistantTarget,
  Id,
  ToolCall,
  ToolResult,
} from '@edu/contracts'
import type {
  ActorContext,
  AiAgentLimits,
} from '../types'
import type { TargetContext } from '../context/target'

export class TurnFailure extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'TurnFailure'
    this.code = code
  }
}

export class TurnCancelledError extends Error {
  constructor(message = '本轮已取消') {
    super(message)
    this.name = 'TurnCancelledError'
  }
}

export interface PendingCall {
  call: ToolCall
  sdkToolCallId: string
  modelToolName: string
  resolved: boolean
  resolve: (result: ToolResult) => void
  reject: (error: Error) => void
}

export interface AcceptedCall {
  result: ToolResult
  canonical: string
}

export interface ActiveTurn {
  actor: ActorContext
  tenantId: Id
  conversationId: Id
  turnId: Id
  memberId: Id
  sessionId: Id
  target: AssistantTarget
  mode: 'guide' | 'operate'
  context: TargetContext
  lockHardware: boolean
  language: AssignmentPolicy['language']
  limits: AiAgentLimits
  abort: AbortController
  cancelRequested: boolean
  deleted: boolean
  failure: TurnFailure | null
  pending: PendingCall | null
  accepted: Map<Id, AcceptedCall>
  confirmedCalls: Id[]
  acceptQueue: Promise<void>
  currentEditSeq: number
  replyText: string
  seq: number
  stepCount: number
  toolCallCount: number
  summary: string | null
  historyMessages: ModelMessage[]
  currentMessages: ModelMessage[]
  startedAt: Date
  deadlineTimer: ReturnType<typeof setTimeout> | null
  terminal: boolean
  channel: AgentEventChannel
}

export type AgentEventWaiter = (result: IteratorResult<AgentEvent>) => void

export class AgentEventChannel implements AsyncIterable<AgentEvent> {
  #buffer: AgentEvent[] = []
  #waiters: AgentEventWaiter[] = []
  #closed = false
  #onReturn: (() => void) | null = null

  setOnReturn(handler: () => void): void {
    this.#onReturn = handler
  }

  push(event: AgentEvent): void {
    if (this.#closed) return
    const waiter = this.#waiters.shift()
    if (waiter !== undefined) {
      waiter({ value: event, done: false })
    } else {
      this.#buffer.push(event)
    }
  }

  close(): void {
    if (this.#closed) return
    this.#closed = true
    const waiters = this.#waiters
    this.#waiters = []
    for (const waiter of waiters) {
      waiter({ value: undefined, done: true })
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<AgentEvent> {
    let completed = false
    const iterator: AsyncIterator<AgentEvent> = {
      next: () => {
        if (completed) {
          return Promise.resolve({ value: undefined, done: true })
        }
        const buffered = this.#buffer.shift()
        if (buffered !== undefined) {
          return Promise.resolve({ value: buffered, done: false })
        }
        if (this.#closed) {
          completed = true
          return Promise.resolve({ value: undefined, done: true })
        }
        return new Promise<IteratorResult<AgentEvent>>((resolve) => {
          this.#waiters.push((result) => {
            if (result.done === true) completed = true
            resolve(result)
          })
        })
      },
      return: () => {
        if (!completed) {
          completed = true
          if (!this.#closed) {
            this.#onReturn?.()
            this.close()
          }
        }
        return Promise.resolve({ value: undefined, done: true })
      },
    }
    return iterator
  }
}

export class ActiveTurnRegistry {
  readonly #byTurn = new Map<Id, ActiveTurn>()
  readonly #byConversation = new Map<Id, Set<Id>>()

  register(turn: ActiveTurn): void {
    this.#byTurn.set(turn.turnId, turn)
    const set = this.#byConversation.get(turn.conversationId)
    if (set === undefined) {
      this.#byConversation.set(turn.conversationId, new Set([turn.turnId]))
    } else {
      set.add(turn.turnId)
    }
  }

  get(turnId: Id): ActiveTurn | undefined {
    return this.#byTurn.get(turnId)
  }

  forConversation(conversationId: Id): ActiveTurn[] {
    const ids = this.#byConversation.get(conversationId)
    if (ids === undefined) return []
    const turns: ActiveTurn[] = []
    for (const id of ids) {
      const turn = this.#byTurn.get(id)
      if (turn !== undefined) turns.push(turn)
    }
    return turns
  }

  remove(turn: ActiveTurn): void {
    this.#byTurn.delete(turn.turnId)
    const set = this.#byConversation.get(turn.conversationId)
    if (set !== undefined) {
      set.delete(turn.turnId)
      if (set.size === 0) {
        this.#byConversation.delete(turn.conversationId)
      }
    }
  }
}

export function requestTurnCancel(turn: ActiveTurn): void {
  if (turn.terminal) return
  turn.cancelRequested = true
  turn.abort.abort()
  const pending = turn.pending
  if (pending !== null && !pending.resolved) {
    turn.pending = null
    pending.resolved = true
    pending.reject(new TurnCancelledError())
  }
}

export function requestTurnFailure(turn: ActiveTurn, failure: TurnFailure): void {
  if (turn.terminal) return
  if (turn.failure === null) turn.failure = failure
  turn.abort.abort()
  const pending = turn.pending
  if (pending !== null && !pending.resolved) {
    turn.pending = null
    pending.resolved = true
    pending.reject(failure)
  }
}

export function clearTurnDeadline(turn: ActiveTurn): void {
  if (turn.deadlineTimer !== null) {
    clearTimeout(turn.deadlineTimer)
    turn.deadlineTimer = null
  }
}

export function setTurnDeadline(
  turn: ActiveTurn,
  accessUntil: string | null,
  now: Date,
): void {
  clearTurnDeadline(turn)
  if (accessUntil === null) return
  const deadline = new Date(accessUntil).getTime()
  if (Number.isNaN(deadline)) return
  const delay = deadline - now.getTime()
  if (delay <= 0) {
    requestTurnFailure(turn, new TurnFailure('MISSING_ENTITLEMENT', '授权已到期'))
    return
  }
  const timer = setTimeout(() => {
    requestTurnFailure(turn, new TurnFailure('MISSING_ENTITLEMENT', '授权已到期'))
  }, Math.min(delay, 2_147_483_647))
  if (typeof timer.unref === 'function') timer.unref()
  turn.deadlineTimer = timer
}
