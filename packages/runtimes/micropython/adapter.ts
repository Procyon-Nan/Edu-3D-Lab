import type {
  AssetEntry,
  BoardProgram,
  BoardRequest,
  Diagnostic,
  Endpoint,
  Id,
  ProgramSlice,
  SliceResult,
} from '@edu/contracts'
import type { BoardIO, RuntimeAdapter } from '../src/protocol'
import {
  loadMicroPython,
  type MicroPythonLoadOptions,
  type MicroPythonRuntime,
} from '@micropython/micropython-webassembly-browser/settrace/micropython.mjs'
import { SimClock } from './clock'
import { getMicroPythonWasmUrl } from './resources'
import {
  createDiagnostic,
  createPrepareDiagnostic,
  errorSummary,
  parseRuntimeFailure,
  type ParsedFailure,
} from './diagnostics'
import {
  createMachineBridge,
  createVirtualEsp32BoardInfo,
  MACHINE_BOOTSTRAP_PY,
  PROGRAM_RUNNER_PY,
  type BoardInfo,
  type BusKind,
  type MachineBridgeHooks,
} from './machine'

type MicroPythonSource = NonNullable<BoardProgram['sources']['micropython']>

const TIME_EPSILON = 1e-9
const DEFAULT_HEAPSIZE = 1024 * 1024
const DEFAULT_PYSTACK = 2 * 1024
const DEFAULT_LINE_BUDGET = 50000

export interface MicroPythonAdapterOptions {
  /** 捕获 print/串口标准输出与解释器标准错误。 */
  onOutput?: (text: string, stream: 'stdout' | 'stderr') => void
  /**
   * 覆盖官方 settrace 构建的 micropython.wasm 地址。
   * 默认浏览器使用 `/toolchain/micropython/micropython.wasm`，Node 解析已安装官方包。
   */
  wasmUrl?: string | URL
  /** MicroPython GC 堆大小，默认 1 MiB。 */
  heapsize?: number
  /** MicroPython Python 栈大小（按字），默认 2048。 */
  pystack?: number
  /** 程序诊断附带的当前源码编辑序号，默认 0。 */
  editSeq?: number
  /** 每次 runSlice 可执行的用户源码行事件预算，用于循环及时让出。 */
  lineBudget?: number
  /** 板级引脚能力；未提供时使用内置虚拟 ESP32 定义。 */
  boardInfo?: BoardInfo
  /** 将 MicroPython GPIO 编号映射为设备端口 ID。 */
  pinPortId?: (gpio: number) => string
  /** 将机器总线编号映射为设备端口 ID。 */
  busPortId?: (bus: BusKind, id: number) => string
}

interface ResolvedOptions {
  readonly onOutput: ((text: string, stream: 'stdout' | 'stderr') => void) | undefined
  readonly wasmUrl: string | URL | undefined
  readonly heapsize: number
  readonly pystack: number
  readonly editSeq: number
  readonly lineBudget: number
  readonly boardInfo: BoardInfo
  readonly pinPortId: (gpio: number) => string
  readonly busPortId: (bus: BusKind, id: number) => string
}

