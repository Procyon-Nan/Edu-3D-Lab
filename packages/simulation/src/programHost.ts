import type { AssetEntry, BoardProgram, Id, Language, ProgramSlice, SliceResult } from '@edu/contracts'
import {
  LanguageHostCancelledError,
  LanguageRequestError,
  type LanguageLog,
  type LanguageMessage,
  type LanguageProgramHost,
  type LanguageRequest,
} from './languageProtocol'

interface PendingRequest {
  resolve(value: unknown): void
  reject(error: unknown): void
}

/** 每个运行中的板独占一个语言 Worker。 */
export class WorkerLanguageHost implements LanguageProgramHost {
  private worker: Worker | null = null
  private stopping: Promise<void> | null = null
  private readonly pending = new Map<string, PendingRequest>()
  private requestSequence = 0
  private listener: ((log: LanguageLog) => void) | null = null
  private disposed = false

  constructor(readonly boardId: Id) {}

  private createWorker(): Worker {
    const worker = new Worker(new URL('./language.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.addEventListener('message', (event: MessageEvent<LanguageMessage>) => {
      this.handleMessage(event.data)
    })
    worker.addEventListener('error', (event: ErrorEvent) => {
      this.terminate(new Error(event.message || '程序 Worker 加载或执行失败'))
    })
    worker.addEventListener('messageerror', () => {
      this.terminate(new Error('程序 Worker 消息无法反序列化'))
    })
    return worker
  }

  setLogListener(listener: ((log: LanguageLog) => void) | null): void {
    this.listener = listener
  }

  async preload(language: Language): Promise<void> {
    await this.request({ type: 'preload', requestId: this.nextRequestId(), language })
  }

  async prepare(source: BoardProgram, editSeq: number, assets: AssetEntry[]): Promise<void> {
    if (this.stopping) await this.stopping
    await this.request({
      type: 'prepare',
      requestId: this.nextRequestId(),
      source,
      editSeq,
      assets,
    })
  }

  async start(runId: Id): Promise<void> {
    await this.request({
      type: 'start',
      requestId: this.nextRequestId(),
      runId,
    })
  }

  async runSlice(slice: ProgramSlice): Promise<SliceResult | null> {
    const result = await this.request({
      type: 'slice',
      requestId: this.nextRequestId(),
      slice,
    })
    return result === undefined ? null : (result as SliceResult | null)
  }

  stop(): void {
    if (!this.worker || this.stopping) return
    this.failAll(new LanguageHostCancelledError())
    // 只在用户已要求停止时等待退出。单行死循环无法处理消息，超过交互时限就回收该板的 Worker。
    const timer = setTimeout(() => this.terminate(), 100)
    this.stopping = this.request({ type: 'stop', requestId: this.nextRequestId() })
      .then(() => undefined, () => this.terminate())
      .finally(() => {
        clearTimeout(timer)
        this.stopping = null
      })
  }

  dispose(): void {
    this.disposed = true
    this.listener = null
    this.terminate()
  }

  private nextRequestId(): string {
    this.requestSequence += 1
    return `${this.boardId}:req:${this.requestSequence}`
  }

  private request(request: LanguageRequest): Promise<unknown> {
    if (this.disposed) {
      return Promise.reject(new LanguageHostCancelledError())
    }
    return new Promise((resolve, reject) => {
      this.pending.set(request.requestId, { resolve, reject })
      this.worker ??= this.createWorker()
      this.worker.postMessage(request)
    })
  }

  private handleMessage(message: LanguageMessage): void {
    if (message.type === 'log') {
      if (this.listener !== null) {
        this.listener({
          boardId: message.boardId,
          runId: message.runId,
          time: message.time,
          text: message.text,
          stream: message.stream,
        })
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

  private failAll(error: unknown): void {
    for (const pending of this.pending.values()) {
      pending.reject(error)
    }
    this.pending.clear()
  }

  private terminate(error: Error = new LanguageHostCancelledError()): void {
    this.worker?.terminate()
    this.worker = null
    this.failAll(error)
  }
}
