import type {
  ControlMessage,
  Diagnostic,
  EventMessage,
  Id,
  Interaction,
  RunAck,
  RunState,
  SimEvent,
  SimRequest,
  SimResponse,
} from '@edu/contracts'
import { parseControlMessage } from '@edu/contracts'
import { libraryEntries } from '@edu/assets/models'
import { resolveDevice } from '@edu/device-model'
import { initPhysics } from '@edu/physics'
import { buildNetwork } from '@edu/circuit-solver'
import { prepareSimulationDesign, type PreparedSimulation } from './adapters'
import { diagnosticFromUnknown, isDiagnosticLike } from './diagnostics'
import { LanguageRequestError, type LanguageLog, type LanguageProgramHost } from './languageProtocol'
import { WorkerLanguageHost } from './programHost'
import { MeasurementRingBuffer } from '@edu/device-model'
import { SIMULATION_SYNC_INTERVAL_SECONDS } from './conventions'
import {
  SimulationRun,
  SimulationRunCancelled,
  SimulationRunFailure,
  validateInteractionInput,
  type SimulationRunCallbacks,
} from './scheduler'

const TICK_MS = SIMULATION_SYNC_INTERVAL_SECONDS * 1000

export type LanguageHostFactory = (boardId: Id) => LanguageProgramHost
export type CoordinatorTimeoutScheduler = (callback: () => void, delayMs: number) => unknown
export type CoordinatorTimeoutCanceller = (handle: unknown) => void

export interface CoordinatorCoreOptions {
  readonly sessionId?: Id
  readonly postMessage: (message: ControlMessage | EventMessage) => void
  readonly createLanguageHost?: LanguageHostFactory
  readonly scheduleTimeout?: CoordinatorTimeoutScheduler
  readonly clearTimeout?: CoordinatorTimeoutCanceller
}

interface RequestToken {
  readonly message: ControlMessage
  readonly requestId: Id
  responded: boolean
  cancelled: boolean
}

interface PreparedBundle {
  readonly simulation: PreparedSimulation
  readonly editSeq: number
}

interface CollectedEvent {
  readonly payload: SimEvent
  readonly editSeq: number
  readonly runId: Id | null
}

interface EventCollector {
  readonly events: CollectedEvent[]
  discard: boolean
}

function isRequestPayload(payload: SimRequest | SimResponse): payload is SimRequest {
  switch (payload.kind) {
    case 'preload':
      return true
    case 'prepare':
    case 'topology':
      return 'design' in payload && 'definitions' in payload
    case 'control':
      return 'action' in payload
    case 'interact':
      return 'input' in payload
    case 'capture':
    case 'measurements':
      return 'channelIds' in payload
    case 'dispose':
      return true
    default:
      return false
  }
}

export class CoordinatorCore {
  private readonly post: (message: ControlMessage | EventMessage) => void
  private readonly createLanguageHost: LanguageHostFactory
  private readonly scheduleTimeout: CoordinatorTimeoutScheduler
  private readonly cancelTimeout: CoordinatorTimeoutCanceller

  private sessionId: Id | undefined
  private state: RunState = 'idle'
  private prepared: PreparedBundle | null = null
  private readonly hosts = new Map<Id, LanguageProgramHost>()
  private workersPrepared = false
  private activeRun: SimulationRun | null = null
  private failedAck: RunAck | null = null

  private latestEditSeq = -1
  private designEditSeq = 0
  private outgoingSequence = 0
  private runSequence = 0
  private diagnosticSequence = 0

  private readonly measurements = new MeasurementRingBuffer()
  private captureChannels: Id[] = []
  private readonly outstanding = new Map<Id, RequestToken>()
  private queue: Promise<void> = Promise.resolve()
  private currentCollector: EventCollector | null = null
  private timerHandle: unknown | null = null
  private timerScheduled = false
  private nextTickAt = 0

  constructor(options: CoordinatorCoreOptions) {
    this.sessionId = options.sessionId
    this.post = options.postMessage
    this.createLanguageHost = options.createLanguageHost ?? ((boardId) => new WorkerLanguageHost(boardId))
    this.scheduleTimeout =
      options.scheduleTimeout ??
      ((callback, delayMs) => globalThis.setTimeout(callback, delayMs))
    this.cancelTimeout =
      options.clearTimeout ??
      ((handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>))
  }

