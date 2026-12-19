import type {
  BoardProgram,
  BoardRequest,
  Diagnostic,
  Endpoint,
  Id,
  Language,
  ProgramSlice,
  SliceResult,
} from '@edu/contracts'
import { Board } from './board'
import {
  RuntimeCancelledError,
  RuntimeProtocolError,
  type BoardIO,
  type RuntimeAdapter,
  type RuntimeResources,
} from './protocol'

export type RuntimeAdapterFactory = () => RuntimeAdapter<unknown>

export interface RuntimeHostOptions {
  /** 各语言的适配器工厂；每个宿主实例创建自己的适配器实例。 */
  readonly adapters: Partial<Record<Language, RuntimeAdapterFactory>>
}

/** 已准备完成、可绑定到运行启动的单元。 */
export interface PreparedProgram {
  readonly boardId: Id
  readonly language: Language
  readonly source: BoardProgram
}

interface PreparedEntry {
  readonly program: PreparedProgram
  readonly adapter: RuntimeAdapter<unknown>
  readonly unit: unknown
}

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn!: (value: T) => void
  let rejectFn!: (error: unknown) => void
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve
    rejectFn = reject
  })
  // 取消或协议错误可能无人等待结果，避免未处理的 Promise 拒绝。
  void promise.catch(() => {})
  return {
    promise,
    resolve(value) {
      resolveFn(value)
    },
    reject(error) {
      rejectFn(error)
    },
  }
}

type IssuedCall =
  | { readonly type: 'io'; readonly request: BoardRequest; readonly deferred: Deferred<unknown> }
  | { readonly type: 'sleep'; readonly wakeAt: number; readonly deferred: Deferred<void> }

interface PendingIo {
  readonly operationId: Id
  readonly request: BoardRequest
  readonly deferred: Deferred<unknown>
}

interface PendingSleep {
  readonly wakeAt: number
  readonly deferred: Deferred<void>
}

type RunPhase = 'running' | 'completed' | 'faulted'

interface ActiveRun {
  readonly runId: Id
  readonly boardId: Id
  readonly board: Board
  readonly adapter: RuntimeAdapter<unknown>
  readonly usedOperationIds: Set<Id>
  phase: RunPhase
  time: number
  cancelled: boolean
  issued: IssuedCall | null
  pendingIo: PendingIo | null
  pendingSleep: PendingSleep | null
}

const SLEEP_TIMER_ID = 'sleep'

function copyEndpoint(endpoint: Endpoint): Endpoint {
  return {
    deviceId: endpoint.deviceId,
    partPath: [...endpoint.partPath],
    portId: endpoint.portId,
  }
}

function endpointsEqual(a: Endpoint, b: Endpoint): boolean {
  return (
    a.deviceId === b.deviceId &&
    a.portId === b.portId &&
    a.partPath.length === b.partPath.length &&
    a.partPath.every((part, index) => part === b.partPath[index])
  )
}

function sameBoardRequest(issued: BoardRequest, actual: BoardRequest): boolean {
  if (issued.kind !== actual.kind || !endpointsEqual(issued.endpoint, actual.endpoint)) {
    return false
  }
  switch (issued.kind) {
    case 'read':
      return actual.kind === 'read' && issued.mode === actual.mode
    case 'write':
      return actual.kind === 'write' && issued.value === actual.value && issued.pwmHz === actual.pwmHz
    case 'transfer':
      return (
        actual.kind === 'transfer' &&
        issued.bytes.length === actual.bytes.length &&
        issued.bytes.every((byte, index) => byte === actual.bytes[index])
      )
  }
}

function programDiagnostic(id: Id, message: string, boardId: Id): Diagnostic {
  return {
    id,
    domain: 'program',
    message,
    target: { deviceId: boardId, partPath: [] },
  }
}

/**
 * 单块板程序的语言宿主。按活动语言选择适配器，负责准备、启动、切片推进、
 * 板级 I/O 与休眠的恢复、运行标识隔离以及停止和释放。
 */
export class RuntimeHost {
  private readonly adapters = new Map<Language, RuntimeAdapter<unknown>>()
  private prepared: PreparedEntry | null = null
  private run: ActiveRun | null = null
  private disposed = false

