import {
  EDITOR_CHANNEL,
  type EditorCommand,
  type EditorTheme,
  type ProjectTextError,
  type ProjectValidationResult,
} from './asset'

const REQUEST_TIMEOUT_MS = 15000

export interface EditorReadyInfo {
  readonly emptyText: string
  readonly ideVersion: string
}

export interface EditorBridgeHandlers {
  onReady(info: EditorReadyInfo): void
  onChange(code: string): void
  onHistory(action: 'undo' | 'redo'): void
  onCommand(command: EditorCommand): void
  onNotice(tone: 'info' | 'error', message: string): void
  onScriptError(message: string): void
  onFatal(message: string): void
}

interface PendingRequest {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer: number
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null
  return value as Record<string, unknown>
}

function isCommand(value: unknown): value is EditorCommand {
  return value === 'import' || value === 'export' || value === 'new' || value === 'restore'
}

function normalizeErrors(value: unknown): ProjectTextError[] {
  if (!Array.isArray(value)) return [{ message: '工程文本校验失败' }]
  const errors: ProjectTextError[] = []
  for (const item of value) {
    const record = asRecord(item)
    if (!record || typeof record.message !== 'string') continue
    const line = typeof record.line === 'number' && Number.isFinite(record.line) ? record.line : undefined
    errors.push(line === undefined ? { message: record.message } : { message: record.message, line })
  }
  return errors.length > 0 ? errors : [{ message: '工程文本校验失败' }]
}

export class EditorBridge {
  private readonly frame: HTMLIFrameElement
  private readonly handlers: EditorBridgeHandlers
  private readonly pending = new Map<number, PendingRequest>()
  private nextRequestId = 1
  private disposed = false

  constructor(frame: HTMLIFrameElement, handlers: EditorBridgeHandlers) {
    this.frame = frame
    this.handlers = handlers
    window.addEventListener('message', this.onMessage)
  }

  init(theme: EditorTheme, readOnly: boolean): void {
    this.post({ type: 'init', theme, readOnly })
  }

  setTheme(theme: EditorTheme): void {
    this.post({ type: 'set-theme', theme })
  }

  setReadOnly(readOnly: boolean): void {
    this.post({ type: 'set-readonly', readOnly })
  }

  load(text: string): Promise<string> {
    return this.request<string>('load', { text }, (data) => {
      if (data.ok !== true) {
        throw new Error(typeof data.error === 'string' ? data.error : '积木工程加载失败')
      }
      return typeof data.code === 'string' ? data.code : ''
    })
  }

  validate(text: string): Promise<ProjectValidationResult> {
    return this.request<ProjectValidationResult>('validate', { text }, (data) => {
      if (data.ok !== true) {
        return {
          ok: false,
          hasUserCode: false,
          code: '',
          errors: normalizeErrors(data.errors),
        }
      }
      return {
        ok: true,
        hasUserCode: data.hasUserCode === true,
        code: typeof data.code === 'string' ? data.code : '',
        errors: [],
      }
    })
  }

  flush(): Promise<string> {
    return this.request<string>('flush', {}, (data) => {
      if (typeof data.error === 'string') throw new Error(data.error)
      return typeof data.code === 'string' ? data.code : ''
    })
  }

  locate(blockPath: string, message: string): Promise<boolean> {
    return this.request<boolean>('locate', { blockPath, message }, (data) => data.ok === true)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    window.removeEventListener('message', this.onMessage)
    for (const pending of this.pending.values()) {
      window.clearTimeout(pending.timer)
      pending.reject(new Error('积木编辑器已关闭'))
    }
    this.pending.clear()
  }

  private post(message: Record<string, unknown>): void {
    if (this.disposed) return
    const target = this.frame.contentWindow
    if (!target) return
    target.postMessage({ channel: EDITOR_CHANNEL, ...message }, '*')
  }

  private request<T>(
    type: string,
    payload: Record<string, unknown>,
    map: (data: Record<string, unknown>) => T,
  ): Promise<T> {
    if (this.disposed) return Promise.reject(new Error('积木编辑器已关闭'))
    const target = this.frame.contentWindow
    if (!target) return Promise.reject(new Error('积木编辑器尚未加载'))
    const requestId = this.nextRequestId
    this.nextRequestId += 1
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(requestId)
        reject(new Error('积木编辑器响应超时'))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(requestId, {
        resolve: (value) => {
          try {
            resolve(map(value as Record<string, unknown>))
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        },
        reject,
        timer,
      })
      target.postMessage({ channel: EDITOR_CHANNEL, type, requestId, ...payload }, '*')
    })
  }

  private settle(data: Record<string, unknown>): void {
    const requestId = data.requestId
    if (typeof requestId !== 'number') return
    const pending = this.pending.get(requestId)
    if (!pending) return
    this.pending.delete(requestId)
    window.clearTimeout(pending.timer)
    pending.resolve(data)
  }

  private readonly onMessage = (event: MessageEvent): void => {
    if (event.source !== this.frame.contentWindow) return
    const data = asRecord(event.data)
    if (!data || data.channel !== EDITOR_CHANNEL) return
    switch (data.type) {
      case 'ready':
        this.handlers.onReady({
          emptyText: typeof data.emptyText === 'string' ? data.emptyText : '',
          ideVersion: typeof data.ideVersion === 'string' ? data.ideVersion : '',
        })
        return
      case 'change':
        if (typeof data.code === 'string') this.handlers.onChange(data.code)
        return
      case 'history':
        if (data.action === 'undo' || data.action === 'redo') this.handlers.onHistory(data.action)
        return
      case 'command':
        if (isCommand(data.command)) this.handlers.onCommand(data.command)
        return
      case 'notice':
        this.handlers.onNotice(
          data.tone === 'error' ? 'error' : 'info',
          typeof data.message === 'string' ? data.message : '',
        )
        return
      case 'script-error':
        this.handlers.onScriptError(
          typeof data.message === 'string' ? data.message : '编辑器脚本错误',
        )
        return
      case 'fatal':
        this.handlers.onFatal(
          typeof data.message === 'string' ? data.message : '编辑器启动失败',
        )
        return
      case 'loaded':
      case 'validated':
      case 'flushed':
      case 'located':
        this.settle(data)
        return
      default:
        return
    }
  }
}