  handleMessage(raw: unknown): void {
    let message: ControlMessage
    try {
      message = parseControlMessage(raw)
    } catch (error) {
      this.handleMalformedMessage(raw, error)
      return
    }
    if (this.sessionId === undefined) {
      this.sessionId = message.sessionId
    } else if (message.sessionId !== this.sessionId) {
      this.post({
        sessionId: message.sessionId,
        editSeq: message.editSeq,
        runId: message.runId,
        seq: ++this.outgoingSequence,
        requestId: message.requestId,
        payload: {
          kind: 'error',
          diagnostic: {
            id: 'scheduler:session-mismatch',
            domain: 'scheduler',
            message: `控制消息会话标识不匹配：期望 ${this.sessionId}，收到 ${message.sessionId}`,
          },
        },
      })
      return
    }
    const payload = message.payload
    if (!isRequestPayload(payload)) {
      this.post({
        sessionId: message.sessionId,
        editSeq: message.editSeq,
        runId: message.runId,
        seq: ++this.outgoingSequence,
        requestId: message.requestId,
        payload: {
          kind: 'error',
          diagnostic: {
            id: 'scheduler:unexpected-response',
            domain: 'scheduler',
            message: `调度端不接收 ${payload.kind} 响应消息`,
          },
        },
      })
      return
    }
    if (this.state === 'disposed') {
      if (payload.kind === 'dispose') {
        this.post({
          sessionId: message.sessionId,
          editSeq: message.editSeq,
          runId: null,
          seq: ++this.outgoingSequence,
          requestId: message.requestId,
          payload: {
            kind: 'ack',
            value: { state: 'disposed', runId: null, tick: 0, time: 0 },
          },
        })
      } else {
        this.post({
          sessionId: message.sessionId,
          editSeq: message.editSeq,
          runId: null,
          seq: ++this.outgoingSequence,
          requestId: message.requestId,
          payload: {
            kind: 'error',
            diagnostic: {
              id: 'scheduler:disposed',
              domain: 'scheduler',
              message: '仿真会话已释放',
            },
          },
        })
      }
      return
    }
    const token = this.createToken(message)
    if (payload.kind === 'dispose') {
      this.handleDisposeImmediate(token)
      return
    }
    if (payload.kind === 'control') {
      if (payload.action === 'stop') {
        this.handleStopImmediate(token)
        return
      }
      if (payload.action === 'restart') {
        this.handleRestartDispatch(token)
        return
      }
    }
    if (payload.kind === 'preload') {
      this.enqueueToken(token, async () => {
        if (this.state !== 'idle') return this.invalidAction(this.state, 'preload')
        await Promise.all(payload.boards.map(({ boardId, activeLanguage }) =>
          this.languageHost(boardId).preload(activeLanguage),
        ))
        return { kind: 'ack', value: this.currentAck() }
      })
      return
    }
    if (payload.kind === 'prepare') {
      this.enqueueToken(token, () => this.handlePrepare(token, payload))
      return
    }
    if (payload.kind === 'topology') {
      this.enqueueToken(token, () => this.handleTopology(token, payload))
      return
    }
    if (payload.kind === 'capture') {
      this.enqueueToken(token, async () => {
        this.captureChannels = payload.channelIds
        this.activeRun?.setCapture(this.captureChannels)
        return { kind: 'ack', value: this.currentAck() }
      })
      return
    }
    if (payload.kind === 'measurements') {
      this.enqueueToken(token, async () => ({
        kind: 'measurements',
        windows: this.measurements.windows(payload.channelIds),
      }))
      return
    }
    if (payload.kind === 'interact') {
      this.enqueueToken(token, () => this.handleInteract(payload.input))
      return
    }
    if (payload.kind === 'control') {
      const action = payload.action
      if (action === 'start') {
        this.enqueueToken(token, () => this.handleStartTask(token, false))
      } else if (action === 'pause') {
        this.enqueueToken(token, async () => this.handlePause())
      } else if (action === 'resume') {
        this.enqueueToken(token, async () => this.handleResume())
      } else if (action === 'step') {
        this.enqueueToken(token, async () => this.handleStep())
      }
    }
  }

