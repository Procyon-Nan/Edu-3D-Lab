import type {
  BoardProgram,
  ControlMessage,
  DeviceDefinition,
  Diagnostic,
  EventMessage,
  ExperimentDesign,
  Id,
  Interaction,
  MeasurementWindow,
  Network,
  RunAck,
  RunAction,
  SimEvent,
  SimRequest,
  SimResponse,
} from '@edu/contracts'
import { SimulationDiagnosticError } from './diagnostics'

export interface SimulationOptions {
  /** 当前项目打开会话的稳定标识；省略时在客户端生成。 */
  readonly sessionId?: Id
  /** 设计序号；可传数值或每次发送时读取的函数。 */
  readonly editSeq?: number | (() => number)
  /** 测试或嵌入环境覆盖调度 Worker 创建方式。 */
  readonly workerFactory?: () => Worker
}

export interface SimulationClient {
  preload(programs: readonly BoardProgram[]): Promise<void>
  prepare(design: ExperimentDesign, definitions: DeviceDefinition[]): Promise<RunAck>
  control(action: RunAction): Promise<RunAck>
  interact(input: Interaction): Promise<RunAck>
  subscribe(listener: (event: SimEvent) => void): () => void
  topology(
    design: ExperimentDesign,
    definitions: DeviceDefinition[],
    editSeq: number,
  ): Promise<Network>
  setCapture(channelIds: Id[]): Promise<void>
  readMeasurements(channelIds: Id[]): Promise<MeasurementWindow[]>
  dispose(): Promise<void>
  /** 更新后续请求外层信封使用的设计编辑序号。 */
  setEditSeq(editSeq: number): void
}

type PendingKind = 'ack' | 'topology' | 'measurements'

interface PendingRequest {
  readonly kind: PendingKind
  readonly editSeq: number
  readonly resolve: (value: unknown) => void
  readonly reject: (error: unknown) => void
}

let sessionCounter = 0

function createSessionId(): Id {
  sessionCounter += 1
  const randomPart =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `sim-session-${sessionCounter}-${randomPart}`
}

function disposedError(): SimulationDiagnosticError {
  return new SimulationDiagnosticError({
    id: 'client:disposed',
    domain: 'scheduler',
    message: '仿真客户端已释放',
  })
}

function protocolError(message: string): SimulationDiagnosticError {
  return new SimulationDiagnosticError({
    id: 'client:protocol',
    domain: 'scheduler',
    message,
  })
}

