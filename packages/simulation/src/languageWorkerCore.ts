import type {
  AssetEntry,
  BoardProgram,
  Diagnostic,
  Id,
  Language,
  ProgramSlice,
  SliceResult,
} from '@edu/contracts'
import {
  Board,
  createRuntimeHost,
  preloadLanguage,
  type PreparedProgram,
  type RuntimeHost,
  type RuntimeResources,
} from '@edu/runtimes'
import { diagnosticFromUnknown } from './diagnostics'
import {
  LanguageHostCancelledError,
  LanguageRequestError,
  type LanguageLog,
  type LanguageMessage,
  type LanguageProgramHost,
  type LanguageRequest,
} from './languageProtocol'

export interface LanguageWorkerCoreOptions {
  readonly postMessage: (message: LanguageMessage) => void
}

/**
 * 语言 Worker 内部核心：每个实例只持有一块板的 RuntimeHost 与 PreparedProgram，
 * 通过 createRuntimeHost 加载活动语言适配器。
 */
export class LanguageWorkerCore {
  private host: RuntimeHost | null = null
  private prepared: PreparedProgram | null = null
  private source: BoardProgram | null = null
  private board: Board | null = null
  private activeRunId: Id | null = null
  private currentTime = 0
  private queue: Promise<void> = Promise.resolve()
  private failureSequence = 0
  private generation = 0

  constructor(private readonly options: LanguageWorkerCoreOptions) {}

  handleMessage(raw: unknown): void {
    this.queue = this.queue.then(
      () => this.processMessage(raw),
      () => this.processMessage(raw),
    )
  }

  /** 供进程内宿主在停止时同步取消宿主，不经过异步消息队列。 */
  terminateNow(): void {
    this.generation += 1
    const host = this.host
    this.host = null
    this.prepared = null
    this.source = null
    this.board = null
    this.activeRunId = null
    if (host !== null) {
      host.stop()
      host.dispose()
    }
  }

  private async processMessage(raw: unknown): Promise<void> {
    if (typeof raw !== 'object' || raw === null) return
    const message = raw as Partial<LanguageRequest> & { type?: unknown }
    if (typeof message.requestId !== 'string' || typeof message.type !== 'string') return
    const requestId = message.requestId
    try {
      switch (message.type) {
        case 'preload': {
          await preloadLanguage(message.language as Language)
          this.post({ type: 'response', requestId, ok: true })
          return
        }
        case 'prepare': {
          const source = message.source as BoardProgram | undefined
          const editSeq = typeof message.editSeq === 'number' ? message.editSeq : 0
          const assets = Array.isArray(message.assets) ? (message.assets as AssetEntry[]) : []
          if (source === undefined) {
            throw new Error('语言 Worker 缺少待准备程序')
          }
          await this.prepare(source, editSeq, assets)
          this.post({ type: 'response', requestId, ok: true })
          return
        }
        case 'start': {
          const runId = message.runId as Id | undefined
          if (typeof runId !== 'string') {
            throw new Error('语言 Worker 缺少运行标识')
          }
          await this.start(runId)
          this.post({ type: 'response', requestId, ok: true })
          return
        }
        case 'slice': {
          const slice = message.slice as ProgramSlice | undefined
          if (slice === undefined) {
            throw new Error('语言 Worker 缺少时间片')
          }
          const result = await this.runSlice(slice)
          this.post({ type: 'response', requestId, ok: true, result })
          return
        }
        case 'stop': {
          this.stop()
          this.post({ type: 'response', requestId, ok: true })
          return
        }
        case 'dispose': {
          this.dispose()
          this.post({ type: 'response', requestId, ok: true })
          return
        }
        default:
          return
      }
    } catch (error) {
      if (error instanceof LanguageHostCancelledError) {
        return
      }
      this.post({
        type: 'response',
        requestId,
        ok: false,
        diagnostic: this.toDiagnostic(error),
      })
    }
  }

  private async prepare(source: BoardProgram, editSeq: number, assets: AssetEntry[]): Promise<void> {
    this.generation += 1
    const generation = this.generation
    const oldHost = this.host
    this.host = null
    this.prepared = null
    this.source = null
    this.board = null
    this.activeRunId = null
    if (oldHost !== null) {
      oldHost.stop()
      oldHost.dispose()
    }
    const language = source.activeLanguage
    const host = await createRuntimeHost(language, {
      editSeq,
      onOutput: (text, stream) => {
        this.emitOutput(text, stream)
      },
    })
    if (generation !== this.generation) {
      host.dispose()
      throw new LanguageHostCancelledError()
    }
    this.host = host
    const resources: RuntimeResources = {
      ready: (candidate) => candidate === language,
      assets: (candidate) => (candidate === language ? assets : []),
    }
    try {
      const prepared = await host.prepare(source, resources)
      if (generation !== this.generation) {
        throw new LanguageHostCancelledError()
      }
      this.prepared = prepared
      this.source = source
    } catch (error) {
      if (this.host === host) {
        this.host = null
      }
      host.dispose()
      throw error
    }
  }