  private handleMalformedMessage(raw: unknown, error: unknown): void {
    if (typeof raw !== 'object' || raw === null) return
    const candidate = raw as Record<string, unknown>
    if (typeof candidate.requestId !== 'string') return
    const sessionId =
      typeof candidate.sessionId === 'string' ? candidate.sessionId : this.sessionId ?? ''
    const editSeq = typeof candidate.editSeq === 'number' ? candidate.editSeq : 0
    const runId = typeof candidate.runId === 'string' ? candidate.runId : null
    const detail = error instanceof Error ? error.message : String(error)
    this.post({
      sessionId,
      editSeq,
      runId,
      seq: ++this.outgoingSequence,
      requestId: candidate.requestId,
      payload: {
        kind: 'error',
        diagnostic: {
          id: `scheduler:invalid-message:${++this.diagnosticSequence}`,
          domain: 'scheduler',
          message: `无效的仿真控制消息：${detail}`,
        },
      },
    })
  }

  private createToken(message: ControlMessage): RequestToken {
    const token: RequestToken = {
      message,
      requestId: message.requestId,
      responded: false,
      cancelled: false,
    }
    this.outstanding.set(message.requestId, token)
    return token
  }

  private finishResponse(token: RequestToken, response: SimResponse): void {
    if (token.responded) return
    token.responded = true
    const responseRunId =
      response.kind === 'ack'
        ? response.value.runId
        : this.activeRun?.runId ?? this.failedAck?.runId ?? null
    this.post({
      sessionId: this.sessionId ?? token.message.sessionId,
      editSeq: token.message.editSeq,
      runId: responseRunId,
      seq: ++this.outgoingSequence,
      requestId: token.requestId,
      payload: response,
    })
  }

  private respondImmediate(token: RequestToken, response: SimResponse): void {
    this.finishResponse(token, response)
    this.outstanding.delete(token.requestId)
  }

  private errorResponse(diagnostic: Diagnostic): SimResponse {
    return { kind: 'error', diagnostic }
  }

  private nextDiagnosticId(prefix: string): Id {
    this.diagnosticSequence += 1
    return `${prefix}:${this.diagnosticSequence}`
  }

  private schedulerError(message: string, target?: Interaction['target']): Diagnostic {
    const diagnostic: Diagnostic = {
      id: this.nextDiagnosticId('scheduler'),
      domain: 'scheduler',
      message,
    }
    if (target !== undefined) {
      diagnostic.target = {
        deviceId: target.deviceId,
        partPath: [...target.partPath],
        ...(target.portId !== undefined ? { portId: target.portId } : {}),
      }
    }
    return diagnostic
  }

  private invalidAction(state: RunState, action: string): SimResponse {
    return this.errorResponse(
      this.schedulerError(`当前状态 "${state}" 不接受操作 "${action}"`),
    )
  }

  private isDisposed(): boolean {
    return this.state === 'disposed'
  }

  private assertTokenActive(token: RequestToken): void {
    if (token.cancelled || this.isDisposed()) {
      throw new SimulationRunCancelled()
    }
  }

  private enqueueToken(token: RequestToken, task: () => Promise<SimResponse>): void {
    const run = async (): Promise<void> => {
      if (token.cancelled || token.responded) return
      if (this.isDisposed()) {
        this.respondImmediate(token, this.errorResponse(this.schedulerError('仿真会话已释放')))
        return
      }
      const collector: EventCollector = { events: [], discard: false }
      this.currentCollector = collector
      let response: SimResponse
      try {
        response = await task()
      } catch (error) {
        if (token.cancelled || token.responded || this.isDisposed()) {
          response = this.errorResponse(this.schedulerError('仿真会话已释放'))
        } else {
          const diagnostic = diagnosticFromUnknown(error, {
            domain: 'scheduler',
            id: this.nextDiagnosticId('scheduler'),
          })
          response = this.errorResponse(diagnostic)
        }
      }
      const discard = collector.discard || token.cancelled || this.isDisposed()
      if (this.currentCollector === collector) this.currentCollector = null
      if (!token.responded && !token.cancelled) {
        this.finishResponse(token, response)
      }
      this.outstanding.delete(token.requestId)
      if (!discard) {
        for (const event of collector.events) {
          this.postEventNow(event.payload, event.editSeq, event.runId)
        }
      }
    }
    this.queue = this.queue.then(run, run)
  }