  constructor(private readonly options: RuntimeHostOptions) {}

  /**
   * 按活动语言准备程序。准备失败以程序诊断拒绝；新的准备会先使旧单元失效。
   * 仅在失败运行尚未停止时允许直接重新准备，其余运行中的准备请求会被拒绝。
   */
  async prepare(source: BoardProgram, resources: RuntimeResources): Promise<PreparedProgram> {
    this.assertNotDisposed()
    if (this.run !== null) {
      if (this.run.phase === 'running' || this.run.phase === 'completed') {
        throw new RuntimeProtocolError('当前运行尚未停止，不能准备新程序')
      }
      this.cancelRun()
    }
    this.prepared = null

    const language = source.activeLanguage
    if (source.sources[language] === undefined) {
      throw programDiagnostic(
        `runtime:${source.boardId}:missing-source:${language}`,
        `缺少 ${language} 程序源`,
        source.boardId,
      )
    }
    const factory = this.options.adapters[language]
    if (factory === undefined) {
      throw programDiagnostic(
        `runtime:${source.boardId}:adapter-missing:${language}`,
        `语言 ${language} 的运行适配器未注册`,
        source.boardId,
      )
    }
    if (!resources.ready(language)) {
      throw programDiagnostic(
        `runtime:${source.boardId}:resources-not-ready:${language}`,
        `语言 ${language} 的运行资源尚未就绪`,
        source.boardId,
      )
    }

    let adapter = this.adapters.get(language)
    if (adapter === undefined) {
      adapter = factory()
      this.adapters.set(language, adapter)
    }
    const unit = await adapter.prepare(source, [...resources.assets(language)])
    const program: PreparedProgram = { boardId: source.boardId, language, source }
    this.prepared = { program, adapter, unit }
    return program
  }

  /**
   * 在指定板上启动一次新运行。已有运行会被中止，旧运行的应答、回调与诊断
   * 在后续切片处理中不会影响新运行。适配器 `start` 阶段不允许发起板级 I/O。
   */
  async start(unit: PreparedProgram, board: Board, runId: Id): Promise<void> {
    this.assertNotDisposed()
    const prepared = this.prepared
    if (prepared === null || prepared.program !== unit) {
      throw new RuntimeProtocolError('只能启动当前已准备的程序单元')
    }
    if (board.boardId !== unit.boardId) {
      throw new RuntimeProtocolError(
        `程序属于板 ${unit.boardId}，不能绑定到板 ${board.boardId}`,
      )
    }
    if (this.run !== null) {
      this.cancelRun()
    }

    board.beginRun(runId)
    const run: ActiveRun = {
      runId,
      boardId: unit.boardId,
      board,
      adapter: prepared.adapter,
      usedOperationIds: new Set<Id>(),
      phase: 'running',
      time: 0,
      cancelled: false,
      issued: null,
      pendingIo: null,
      pendingSleep: null,
    }
    this.run = run
    const boardIO = this.createBoardIO(run)
    try {
      await prepared.adapter.start(prepared.unit, boardIO)
    } catch (error) {
      if (this.run === run) {
        this.cancelRun()
      }
      throw error
    }
    if (run.cancelled || this.run !== run) {
      throw new RuntimeCancelledError(`板 ${run.boardId} 的运行 ${run.runId} 已停止`)
    }
    if (run.issued !== null) {
      this.cancelRun()
      throw new RuntimeProtocolError('适配器不能在 start 阶段发起板级宿主调用')
    }
  }