/** 创建面向工作台与命令引擎的仿真会话客户端。 */
export function createSimulation(options: SimulationOptions = {}): SimulationClient {
  const sessionId = options.sessionId ?? createSessionId()
  const editSeqProvider =
    typeof options.editSeq === 'function' ? options.editSeq : null
  let manualEditSeq =
    typeof options.editSeq === 'number' ? options.editSeq : 0
  const worker =
    options.workerFactory !== undefined
      ? options.workerFactory()
      : new Worker(new URL('./coordinator.worker.ts', import.meta.url), {
          type: 'module',
        })

  const pending = new Map<Id, PendingRequest>()
  const listeners = new Set<(event: SimEvent) => void>()
  let disposed = false
  let workerTerminated = false
  let outgoingSeq = 0
  let requestSeq = 0
  let currentRunId: Id | null = null
  let lastTick = 0
  let lastTime = 0
  let latestEditSeqSeen = typeof options.editSeq === 'number' ? options.editSeq : 0
  let disposePromise: Promise<void> | null = null

  function currentEditSeq(): number {
    if (editSeqProvider !== null) {
      const value = editSeqProvider()
      if (Number.isFinite(value)) {
        return Math.max(0, Math.trunc(value))
      }
    }
    return manualEditSeq
  }

  function setEditSeq(editSeq: number): void {
    if (!Number.isFinite(editSeq)) {
      throw new RangeError('设计序号必须是有限数值')
    }
    manualEditSeq = Math.max(0, Math.trunc(editSeq))
    if (manualEditSeq > latestEditSeqSeen) latestEditSeqSeen = manualEditSeq
  }

  function observeEditSeq(editSeq: number): number {
    const value = Math.max(0, Math.trunc(editSeq))
    if (value > latestEditSeqSeen) latestEditSeqSeen = value
    return value
  }

  function rejectAllPending(error: SimulationDiagnosticError): void {
    for (const [requestId, request] of pending) {
      pending.delete(requestId)
      request.reject(error)
    }
  }

  function sendRequest(
    payload: SimRequest,
    kind: PendingKind,
    editSeqValue: number,
    pendingEditSeq: number = editSeqValue,
  ): Promise<unknown> {
    if (disposed) {
      return Promise.reject(disposedError())
    }
    if (workerTerminated) {
      return Promise.reject(
        new SimulationDiagnosticError({
          id: 'client:worker-terminated',
          domain: 'scheduler',
          message: '仿真调度 Worker 已终止',
        }),
      )
    }
    requestSeq += 1
    const requestId = `req-${requestSeq}`
    const envelope: ControlMessage = {
      sessionId,
      editSeq: editSeqValue,
      runId: currentRunId,
      seq: ++outgoingSeq,
      requestId,
      payload,
    }
    return new Promise((resolve, reject) => {
      pending.set(requestId, {
        kind,
        editSeq: pendingEditSeq,
        resolve,
        reject,
      })
      worker.postMessage(envelope)
    })
  }

  function updateRunFromAck(ack: RunAck): void {
    currentRunId = ack.runId
  }

  function handleResponse(message: {
    requestId: string
    payload: SimResponse
  }): void {
    const request = pending.get(message.requestId)
    if (request === undefined) return
    pending.delete(message.requestId)
    const payload = message.payload
    if (payload.kind === 'error') {
      request.reject(new SimulationDiagnosticError(payload.diagnostic))
      return
    }
    if (request.kind === 'ack') {
      if (payload.kind !== 'ack') {
        request.reject(protocolError(`控制请求期望 ack，收到 ${payload.kind}`))
        return
      }
      updateRunFromAck(payload.value)
      request.resolve(payload.value)
      return
    }
    if (request.kind === 'topology') {
      if (payload.kind !== 'topology') {
        request.reject(protocolError(`拓扑请求期望 topology，收到 ${payload.kind}`))
        return
      }
      if (request.editSeq < latestEditSeqSeen) {
        const diagnostic: Diagnostic = {
          id: 'client:stale-topology',
          domain: 'scheduler',
          message: `拓扑响应设计序号 ${request.editSeq} 早于当前版本 ${latestEditSeqSeen}`,
        }
        request.reject(new SimulationDiagnosticError(diagnostic))
        return
      }
      request.resolve(payload.network)
      return
    }
    if (payload.kind !== 'measurements') {
      request.reject(protocolError(`测量请求期望 measurements，收到 ${payload.kind}`))
      return
    }
    request.resolve(payload.windows)
  }

  function handleEvent(message: EventMessage): void {
    const payload = message.payload
    if (payload.kind === 'frame') {
      if (currentRunId === null || payload.value.runId !== currentRunId) return
      if (message.runId !== null && message.runId !== currentRunId) return
    } else if (payload.kind === 'log' || payload.kind === 'diagnostic') {
      if (currentRunId !== null && message.runId !== null && message.runId !== currentRunId) {
        return
      }
    } else {
      const nextRunId = payload.value.runId
      if (nextRunId !== null && currentRunId !== null && nextRunId !== currentRunId) {
        return
      }
      currentRunId = nextRunId
    }
    if (payload.kind === 'frame' || payload.kind === 'state') {
      lastTick = payload.value.tick
      lastTime = payload.value.time
    }
    for (const listener of listeners) listener(payload)
  }

  worker.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as unknown
    if (typeof data !== 'object' || data === null) return
    const record = data as Record<string, unknown>
    if (record.sessionId !== sessionId) return
    const payload = record.payload
    if (typeof payload !== 'object' || payload === null) return
    if (typeof record.requestId === 'string') {
      handleResponse({
        requestId: record.requestId,
        payload: payload as SimResponse,
      })
      return
    }
    handleEvent(data as EventMessage)
  })

  function failWorker(id: Id, message: string): void {
    workerTerminated = true
    worker.terminate()
    const diagnostic: Diagnostic = { id, domain: 'scheduler', message }
    rejectAllPending(new SimulationDiagnosticError(diagnostic))
    const value: RunAck = { state: 'failed', runId: currentRunId, tick: lastTick, time: lastTime }
    for (const listener of listeners) {
      listener({ kind: 'diagnostic', value: diagnostic })
      listener({ kind: 'state', value })
    }
  }

  worker.addEventListener('error', (event: ErrorEvent) => {
    failWorker('client:worker-error', event.message || '调度 Worker 运行失败')
  })
  worker.addEventListener('messageerror', () => {
    failWorker('client:message-error', '调度 Worker 消息无法反序列化')
  })

  async function preload(programs: readonly BoardProgram[]): Promise<void> {
    const boards = programs.map(({ boardId, activeLanguage }) => ({ boardId, activeLanguage }))
    await sendRequest({ kind: 'preload', boards }, 'ack', currentEditSeq())
  }

  function prepare(
    design: ExperimentDesign,
    definitions: DeviceDefinition[],
  ): Promise<RunAck> {
    const editSeqValue = observeEditSeq(currentEditSeq())
    return sendRequest(
      { kind: 'prepare', design, definitions },
      'ack',
      editSeqValue,
    ) as Promise<RunAck>
  }

  function control(action: RunAction): Promise<RunAck> {
    const editSeqValue = currentEditSeq()
    return sendRequest(
      { kind: 'control', action },
      'ack',
      editSeqValue,
    ) as Promise<RunAck>
  }

  function interact(input: Interaction): Promise<RunAck> {
    const editSeqValue = currentEditSeq()
    return sendRequest(
      { kind: 'interact', input },
      'ack',
      editSeqValue,
    ) as Promise<RunAck>
  }

  function subscribe(listener: (event: SimEvent) => void): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  function topology(
    design: ExperimentDesign,
    definitions: DeviceDefinition[],
    editSeq: number,
  ): Promise<Network> {
    setEditSeq(editSeq)
    const editSeqValue = observeEditSeq(editSeq)
    return sendRequest(
      { kind: 'topology', design, definitions },
      'topology',
      editSeqValue,
    ) as Promise<Network>
  }

  async function setCapture(channelIds: Id[]): Promise<void> {
    await sendRequest({ kind: 'capture', channelIds }, 'ack', currentEditSeq())
  }

  function readMeasurements(channelIds: Id[]): Promise<MeasurementWindow[]> {
    const editSeqValue = currentEditSeq()
    return sendRequest(
      { kind: 'measurements', channelIds },
      'measurements',
      editSeqValue,
    ) as Promise<MeasurementWindow[]>
  }

  function dispose(): Promise<void> {
    if (disposePromise !== null) return disposePromise
    disposed = true
    disposePromise = (async () => {
      if (!workerTerminated) {
        const requestId = `dispose-${++requestSeq}`
        const responsePromise = new Promise<void>((resolve, reject) => {
          pending.set(requestId, {
            kind: 'ack',
            editSeq: currentEditSeq(),
            resolve: () => resolve(),
            reject,
          })
        })
        const envelope: ControlMessage = {
          sessionId,
          editSeq: currentEditSeq(),
          runId: currentRunId,
          seq: ++outgoingSeq,
          requestId,
          payload: { kind: 'dispose' },
        }
        worker.postMessage(envelope)
        const error = disposedError()
        for (const [id, request] of [...pending]) {
          if (id === requestId) continue
          pending.delete(id)
          request.reject(error)
        }
        try {
          await responsePromise
        } catch {
          // dispose 无论协调端是否报告错误都结束本地 Worker。
        }
      }
      workerTerminated = true
      worker.terminate()
      rejectAllPending(disposedError())
      listeners.clear()
    })()
    return disposePromise
  }

  return {
    preload,
    prepare,
    control,
    interact,
    subscribe,
    topology,
    setCapture,
    readMeasurements,
    dispose,
    setEditSeq,
  }
}