  private enqueueBare(task: () => Promise<void>): void {
    const run = async (): Promise<void> => {
      if (this.isDisposed()) return
      const collector: EventCollector = { events: [], discard: false }
      this.currentCollector = collector
      try {
        await task()
      } catch (error) {
        if (!(error instanceof SimulationRunCancelled)) {
          const diagnostic = diagnosticFromUnknown(error, {
            domain: 'scheduler',
            id: this.nextDiagnosticId('scheduler'),
          })
          this.currentCollector?.events.push({
            payload: { kind: 'diagnostic', value: diagnostic },
            editSeq: this.eventEditSeq(),
            runId: this.activeRun?.runId ?? this.failedAck?.runId ?? null,
          })
        }
      }
      const discard = collector.discard
      if (this.currentCollector === collector) this.currentCollector = null
      if (!discard) {
        for (const event of collector.events) {
          this.postEventNow(event.payload, event.editSeq, event.runId)
        }
      }
    }
    this.queue = this.queue.then(run, run)
  }

  private eventEditSeq(): number {
    return this.activeRun?.editSeq ?? this.prepared?.editSeq ?? this.designEditSeq
  }

  private eventRunId(payload: SimEvent): Id | null {
    switch (payload.kind) {
      case 'frame':
        return payload.value.runId
      case 'state':
        return payload.value.runId
      case 'log':
        return this.activeRun?.runId ?? this.failedAck?.runId ?? null
      case 'diagnostic':
        return this.activeRun?.runId ?? this.failedAck?.runId ?? null
    }
  }

  private emitEvent(
    payload: SimEvent,
    editSeq: number = this.eventEditSeq(),
    runId: Id | null = this.eventRunId(payload),
  ): void {
    if (this.currentCollector !== null) {
      this.currentCollector.events.push({ payload, editSeq, runId })
    } else {
      this.postEventNow(payload, editSeq, runId)
    }
  }

  private postEventNow(payload: SimEvent, editSeq: number, runId: Id | null): void {
    this.post({
      sessionId: this.sessionId ?? '',
      editSeq,
      runId,
      seq: ++this.outgoingSequence,
      payload,
    })
  }

  private currentAck(): RunAck {
    if ((this.state === 'running' || this.state === 'paused') && this.activeRun !== null) {
      return {
        state: this.state,
        runId: this.activeRun.runId,
        tick: this.activeRun.completedTickNumber,
        time: this.activeRun.completedTimeSeconds,
      }
    }
    if (this.state === 'failed' && this.failedAck !== null) {
      return this.failedAck
    }
    return {
      state: this.state,
      runId: null,
      tick: 0,
      time: 0,
    }
  }

  private clearTimer(): void {
    if (this.timerScheduled && this.timerHandle !== null) {
      this.cancelTimeout(this.timerHandle)
    }
    this.timerScheduled = false
    this.timerHandle = null
  }

  private scheduleNextTick(): void {
    if (this.state !== 'running' || this.activeRun === null) return
    if (this.timerScheduled) return
    const run = this.activeRun
    this.timerScheduled = true
    this.timerHandle = this.scheduleTimeout(() => {
      this.timerScheduled = false
      this.timerHandle = null
      if (this.state !== 'running' || this.activeRun !== run || run.isCancelled) return
      this.enqueueBare(async () => {
        if (this.state !== 'running' || this.activeRun !== run || run.isCancelled) return
        try {
          // 一次定时唤醒可跨过多个 10 ms 边界。只结算唤醒时已到期的步，每步都保留采样和事件。
          const now = performance.now()
          while (this.nextTickAt <= now) {
            await run.advanceTick()
            this.nextTickAt += TICK_MS
          }
        } catch (error) {
          if (error instanceof SimulationRunCancelled || run.isCancelled) return
          const diagnostic =
            error instanceof SimulationRunFailure
              ? error.diagnostic
              : diagnosticFromUnknown(error, {
                  domain: 'scheduler',
                  id: this.nextDiagnosticId('scheduler'),
                })
          this.handleRunFailure(run, diagnostic)
          return
        }
        if (this.state === 'running' && this.activeRun === run && !run.isCancelled) {
          this.scheduleNextTick()
        }
      })
    }, Math.max(0, Math.ceil(this.nextTickAt - performance.now())))
  }

  private languageHost(boardId: Id): LanguageProgramHost {
    let host = this.hosts.get(boardId)
    if (!host) {
      host = this.createLanguageHost(boardId)
      host.setLogListener((log) => this.handleLanguageLog(log))
      this.hosts.set(boardId, host)
    }
    return host
  }

  // 运行时按轮次重置，编译器和虚拟机资源在当前实验页内复用。
  private stopHosts(): void {
    this.workersPrepared = false
    for (const host of this.hosts.values()) host.stop()
  }