  /**
   * 按 ProgramSlice 推进一段。运行标识或板标识不匹配的迟到切片、已停止或
   * 已结束切片的迟到请求返回 null，且不改变当前运行状态。
   */
  async runSlice(slice: ProgramSlice): Promise<SliceResult | null> {
    if (this.disposed) {
      return null
    }
    const run = this.run
    if (run === null || run.cancelled || run.phase !== 'running') {
      return null
    }
    if (slice.runId !== run.runId || slice.boardId !== run.boardId) {
      return null
    }
    if (!Number.isFinite(slice.from) || !Number.isFinite(slice.until)) {
      throw new RuntimeProtocolError('切片的 from 与 until 必须是有限仿真时刻')
    }
    if (slice.from < run.time) {
      throw new RuntimeProtocolError(
        `切片时刻倒退：当前 ${run.time}，收到 from=${slice.from}`,
      )
    }
    if (slice.until < slice.from) {
      throw new RuntimeProtocolError(`切片区间无效：from=${slice.from}，until=${slice.until}`)
    }

    if (run.pendingSleep !== null && slice.from < run.pendingSleep.wakeAt) {
      if (slice.reply !== undefined) {
        throw new RuntimeProtocolError('休眠期间不允许附带 I/O 应答')
      }
      run.time = slice.from
      return {
        runId: run.runId,
        boardId: run.boardId,
        time: slice.from,
        reason: 'sleep',
        wakeAt: run.pendingSleep.wakeAt,
      }
    }

    run.time = slice.from
    let wake: PendingSleep | null = null
    if (run.pendingSleep !== null && slice.from >= run.pendingSleep.wakeAt) {
      if (slice.reply !== undefined) {
        throw new RuntimeProtocolError('休眠唤醒时不允许附带 I/O 应答')
      }
      wake = run.pendingSleep
      run.pendingSleep = null
      run.board.clearTimer(SLEEP_TIMER_ID)
    }

    let resumeIo: { readonly deferred: Deferred<unknown>; readonly value: number | number[] | undefined } | null =
      null
    if (run.pendingIo !== null) {
      const pending = run.pendingIo
      if (slice.reply === undefined) {
        throw new RuntimeProtocolError(`缺少操作 ${pending.operationId} 的应答`)
      }
      if (slice.reply.operationId !== pending.operationId) {
        throw new RuntimeProtocolError(
          `应答操作标识不匹配：等待 ${pending.operationId}，收到 ${slice.reply.operationId}`,
        )
      }
      const replyValue = slice.reply.value
      let resolved: number | number[] | undefined
      switch (pending.request.kind) {
        case 'read': {
          if (typeof replyValue !== 'number' || !Number.isFinite(replyValue)) {
            throw new RuntimeProtocolError('read 应答必须是有限数值')
          }
          run.board.applyRead(pending.request.endpoint, replyValue)
          resolved = replyValue
          break
        }
        case 'write': {
          run.board.applyWrite(pending.request.endpoint, pending.request.value)
          resolved = undefined
          break
        }
        case 'transfer': {
          if (
            !Array.isArray(replyValue) ||
            !replyValue.every((byte: unknown) => typeof byte === 'number' && Number.isFinite(byte))
          ) {
            throw new RuntimeProtocolError('transfer 应答必须是有限数值数组')
          }
          const received = [...replyValue]
          run.board.applyTransfer(pending.request.endpoint, pending.request.bytes, received)
          resolved = received
          break
        }
      }
      run.pendingIo = null
      resumeIo = { deferred: pending.deferred, value: resolved }
    } else if (slice.reply !== undefined) {
      throw new RuntimeProtocolError(`运行 ${run.runId} 没有待恢复的宿主调用`)
    }

    if (wake !== null) {
      wake.deferred.resolve(undefined)
    }
    if (resumeIo !== null) {
      resumeIo.deferred.resolve(resumeIo.value)
    }

    let result: SliceResult
    try {
      result = await run.adapter.runSlice(slice)
    } catch (error) {
      if (this.run !== run || run.cancelled) {
        return null
      }
      throw error
    }
    if (this.run !== run || run.cancelled) {
      return null
    }

    if (result.runId !== run.runId || result.boardId !== run.boardId) {
      throw new RuntimeProtocolError('切片结果的运行标识或板标识与当前运行不一致')
    }
    if (
      !Number.isFinite(result.time) ||
      result.time < slice.from ||
      result.time > slice.until
    ) {
      throw new RuntimeProtocolError(
        `切片结果时刻 ${result.time} 超出区间 [${slice.from}, ${slice.until}]`,
      )
    }

    switch (result.reason) {
      case 'io': {
        if (result.time !== slice.from) {
          throw new RuntimeProtocolError('io 让出时刻必须是切片起始的当前仿真时刻')
        }
        const issued = run.issued
        if (issued === null || issued.type !== 'io') {
          throw new RuntimeProtocolError('适配器返回 io，但没有对应的 BoardIO 调用')
        }
        if (!sameBoardRequest(issued.request, result.request)) {
          throw new RuntimeProtocolError('io 结果与 BoardIO 发起的请求不一致')
        }
        if (typeof result.operationId !== 'string' || result.operationId.length === 0) {
          throw new RuntimeProtocolError('io 结果必须提供非空 operationId')
        }
        if (run.usedOperationIds.has(result.operationId)) {
          throw new RuntimeProtocolError(`operationId ${result.operationId} 在当前运行内重复`)
        }
        run.usedOperationIds.add(result.operationId)
        run.issued = null
        run.pendingIo = {
          operationId: result.operationId,
          request: issued.request,
          deferred: issued.deferred,
        }
        run.time = result.time
        return result
      }
      case 'sleep': {
        if (result.time !== slice.from) {
          throw new RuntimeProtocolError('sleep 让出时刻必须是切片起始的当前仿真时刻')
        }
        if (!Number.isFinite(result.wakeAt) || result.wakeAt <= result.time) {
          throw new RuntimeProtocolError('程序只能预约未来唤醒时刻')
        }
        const issued = run.issued
        if (issued === null || issued.type !== 'sleep') {
          throw new RuntimeProtocolError('适配器返回 sleep，但没有对应的 BoardIO.sleepUntil 调用')
        }
        if (issued.wakeAt !== result.wakeAt) {
          throw new RuntimeProtocolError('sleep 唤醒时刻与 BoardIO.sleepUntil 不一致')
        }
        run.issued = null
        run.pendingSleep = { wakeAt: result.wakeAt, deferred: issued.deferred }
        run.board.scheduleTimer(SLEEP_TIMER_ID, result.wakeAt)
        run.time = result.time
        return result
      }
      case 'boundary': {
        if (run.issued !== null) {
          throw new RuntimeProtocolError('BoardIO 调用未随切片结果交还执行权')
        }
        run.time = result.time
        return result
      }
      case 'complete': {
        if (result.time !== slice.from) {
          throw new RuntimeProtocolError('complete 让出时刻必须是切片起始的当前仿真时刻')
        }
        if (run.issued !== null) {
          throw new RuntimeProtocolError('BoardIO 调用未随切片结果交还执行权')
        }
        run.phase = 'completed'
        run.time = result.time
        return result
      }
      case 'fault': {
        if (result.time !== slice.from) {
          throw new RuntimeProtocolError('fault 让出时刻必须是切片起始的当前仿真时刻')
        }
        if (run.issued !== null) {
          throw new RuntimeProtocolError('BoardIO 调用未随切片结果交还执行权')
        }
        run.phase = 'faulted'
        run.time = result.time
        return result
      }
      default: {
        const unknownResult: never = result
        throw new RuntimeProtocolError(`未知切片结果：${JSON.stringify(unknownResult)}`)
      }
    }
  }