export interface MicroPythonUnit {
  readonly boardId: Id
  readonly entry: string
  readonly files: Readonly<Record<string, string>>
  readonly moduleName: string
  readonly importDirs: readonly string[]
  readonly userFiles: ReadonlySet<string>
}

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (error: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface IoPending {
  readonly kind: 'io'
  readonly operationId: Id
  readonly request: BoardRequest
  readonly resolve: (value: unknown) => void
  readonly reject: (error: unknown) => void
  error: unknown
  failed: boolean
}

interface SleepPending {
  readonly kind: 'sleep'
  readonly wakeAt: number
  readonly resolve: () => void
  readonly reject: (error: unknown) => void
  error: unknown
  failed: boolean
}

interface BoundaryPending {
  readonly kind: 'boundary'
  readonly resolve: () => void
  readonly reject: (error: unknown) => void
  error: unknown
  failed: boolean
}

type PendingOperation = IoPending | SleepPending | BoundaryPending

const DIAGNOSTIC_PREFIX = {
  python: 'mp-python',
  peripheral: 'mp-peripheral',
  interpreter: 'mp-interpreter',
} as const

function isSystemExit(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const candidate = error as { name?: unknown; type?: unknown }
  return candidate.name === 'PythonError' && candidate.type === 'SystemExit'
}

function isValidSourcePath(path: string): boolean {
  if (path.length === 0 || path.startsWith('/') || path.includes('\\')) {
    return false
  }
  const segments = path.split('/')
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
}

function resolveOptions(options: MicroPythonAdapterOptions): ResolvedOptions {
  return {
    onOutput: options.onOutput,
    wasmUrl: options.wasmUrl,
    heapsize: options.heapsize ?? DEFAULT_HEAPSIZE,
    pystack: options.pystack ?? DEFAULT_PYSTACK,
    editSeq: options.editSeq ?? 0,
    lineBudget: options.lineBudget ?? DEFAULT_LINE_BUDGET,
    boardInfo: options.boardInfo ?? createVirtualEsp32BoardInfo(),
    pinPortId: options.pinPortId ?? ((gpio) => `GPIO${gpio}`),
    busPortId: options.busPortId ?? ((bus, id) => `${bus}${id}`),
  }
}

export class MicroPythonAdapter implements RuntimeAdapter<MicroPythonUnit> {
  private readonly options: ResolvedOptions
  private prepared = new WeakMap<MicroPythonUnit, MicroPythonRuntime>()
  private unit: MicroPythonUnit | null = null
  private board: BoardIO | null = null
  private clock: SimClock | null = null
  private runtime: MicroPythonRuntime | null = null
  private pending: PendingOperation | null = null
  private wake: (() => void) | null = null
  private started = false
  private disposed = false
  private execStarted = false
  private execSettled = false
  private execFault: Diagnostic | null = null
  private generation = 0
  private operationSeq = 0
  private diagnosticSeq = 0
  private lineBudget = 0

  constructor(options: MicroPythonAdapterOptions = {}) {
    this.options = resolveOptions(options)
  }

  async prepare(source: BoardProgram, _resources: AssetEntry[]): Promise<MicroPythonUnit> {
    if (this.disposed) {
      return Promise.reject(
        this.prepareDiagnostic('MicroPythonAdapter has already been disposed'),
      )
    }
    const program = source.sources.micropython
    if (source.activeLanguage !== 'micropython' || program === undefined) {
      return Promise.reject(
        this.prepareDiagnostic(`Board "${source.boardId}" has no active MicroPython program`),
      )
    }
    const prepared = this.prepareSource(program)
    if (typeof prepared === 'string') {
      return Promise.reject(this.prepareDiagnostic(prepared))
    }

    let warm: MicroPythonRuntime
    try {
      warm = await this.loadInterpreter()
    } catch (error) {
      return Promise.reject(
        this.prepareDiagnostic(`Unable to load MicroPython runtime: ${errorSummary(error)}`),
      )
    }
    if (this.disposed) {
      return Promise.reject(
        this.prepareDiagnostic('MicroPythonAdapter has already been disposed'),
      )
    }
    const unit: MicroPythonUnit = {
      boardId: source.boardId,
      ...prepared,
    }
    this.prepared.set(unit, warm)
    return unit
  }

  async start(unit: MicroPythonUnit, board: BoardIO): Promise<void> {
    if (this.disposed) {
      throw new Error('MicroPythonAdapter has already been disposed')
    }
    this.stopInternal()
    const generation = ++this.generation
    this.unit = unit
    this.board = board
    this.clock = new SimClock()
    this.clock.setTime(board.now())

    const warm = this.prepared.get(unit)
    if (warm !== undefined) {
      this.prepared.delete(unit)
    }
    let runtime = warm
    if (runtime === undefined) {
      try {
        runtime = await this.loadInterpreter()
      } catch (error) {
        this.stopInternal()
        throw error
      }
    }
    if (generation !== this.generation) {
      throw new Error('MicroPython run was stopped while starting')
    }

    this.runtime = runtime
    runtime.registerJsModule('_edu_bridge', this.createBridge(unit))
    this.installFiles(runtime, unit)
    try {
      await runtime.runPythonAsync(MACHINE_BOOTSTRAP_PY)
    } catch (error) {
      this.stopInternal()
      throw new Error(`MicroPython bootstrap failed: ${errorSummary(error)}`)
    }
    if (generation !== this.generation) {
      throw new Error('MicroPython run was stopped while starting')
    }
    this.started = true
  }

  async runSlice(slice: ProgramSlice): Promise<SliceResult> {
    if (!this.started) {
      throw new Error('MicroPythonAdapter is not started')
    }
    const clock = this.requireClock()
    const board = this.requireBoard()
    const generation = this.generation
    clock.setRunId(slice.runId)
    clock.setTime(board.now())
    this.lineBudget = this.options.lineBudget

    const pending = this.pending
    if (pending !== null) {
      if (pending.failed) {
        return this.failPending(slice, pending)
      }
      if (pending.kind === 'io') {
        const reply = slice.reply
        if (reply !== undefined && reply.operationId === pending.operationId) {
          this.pending = null
          const replyError = this.resolveIoReply(pending, reply.value)
          if (replyError !== null) {
            const failure: ParsedFailure = { kind: 'interpreter', message: replyError }
            const diagnostic = createDiagnostic(
              this.nextDiagnosticId('mp-io'),
              failure,
              this.options.editSeq,
            )
            this.execSettled = true
            this.execFault = diagnostic
            pending.reject(new Error(replyError))
            return this.faultResult(slice, diagnostic)
          }
          return this.awaitOutcome(slice, generation)
        }
        return this.resultForPending(slice, pending)
      }
      if (pending.kind === 'sleep') {
        if (clock.now() + TIME_EPSILON >= pending.wakeAt) {
          this.pending = null
          pending.resolve()
          return this.awaitOutcome(slice, generation)
        }
        return this.resultForPending(slice, pending)
      }
      this.pending = null
      pending.resolve()
      return this.awaitOutcome(slice, generation)
    }

    if (this.execSettled) {
      return this.completedResult(slice)
    }
    if (!this.execStarted) {
      this.launchProgram()
    }
    return this.awaitOutcome(slice, generation)
  }

  stop(): void {
    this.stopInternal()
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.stopInternal()
    this.disposed = true
    this.prepared = new WeakMap()
  }

  private prepareSource(
    program: MicroPythonSource,
  ): Pick<
    MicroPythonUnit,
    'entry' | 'files' | 'moduleName' | 'importDirs' | 'userFiles'
  > | string {
    if (typeof program.entry !== 'string' || program.entry.length === 0) {
      return 'MicroPython entry file is missing'
    }
    if (!isValidSourcePath(program.entry)) {
      return `Invalid MicroPython entry path: "${program.entry}"`
    }
    const files: Record<string, string> = {}
    for (const [path, content] of Object.entries(program.files)) {
      if (!isValidSourcePath(path)) {
        return `Invalid MicroPython source path: "${path}"`
      }
      if (typeof content !== 'string') {
        return `MicroPython source file "${path}" must be text`
      }
      files[path] = content
    }
    if (!Object.prototype.hasOwnProperty.call(files, program.entry)) {
      return `MicroPython entry file "${program.entry}" does not exist`
    }
    if (!program.entry.endsWith('.py')) {
      return `MicroPython entry file "${program.entry}" must use the .py extension`
    }
    const segments = program.entry.split('/')
    const baseName = segments[segments.length - 1]
    const moduleName = baseName.slice(0, -3)
    if (moduleName.length === 0) {
      return `Invalid MicroPython entry file: "${program.entry}"`
    }
    const parent = segments.slice(0, -1).join('/')
    const entryDir = parent.length === 0 ? '/user' : `/user/${parent}`
    const importDirs = entryDir === '/user' ? ['/user'] : ['/user', entryDir]
    return {
      entry: program.entry,
      files,
      moduleName,
      importDirs,
      userFiles: new Set(Object.keys(files)),
    }
  }

  private prepareDiagnostic(message: string): Diagnostic {
    return createPrepareDiagnostic(this.nextDiagnosticId('mp-prepare'), message)
  }

  private nextDiagnosticId(prefix: string): Id {
    this.diagnosticSeq += 1
    return `${prefix}-${this.diagnosticSeq}`
  }

  private async loadInterpreter(): Promise<MicroPythonRuntime> {
    const wasmUrl = await getMicroPythonWasmUrl(this.options.wasmUrl)
    const loadOptions: MicroPythonLoadOptions = {
      pystack: this.options.pystack,
      heapsize: this.options.heapsize,
      linebuffer: true,
      url: wasmUrl,
      stdout: (data) => {
        this.emitOutput(data, 'stdout')
      },
      stderr: (data) => {
        this.emitOutput(data, 'stderr')
      },
    }
    return loadMicroPython(loadOptions)
  }

  private emitOutput(data: string | Uint8Array, stream: 'stdout' | 'stderr'): void {
    if (this.options.onOutput === undefined) {
      return
    }
    const text = typeof data === 'string' ? data : new TextDecoder().decode(data)
    this.options.onOutput(text.endsWith('\n') ? text : `${text}\n`, stream)
  }

  private installFiles(runtime: MicroPythonRuntime, unit: MicroPythonUnit): void {
    runtime.FS.mkdirTree('/user')
    const directories = new Set<string>()
    for (const path of Object.keys(unit.files)) {
      const segments = path.split('/')
      segments.pop()
      if (segments.length > 0) {
        directories.add(`/user/${segments.join('/')}`)
      }
    }
    for (const directory of directories) {
      runtime.FS.mkdirTree(directory)
    }
    for (const [path, content] of Object.entries(unit.files)) {
      runtime.FS.writeFile(`/user/${path}`, content)
    }
  }

  private createBridge(unit: MicroPythonUnit): Record<string, unknown> {
    const hooks: MachineBridgeHooks = {
      boardInfoJson: JSON.stringify(this.options.boardInfo),
      entryInfoJson: JSON.stringify({ module: unit.moduleName, dirs: unit.importDirs }),
      now: () => this.requireClock().now(),
      pinRead: (gpio) => {
        const endpoint = this.pinEndpoint(gpio)
        return this.requestIo<number>({ kind: 'read', endpoint, mode: 'digital' }, () =>
          this.requireBoard().read(endpoint, 'digital'),
        )
      },
      pinWrite: (gpio, value) => {
        const endpoint = this.pinEndpoint(gpio)
        return this.requestIo<void>(
          { kind: 'write', endpoint, value },
          () => this.requireBoard().write(endpoint, value),
        )
      },
      pwmWrite: (gpio, duty, pwmHz) => {
        const endpoint = this.pinEndpoint(gpio)
        return this.requestIo<void>(
          { kind: 'write', endpoint, value: duty, pwmHz },
          () => this.requireBoard().write(endpoint, duty, pwmHz),
        )
      },
      adcRead: (gpio) => {
        const endpoint = this.pinEndpoint(gpio)
        return this.requestIo<number>({ kind: 'read', endpoint, mode: 'analog' }, () =>
          this.requireBoard().read(endpoint, 'analog'),
        )
      },
      transfer: (bus, id, bytes) => {
        const endpoint = this.endpoint(this.options.busPortId(bus, id))
        return this.requestIo<number[]>(
          { kind: 'transfer', endpoint, bytes },
          () => this.requireBoard().transfer(endpoint, bytes),
        )
      },
      sleepUntil: (time) => this.requestSleep(time),
      yieldBoundary: () => this.requestBoundary(),
      consumeLines: (count) => {
        this.lineBudget -= count
        return this.lineBudget
      },
      timerStart: (id, periodMs, periodic) => {
        this.requireClock().startTimer(id, periodMs, periodic)
      },
      timerStop: (id) => {
        this.requireClock().stopTimer(id)
      },
      takeDueTimer: () => this.requireClock().takeDueTimer(),
      nextTimerDue: () => {
        const due = this.requireClock().nextTimerDue()
        return due === null ? -1 : due
      },
    }
    return createMachineBridge(hooks)
  }

  private endpoint(portId: string): Endpoint {
    return { deviceId: this.requireUnit().boardId, partPath: [], portId }
  }

  private pinEndpoint(gpio: number): Endpoint {
    return this.endpoint(this.options.pinPortId(gpio))
  }

  private requestIo<T>(request: BoardRequest, invoke: () => Promise<T>): Promise<T> {
    if (!this.started || this.disposed || this.execSettled) {
      return Promise.reject(new Error('MicroPython run stopped'))
    }
    const operationId = `mp-op-${(this.operationSeq += 1)}`
    const deferred = createDeferred<T>()
    const pending: IoPending = {
      kind: 'io',
      operationId,
      request,
      resolve: (value) => {
        deferred.resolve(value as T)
      },
      reject: deferred.reject,
      error: undefined,
      failed: false,
    }
    this.pending = pending
    this.notify()
    try {
      const boardPromise = invoke()
      boardPromise.then(
        () => undefined,
        (error: unknown) => {
          if (this.pending === pending) {
            pending.error = error
            pending.failed = true
            this.notify()
          }
        },
      )
    } catch (error) {
      pending.error = error
      pending.failed = true
      this.notify()
    }
    return deferred.promise
  }

  private requestSleep(time: number): Promise<void> {
    if (!this.started || this.disposed || this.execSettled) {
      return Promise.reject(new Error('MicroPython run stopped'))
    }
    if (time <= this.requireClock().now() + TIME_EPSILON) {
      return Promise.resolve()
    }
    const deferred = createDeferred<void>()
    const pending: SleepPending = {
      kind: 'sleep',
      wakeAt: time,
      resolve: deferred.resolve,
      reject: deferred.reject,
      error: undefined,
      failed: false,
    }
    this.pending = pending
    this.notify()
    try {
      const boardPromise = this.requireBoard().sleepUntil(time)
      boardPromise.then(
        () => undefined,
        (error: unknown) => {
          if (this.pending === pending) {
            pending.error = error
            pending.failed = true
            this.notify()
          }
        },
      )
    } catch (error) {
      pending.error = error
      pending.failed = true
      this.notify()
    }
    return deferred.promise
  }

  private requestBoundary(): Promise<void> {
    if (!this.started || this.disposed || this.execSettled) {
      return Promise.reject(new Error('MicroPython run stopped'))
    }
    const deferred = createDeferred<void>()
    const pending: BoundaryPending = {
      kind: 'boundary',
      resolve: deferred.resolve,
      reject: deferred.reject,
      error: undefined,
      failed: false,
    }
    this.pending = pending
    this.notify()
    return deferred.promise
  }

  private notify(): void {
    const wake = this.wake
    if (wake !== null) {
      this.wake = null
      wake()
    }
  }

  private launchProgram(): void {
    this.execStarted = true
    const generation = this.generation
    let execution: Promise<unknown>
    try {
      execution = this.requireRuntime().runPythonAsync(PROGRAM_RUNNER_PY)
    } catch (error) {
      this.applyExecutionOutcome(generation, error, true)
      return
    }
    execution.then(
      () => {
        this.applyExecutionOutcome(generation, undefined, false)
      },
      (error: unknown) => {
        if (isSystemExit(error)) {
          this.applyExecutionOutcome(generation, undefined, false)
        } else {
          this.applyExecutionOutcome(generation, error, true)
        }
      },
    )
  }

  private applyExecutionOutcome(generation: number, error: unknown, failed: boolean): void {
    if (generation !== this.generation || this.execSettled) {
      return
    }
    this.execSettled = true
    if (failed) {
      const unit = this.requireUnit()
      const failure = parseRuntimeFailure(error, unit.userFiles)
      this.execFault = createDiagnostic(
        this.nextDiagnosticId(DIAGNOSTIC_PREFIX[failure.kind]),
        failure,
        this.options.editSeq,
      )
    } else {
      this.execFault = null
    }
    this.notify()
  }

  private resolveIoReply(
    pending: IoPending,
    value: number | number[] | null,
  ): string | null {
    if (pending.request.kind === 'read') {
      if (value === null) {
        pending.reject(
          new Error(`peripheral error: no value for read on port "${pending.request.endpoint.portId}"`),
        )
        return null
      }
      if (typeof value !== 'number') {
        return `Invalid reply for read on port "${pending.request.endpoint.portId}"`
      }
      pending.resolve(value)
      return null
    }
    if (pending.request.kind === 'transfer') {
      if (value === null) {
        pending.reject(
          new Error(
            `peripheral error: no bytes for transfer on port "${pending.request.endpoint.portId}"`,
          ),
        )
        return null
      }
      if (!Array.isArray(value)) {
        return `Invalid reply for transfer on port "${pending.request.endpoint.portId}"`
      }
      pending.resolve(value)
      return null
    }
    pending.resolve(value)
    return null
  }

  private failPending(slice: ProgramSlice, pending: PendingOperation): SliceResult {
    this.pending = null
    const detail = errorSummary(pending.error)
    const message = /^peripheral error/i.test(detail)
      ? `Peripheral error${detail.slice('peripheral error'.length)}`
      : `Peripheral error: ${detail}`
    const failure: ParsedFailure = { kind: 'peripheral', message }
    const endpoint = pending.kind === 'io' ? pending.request.endpoint : undefined
    const diagnostic = createDiagnostic(
      this.nextDiagnosticId('mp-peripheral'),
      failure,
      this.options.editSeq,
      endpoint,
    )
    this.execSettled = true
    this.execFault = diagnostic
    pending.reject(pending.error)
    return this.faultResult(slice, diagnostic)
  }

  private async awaitOutcome(slice: ProgramSlice, generation: number): Promise<SliceResult> {
    for (;;) {
      await Promise.resolve()
      if (generation !== this.generation) {
        throw new Error('MicroPython run stopped')
      }
      if (this.pending !== null) {
        if (this.pending.failed) {
          return this.failPending(slice, this.pending)
        }
        return this.resultForPending(slice, this.pending)
      }
      if (this.execSettled) {
        return this.completedResult(slice)
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve
      })
    }
  }

  private resultForPending(slice: ProgramSlice, pending: PendingOperation): SliceResult {
    const common = {
      runId: slice.runId,
      boardId: slice.boardId,
      time: this.requireClock().now(),
    }
    if (pending.kind === 'io') {
      return {
        ...common,
        reason: 'io',
        operationId: pending.operationId,
        request: pending.request,
      }
    }
    if (pending.kind === 'sleep') {
      return { ...common, reason: 'sleep', wakeAt: pending.wakeAt }
    }
    return { ...common, reason: 'boundary' }
  }

  private completedResult(slice: ProgramSlice): SliceResult {
    if (this.execFault !== null) {
      return this.faultResult(slice, this.execFault)
    }
    return {
      runId: slice.runId,
      boardId: slice.boardId,
      time: this.requireClock().now(),
      reason: 'complete',
    }
  }

  private faultResult(slice: ProgramSlice, diagnostic: Diagnostic): SliceResult {
    return {
      runId: slice.runId,
      boardId: slice.boardId,
      time: this.requireClock().now(),
      reason: 'fault',
      diagnostic,
    }
  }

  private stopInternal(): void {
    this.generation += 1
    this.started = false
    this.execStarted = false
    this.execSettled = false
    this.execFault = null
    const pending = this.pending
    this.pending = null
    if (pending !== null) {
      pending.reject(new Error('MicroPython run stopped'))
    }
    this.clock?.clearTimers()
    this.runtime = null
    this.unit = null
    this.board = null
    this.clock = null
    this.notify()
  }

  private requireClock(): SimClock {
    if (this.clock === null) {
      throw new Error('MicroPythonAdapter has no active clock')
    }
    return this.clock
  }

  private requireBoard(): BoardIO {
    if (this.board === null) {
      throw new Error('MicroPythonAdapter has no active board')
    }
    return this.board
  }

  private requireUnit(): MicroPythonUnit {
    if (this.unit === null) {
      throw new Error('MicroPythonAdapter has no prepared unit')
    }
    return this.unit
  }

  private requireRuntime(): MicroPythonRuntime {
    if (this.runtime === null) {
      throw new Error('MicroPythonAdapter runtime is not initialized')
    }
    return this.runtime
  }
}