  private async prepareHosts(
    prepared: PreparedBundle,
    token: RequestToken,
  ): Promise<void> {
    const boards = [...prepared.simulation.boards].sort((left, right) =>
      left.boardId.localeCompare(right.boardId),
    )
    const active = new Set(boards.map(board => board.boardId))
    for (const [id, host] of this.hosts) {
      if (active.has(id)) continue
      host.dispose()
      this.hosts.delete(id)
    }
    for (const board of boards) {
      this.assertTokenActive(token)
      const host = this.languageHost(board.boardId)
      const model = board.part.definition.models[prepared.simulation.depth]!
      const resources = model.libraries.map(ref => {
        const entry = libraryEntries.find(library =>
          library.ref.assetId === ref.assetId && library.ref.version === ref.version,
        )
        if (!entry) throw new Error(`程序库未登记：${ref.assetId}@${ref.version}`)
        return entry
      })
      await host.prepare(board.program, prepared.editSeq, resources)
      this.assertTokenActive(token)
    }
    this.workersPrepared = true
  }

  private handleLanguageLog(log: LanguageLog): void {
    const run = this.activeRun
    if (run === null || run.isCancelled || log.runId !== run.runId) return
    this.emitEvent(
      {
        kind: 'log',
        boardId: log.boardId,
        time: log.time,
        text: log.text,
      },
      run.editSeq,
      run.runId,
    )
  }

  private handleRunFailure(run: SimulationRun, diagnostic: Diagnostic): void {
    if (this.activeRun !== run) return
    this.clearTimer()
    this.activeRun = null
    const failed: RunAck = {
      state: 'failed',
      runId: run.runId,
      tick: run.completedTickNumber,
      time: run.completedTimeSeconds,
    }
    this.failedAck = failed
    this.state = 'failed'
    this.emitEvent(
      { kind: 'diagnostic', value: diagnostic },
      run.editSeq,
      run.runId,
    )
    run.dispose()
    this.stopHosts()
    this.emitEvent({ kind: 'state', value: failed }, run.editSeq, run.runId)
  }

  private abortActiveRun(): void {
    this.clearTimer()
    if (this.currentCollector !== null) {
      this.currentCollector.discard = true
    }
    const run = this.activeRun
    this.activeRun = null
    if (run !== null) {
      run.cancel()
      run.dispose()
    }
    this.stopHosts()
  }

  private async handlePrepare(
    token: RequestToken,
    request: Extract<SimRequest, { kind: 'prepare' }>,
  ): Promise<SimResponse> {
    if (
      this.state !== 'idle' &&
      this.state !== 'ready' &&
      this.state !== 'stopped' &&
      this.state !== 'failed'
    ) {
      return this.invalidAction(this.state, 'prepare')
    }
    if (token.message.editSeq < this.latestEditSeq) {
      return this.errorResponse(
        this.schedulerError(
          `设计序号 ${token.message.editSeq} 早于当前版本 ${this.latestEditSeq}，拒绝准备`,
        ),
      )
    }
    this.latestEditSeq = Math.max(this.latestEditSeq, token.message.editSeq)
    this.designEditSeq = token.message.editSeq
    this.state = 'preparing'
    this.failedAck = null
    this.workersPrepared = false
    this.prepared = null
    this.postEventNow(
      { kind: 'state', value: { state: 'preparing', runId: null, tick: 0, time: 0 } },
      token.message.editSeq,
      null,
    )
    let simulation: PreparedSimulation
    try {
      simulation = prepareSimulationDesign(request.design, request.definitions)
    } catch (error) {
      const diagnostic = this.prepareFailureDiagnostic(error, '准备仿真设计失败')
      this.state = 'failed'
      this.failedAck = { state: 'failed', runId: null, tick: 0, time: 0 }
      this.emitEvent({ kind: 'state', value: this.failedAck }, token.message.editSeq, null)
      return this.errorResponse(diagnostic)
    }
    if (simulation.needsPhysics) {
      try {
        await initPhysics()
      } catch (error) {
        const diagnostic = diagnosticFromUnknown(error, {
          domain: 'physics',
          id: this.nextDiagnosticId('physics:init'),
          message: `初始化物理内核失败：${error instanceof Error ? error.message : String(error)}`,
        })
        this.state = 'failed'
        this.failedAck = { state: 'failed', runId: null, tick: 0, time: 0 }
        this.emitEvent({ kind: 'state', value: this.failedAck }, token.message.editSeq, null)
        return this.errorResponse(diagnostic)
      }
      this.assertTokenActive(token)
    }
    const bundle: PreparedBundle = {
      simulation,
      editSeq: token.message.editSeq,
    }
    try {
      await this.prepareHosts(bundle, token)
    } catch (error) {
      if (token.cancelled || this.isDisposed()) {
        throw new SimulationRunCancelled()
      }
      const diagnostic = this.prepareFailureDiagnostic(error, '准备程序失败')
      this.stopHosts()
      this.state = 'failed'
      this.failedAck = { state: 'failed', runId: null, tick: 0, time: 0 }
      this.emitEvent({ kind: 'state', value: this.failedAck }, token.message.editSeq, null)
      return this.errorResponse(diagnostic)
    }
    this.assertTokenActive(token)
    this.prepared = bundle
    this.state = 'ready'
    const ack: RunAck = { state: 'ready', runId: null, tick: 0, time: 0 }
    this.emitEvent({ kind: 'state', value: ack }, token.message.editSeq, null)
    return { kind: 'ack', value: ack }
  }