  private async start(runId: Id): Promise<void> {
    const host = this.host
    const prepared = this.prepared
    const source = this.source
    if (host === null || prepared === null || source === null) {
      throw new Error('语言 Worker 尚未准备程序')
    }
    const generation = this.generation
    const board = new Board(source.boardId)
    try {
      await host.start(prepared, board, runId)
      if (generation !== this.generation || this.host !== host) {
        throw new LanguageHostCancelledError()
      }
      this.board = board
      this.activeRunId = runId
      this.currentTime = 0
    } catch (error) {
      host.stop()
      if (this.host === host) {
        this.board = null
        this.activeRunId = null
      }
      throw error
    }
  }

  private async runSlice(slice: ProgramSlice): Promise<SliceResult | null> {
    const host = this.host
    if (host === null) {
      throw new Error('语言 Worker 尚未准备程序')
    }
    this.currentTime = slice.from
    this.activeRunId = slice.runId
    return host.runSlice(slice)
  }

  private stop(): void {
    this.activeRunId = null
    this.board = null
    if (this.host !== null) {
      this.host.stop()
    }
  }

  private dispose(): void {
    const host = this.host
    this.host = null
    this.prepared = null
    this.source = null
    this.board = null
    this.activeRunId = null
    if (host !== null) {
      host.dispose()
    }
  }

  private emitOutput(text: string, stream: 'stdout' | 'stderr'): void {
    const source = this.source
    const runId = this.activeRunId
    if (source === null || runId === null) return
    this.post({
      type: 'log',
      boardId: source.boardId,
      runId,
      time: Math.round(this.currentTime * 1_000_000_000) / 1_000_000_000,
      text,
      stream,
    })
  }

  private toDiagnostic(error: unknown): Diagnostic {
    if (error instanceof LanguageRequestError) {
      return diagnosticFromUnknown(error.diagnostic, {
        domain: 'program',
        id: `program:${this.source?.boardId ?? 'board'}:error:${++this.failureSequence}`,
      })
    }
    this.failureSequence += 1
    const boardId = this.source?.boardId
    return diagnosticFromUnknown(error, {
      domain: 'program',
      id: `program:${boardId ?? 'board'}:error:${this.failureSequence}`,
      ...(boardId !== undefined
        ? { target: { deviceId: boardId, partPath: [] } }
        : {}),
    })
  }

  private post(message: LanguageMessage): void {
    this.options.postMessage(message)
  }
}

interface InProcessPending {
  resolve(value: unknown): void
  reject(error: unknown): void
}

/**
 * 与真实 Worker 同协议的进程内语言宿主，供 Node 集成验证使用。
 * 生产环境使用 WorkerLanguageHost 创建独立 Worker。
 */
export class InProcessLanguageHost implements LanguageProgramHost {
  private readonly core: LanguageWorkerCore
  private readonly pending = new Map<string, InProcessPending>()
  private readonly logListeners = new Set<(log: LanguageLog) => void>()
  private sequence = 0

  constructor(readonly boardId: Id) {
    this.core = new LanguageWorkerCore({
      postMessage: (message) => this.handleCoreMessage(message),
    })
  }

  setLogListener(listener: ((log: LanguageLog) => void) | null): void {
    this.logListeners.clear()
    if (listener !== null) this.logListeners.add(listener)
  }

  async preload(language: Language): Promise<void> {
    await this.request({ type: 'preload', requestId: this.nextId(), language })
  }

  prepare(source: BoardProgram, editSeq: number, assets: AssetEntry[]): Promise<void> {
    return this.request({
      type: 'prepare',
      requestId: this.nextId(),
      source,
      editSeq,
      assets,
    }).then(() => undefined)
  }

  start(runId: Id): Promise<void> {
    return this.request({ type: 'start', requestId: this.nextId(), runId }).then(() => undefined)
  }

  runSlice(slice: ProgramSlice): Promise<SliceResult | null> {
    return this.request({
      type: 'slice',
      requestId: this.nextId(),
      slice,
    }).then((result) => (result === undefined ? null : (result as SliceResult | null)))
  }

  stop(): void {
    this.terminateNow()
  }

  dispose(): void {
    this.terminateNow()
    this.logListeners.clear()
  }

  private terminateNow(): void {
    this.core.terminateNow()
    for (const pending of this.pending.values()) {
      pending.reject(new LanguageHostCancelledError())
    }
    this.pending.clear()
  }

  private nextId(): string {
    this.sequence += 1
    return `inproc:${this.boardId}:${this.sequence}`
  }

  private request(request: LanguageRequest): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.pending.set(request.requestId, { resolve, reject })
      this.core.handleMessage(request)
    })
  }

  private handleCoreMessage(message: LanguageMessage): void {
    if (message.type === 'log') {
      const log: LanguageLog = {
        boardId: message.boardId,
        runId: message.runId,
        time: message.time,
        text: message.text,
        stream: message.stream,
      }
      for (const listener of this.logListeners) {
        listener(log)
      }
      return
    }
    if (message.type !== 'response') return
    const pending = this.pending.get(message.requestId)
    if (pending === undefined) return
    this.pending.delete(message.requestId)
    if (message.ok) {
      pending.resolve(message.result)
    } else {
      pending.reject(new LanguageRequestError(message.diagnostic))
    }
  }
}