  /** 取消当前执行上下文、释放虚拟机并清除本次运行的定时器与回调。 */
  stop(): void {
    this.cancelRun()
  }

  /** 释放宿主及其创建的全部适配器。 */
  dispose(): void {
    if (this.disposed) {
      return
    }
    this.cancelRun()
    this.prepared = null
    this.disposed = true
    const adapters = [...this.adapters.values()]
    this.adapters.clear()
    for (const adapter of adapters) {
      adapter.dispose()
    }
  }

  private createBoardIO(run: ActiveRun): BoardIO {
    return {
      now: () => {
        this.requireActive(run)
        return run.time
      },
      read: (endpoint, mode) => this.boardRead(run, endpoint, mode),
      write: (endpoint, value, pwmHz) => this.boardWrite(run, endpoint, value, pwmHz),
      transfer: (endpoint, bytes) => this.boardTransfer(run, endpoint, bytes),
      sleepUntil: (time) => this.boardSleepUntil(run, time),
    }
  }

  private boardRead(run: ActiveRun, endpoint: Endpoint, mode: 'digital' | 'analog'): Promise<number> {
    const error = this.hostCallError(run) ?? endpointError(run.boardId, endpoint)
    if (error !== null) {
      return Promise.reject(error)
    }
    return this.issueIo(run, { kind: 'read', mode, endpoint: copyEndpoint(endpoint) }) as Promise<number>
  }