  private prepareFailureDiagnostic(error: unknown, context: string): Diagnostic {
    if (isDiagnosticLike(error)) {
      return diagnosticFromUnknown(error, {
        domain: 'scheduler',
        id: this.nextDiagnosticId('scheduler:prepare'),
      })
    }
    if (error instanceof LanguageRequestError) {
      return diagnosticFromUnknown(error.diagnostic, {
        domain: 'program',
        id: this.nextDiagnosticId('program:prepare'),
      })
    }
    let target: Diagnostic['target']
    if (typeof error === 'object' && error !== null) {
      const candidate = error as Record<string, unknown>
      if (
        typeof candidate.deviceId === 'string' &&
        Array.isArray(candidate.partPath) &&
        candidate.partPath.every((segment) => typeof segment === 'string')
      ) {
        target = {
          deviceId: candidate.deviceId,
          partPath: [...(candidate.partPath as string[])],
        }
      }
    }
    const detail = error instanceof Error ? error.message : String(error)
    const diagnostic: Diagnostic = {
      id: this.nextDiagnosticId('scheduler:prepare'),
      domain: 'scheduler',
      message: `${context}：${detail}`,
    }
    if (target !== undefined) diagnostic.target = target
    return diagnostic
  }

  private async handleTopology(
    token: RequestToken,
    request: Extract<SimRequest, { kind: 'topology' }>,
  ): Promise<SimResponse> {
    if (token.message.editSeq < this.latestEditSeq) {
      return this.errorResponse(
        this.schedulerError(
          `拓扑请求设计序号 ${token.message.editSeq} 早于当前版本 ${this.latestEditSeq}`,
        ),
      )
    }
    this.latestEditSeq = Math.max(this.latestEditSeq, token.message.editSeq)
    this.designEditSeq = token.message.editSeq
    try {
      const resolved = request.design.devices.map(device =>
        resolveDevice(device, request.definitions, request.design.depth),
      )
      const network = buildNetwork(resolved, request.design.connections)
      return { kind: 'topology', network }
    } catch (error) {
      return this.errorResponse(
        this.prepareFailureDiagnostic(error, '构建拓扑网络失败'),
      )
    }
  }

  private async handleInteract(input: Interaction): Promise<SimResponse> {
    if (
      (this.state !== 'running' && this.state !== 'paused') ||
      this.activeRun === null
    ) {
      return this.invalidAction(this.state, 'interact')
    }
    const invalid = validateInteractionInput(this.activeRun.prepared, input)
    if (invalid !== null) {
      return this.errorResponse(invalid)
    }
    this.activeRun.queueInteraction(input)
    return { kind: 'ack', value: this.currentAck() }
  }

  private async handlePause(): Promise<SimResponse> {
    if (this.state !== 'running' || this.activeRun === null) {
      return this.invalidAction(this.state, 'pause')
    }
    this.clearTimer()
    this.state = 'paused'
    const ack = this.currentAck()
    this.emitEvent({ kind: 'state', value: ack }, this.activeRun.editSeq, ack.runId)
    return { kind: 'ack', value: ack }
  }

  private async handleResume(): Promise<SimResponse> {
    if (this.state !== 'paused' || this.activeRun === null) {
      return this.invalidAction(this.state, 'resume')
    }
    this.state = 'running'
    this.nextTickAt = performance.now() + TICK_MS
    const ack = this.currentAck()
    this.scheduleNextTick()
    this.emitEvent({ kind: 'state', value: ack }, this.activeRun.editSeq, ack.runId)
    return { kind: 'ack', value: ack }
  }

  private async handleStep(): Promise<SimResponse> {
    if (this.state !== 'paused' || this.activeRun === null) {
      return this.invalidAction(this.state, 'step')
    }
    const run = this.activeRun
    try {
      await run.advanceTick()
    } catch (error) {
      if (error instanceof SimulationRunCancelled || run.isCancelled) {
        return this.errorResponse(this.schedulerError('仿真运行已取消'))
      }
      const diagnostic =
        error instanceof SimulationRunFailure
          ? error.diagnostic
          : diagnosticFromUnknown(error, {
              domain: 'scheduler',
              id: this.nextDiagnosticId('scheduler'),
            })
      this.handleRunFailure(run, diagnostic)
      return this.errorResponse(diagnostic)
    }
    return { kind: 'ack', value: this.currentAck() }
  }

  private handleRestartDispatch(token: RequestToken): void {
    if (
      this.state !== 'running' &&
      this.state !== 'paused' &&
      this.state !== 'stopped'
    ) {
      this.respondImmediate(token, this.invalidAction(this.state, 'restart'))
      return
    }
    if (this.prepared === null || this.prepared.editSeq !== token.message.editSeq) {
      this.respondImmediate(
        token,
        this.errorResponse(
          this.schedulerError('当前设计版本尚未准备，无法重新启动'),
        ),
      )
      return
    }
    this.abortActiveRun()
    this.state = 'preparing'
    this.failedAck = null
    this.enqueueToken(token, () => this.handleStartTask(token, true))
  }

  private handleStopImmediate(token: RequestToken): void {
    if (
      this.state !== 'running' &&
      this.state !== 'paused' &&
      this.state !== 'preparing' &&
      this.state !== 'failed'
    ) {
      this.respondImmediate(token, this.invalidAction(this.state, 'stop'))
      return
    }
    const { tick, time } = this.currentAck()
    const ack: RunAck = { state: 'stopped', runId: null, tick, time }
    for (const pending of this.outstanding.values()) {
      if (pending === token) continue
      const { kind } = pending.message.payload
      if (kind !== 'control' && kind !== 'prepare' && kind !== 'interact') continue
      pending.cancelled = true
      this.respondImmediate(pending, { kind: 'ack', value: ack })
    }
    this.abortActiveRun()
    this.state = 'stopped'
    this.failedAck = null
    this.respondImmediate(token, { kind: 'ack', value: ack })
    this.postEventNow({ kind: 'state', value: ack }, this.eventEditSeq(), null)
  }

  private handleDisposeImmediate(token: RequestToken): void {
    this.abortActiveRun()
    for (const host of this.hosts.values()) host.dispose()
    this.hosts.clear()
    this.measurements.clear()
    this.prepared = null
    this.state = 'disposed'
    this.failedAck = null
    const disposedDiagnostic: Diagnostic = {
      id: this.nextDiagnosticId('scheduler:disposed'),
      domain: 'scheduler',
      message: '仿真会话已释放',
    }
    for (const other of [...this.outstanding.values()]) {
      if (other === token) continue
      other.cancelled = true
      this.finishResponse(other, this.errorResponse(disposedDiagnostic))
      this.outstanding.delete(other.requestId)
    }
    const ack: RunAck = { state: 'disposed', runId: null, tick: 0, time: 0 }
    this.respondImmediate(token, { kind: 'ack', value: ack })
    this.postEventNow({ kind: 'state', value: ack }, token.message.editSeq, null)
  }