  private boardWrite(run: ActiveRun, endpoint: Endpoint, value: number, pwmHz?: number): Promise<void> {
    let error = this.hostCallError(run) ?? endpointError(run.boardId, endpoint)
    if (error === null && !Number.isFinite(value)) {
      error = new RuntimeProtocolError('BoardIO.write 的 value 必须是有限数值')
    }
    if (error !== null) {
      return Promise.reject(error)
    }
    const request: BoardRequest = {
      kind: 'write',
      ...(pwmHz === undefined ? {} : { pwmHz }),
      endpoint: copyEndpoint(endpoint),
      value,
    }
    return this.issueIo(run, request) as Promise<void>
  }

  private boardTransfer(run: ActiveRun, endpoint: Endpoint, bytes: number[]): Promise<number[]> {
    let error = this.hostCallError(run) ?? endpointError(run.boardId, endpoint)
    if (error === null && !bytes.every((byte) => Number.isFinite(byte))) {
      error = new RuntimeProtocolError('BoardIO.transfer 的字节必须是有限数值')
    }
    if (error !== null) {
      return Promise.reject(error)
    }
    const request: BoardRequest = {
      kind: 'transfer',
      endpoint: copyEndpoint(endpoint),
      bytes: [...bytes],
    }
    return this.issueIo(run, request) as Promise<number[]>
  }

  private boardSleepUntil(run: ActiveRun, time: number): Promise<void> {
    let error = this.hostCallError(run)
    if (error === null && (!Number.isFinite(time) || time <= run.time)) {
      error = new RuntimeProtocolError(
        `只能预约未来唤醒时刻：当前 ${run.time}，请求 ${time}`,
      )
    }
    if (error !== null) {
      return Promise.reject(error)
    }
    const deferred = createDeferred<void>()
    run.issued = { type: 'sleep', wakeAt: time, deferred }
    return deferred.promise
  }

  private issueIo(run: ActiveRun, request: BoardRequest): Promise<unknown> {
    const deferred = createDeferred<unknown>()
    run.issued = { type: 'io', request, deferred }
    return deferred.promise
  }

  private hostCallError(run: ActiveRun): Error | null {
    if (run.cancelled || this.run !== run || run.phase !== 'running') {
      return new RuntimeCancelledError(`板 ${run.boardId} 的运行 ${run.runId} 已停止`)
    }
    if (run.issued !== null || run.pendingIo !== null || run.pendingSleep !== null) {
      return new RuntimeProtocolError('每块板同一时刻只允许一个待恢复的宿主调用')
    }
    return null
  }

  private requireActive(run: ActiveRun): void {
    if (run.cancelled || this.run !== run || run.phase !== 'running') {
      throw new RuntimeCancelledError(`板 ${run.boardId} 的运行 ${run.runId} 已停止`)
    }
  }

  private cancelRun(): void {
    const run = this.run
    if (run === null) {
      return
    }
    this.run = null
    run.cancelled = true
    const error = new RuntimeCancelledError(`板 ${run.boardId} 的运行 ${run.runId} 已停止`)
    if (run.issued !== null) {
      run.issued.deferred.reject(error)
    }
    if (run.pendingIo !== null) {
      run.pendingIo.deferred.reject(error)
    }
    if (run.pendingSleep !== null) {
      run.pendingSleep.deferred.reject(error)
    }
    run.issued = null
    run.pendingIo = null
    run.pendingSleep = null
    run.board.endRun()
    run.adapter.stop()
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new RuntimeCancelledError('运行时宿主已释放')
    }
  }
}

function endpointError(boardId: Id, endpoint: Endpoint): RuntimeProtocolError | null {
  if (endpoint.deviceId !== boardId) {
    return new RuntimeProtocolError(
      `程序只能访问本板 ${boardId} 的外设，收到 ${endpoint.deviceId}`,
    )
  }
  return null
}