  private async handleStartTask(token: RequestToken, restart: boolean): Promise<SimResponse> {
    if (!restart) {
      if (this.state !== 'ready' && this.state !== 'stopped') {
        return this.invalidAction(this.state, 'start')
      }
    }
    if (this.prepared === null) {
      return this.errorResponse(
        this.schedulerError('当前没有已准备的设计版本，请先调用 prepare'),
      )
    }
    if (this.prepared.editSeq !== token.message.editSeq) {
      return this.errorResponse(
        this.schedulerError(
          `当前已准备版本为 ${this.prepared.editSeq}，无法使用设计序号 ${token.message.editSeq} 启动`,
        ),
      )
    }
    this.state = 'preparing'
    this.failedAck = null
    this.postEventNow({ kind: 'state', value: this.currentAck() }, token.message.editSeq, null)
    const prepared = this.prepared
    if (!this.workersPrepared) {
      try {
        await this.prepareHosts(prepared, token)
      } catch (error) {
        if (token.cancelled || this.isDisposed()) {
          throw new SimulationRunCancelled()
        }
        const diagnostic = this.prepareFailureDiagnostic(error, '启动前准备程序失败')
        this.stopHosts()
        this.state = 'failed'
        this.failedAck = { state: 'failed', runId: null, tick: 0, time: 0 }
        this.emitEvent(
          { kind: 'diagnostic', value: diagnostic },
          prepared.editSeq,
          null,
        )
        this.emitEvent(
          { kind: 'state', value: this.failedAck },
          prepared.editSeq,
          null,
        )
        return this.errorResponse(diagnostic)
      }
    }
    this.assertTokenActive(token)
    this.runSequence += 1
    const runId: Id = `run-${this.runSequence}`
    this.measurements.startRun(runId)
    try {
      for (const host of this.hosts.values()) {
        await host.start(runId)
        this.assertTokenActive(token)
      }
    } catch (error) {
      if (
        token.cancelled ||
        this.isDisposed() ||
        error instanceof SimulationRunCancelled
      ) {
        throw new SimulationRunCancelled()
      }
      const diagnostic = this.prepareFailureDiagnostic(error, '启动程序失败')
      this.stopHosts()
      this.state = 'failed'
      this.measurements.clear()
      this.failedAck = { state: 'failed', runId: null, tick: 0, time: 0 }
      this.emitEvent(
        { kind: 'diagnostic', value: diagnostic },
        prepared.editSeq,
        null,
      )
      this.emitEvent(
        { kind: 'state', value: this.failedAck },
        prepared.editSeq,
        null,
      )
      return this.errorResponse(diagnostic)
    }
    const callbacks: SimulationRunCallbacks = {
      onFrame: (frame) => {
        this.measurements.recordFrame(frame)
        this.emitEvent(
          { kind: 'frame', value: frame },
          prepared.editSeq,
          runId,
        )
      },
      onDiagnostic: (diagnostic) => {
        this.emitEvent(
          { kind: 'diagnostic', value: diagnostic },
          prepared.editSeq,
          runId,
        )
      },
      onLog: (boardId, time, text) => {
        this.emitEvent(
          { kind: 'log', boardId, time, text },
          prepared.editSeq,
          runId,
        )
      },
    }
    const run = new SimulationRun(
      runId,
      prepared.simulation,
      this.hosts,
      callbacks,
      prepared.editSeq,
    )
    this.activeRun = run
    run.setCapture(this.captureChannels)
    try {
      await run.initialize()
    } catch (error) {
      if (
        error instanceof SimulationRunCancelled ||
        run.isCancelled ||
        token.cancelled ||
        this.isDisposed()
      ) {
        if (this.activeRun === run) this.activeRun = null
        throw new SimulationRunCancelled()
      }
      const diagnostic =
        error instanceof SimulationRunFailure
          ? error.diagnostic
          : diagnosticFromUnknown(error, {
              domain: 'scheduler',
              id: this.nextDiagnosticId('scheduler'),
            })
      this.handleRunFailure(run, diagnostic)
      return this.errorResponse(diagnostic)
    }
    if (
      this.activeRun !== run ||
      run.isCancelled ||
      token.cancelled ||
      this.isDisposed()
    ) {
      throw new SimulationRunCancelled()
    }
    this.state = 'running'
    this.nextTickAt = performance.now() + TICK_MS
    const ack: RunAck = {
      state: 'running',
      runId,
      tick: 0,
      time: 0,
    }
    const collector = this.currentCollector
    if (collector !== null) {
      collector.events.unshift({
        payload: { kind: 'state', value: ack },
        editSeq: prepared.editSeq,
        runId,
      })
    } else {
      this.emitEvent({ kind: 'state', value: ack }, prepared.editSeq, runId)
    }
    this.scheduleNextTick()
    return { kind: 'ack', value: ack }
  }
}

/** 创建测试或嵌入式使用的调度核心。 */
export function createCoordinatorCore(options: CoordinatorCoreOptions): CoordinatorCore {
  return new CoordinatorCore(options)
}
