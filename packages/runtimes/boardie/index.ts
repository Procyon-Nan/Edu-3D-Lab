import type {
  AssetEntry,
  BoardProgram,
  ProgramSlice,
  SliceResult,
} from '@edu/contracts'
import {
  RuntimeProtocolError,
  type BoardIO,
  type RuntimeAdapter,
  type RuntimeResources,
} from '../src/protocol'
import {
  BOARDIE_DEFAULT_COMPILER_URL,
  boardieErrorText,
  compileBoardieProgram,
  createBoardieFaultDiagnostic,
  createBoardiePrepareDiagnostic,
  decodeBoardieUbp,
  locateBoardieSite,
  loadBoardieCompiler,
  type BoardieChunk,
  type BoardieCompileIssue,
  type BoardieCompileOptions,
  type BoardieCompileOutcome,
  type BoardieCompilerModule,
  type BoardieCompilerOutcome,
  type BoardieFaultSite,
  type BoardieFunctionInfo,
  type BoardieSourceRange,
  type BoardieUnit,
} from './compile'
import {
  BOARDIE_ANALOG_MAX,
  BOARDIE_PWM_HZ,
  BOARDIE_SERVO_HZ,
  BOARDIE_SERVO_MAX_US,
  BOARDIE_SERVO_PERIOD_US,
  boardieAnalogReplyToVm,
  boardieBusEndpoint,
  boardieBusPortId,
  boardiePinEndpoint,
  boardiePinPortId,
  boardiePinRequestToBoardRequest,
  boardieTransferRequestToBoardRequest,
  boardieVmRequestToBoardRequest,
  type BoardieBus,
  type BoardiePinBoardRequest,
  type BoardiePinRequest,
  type BoardieReadMode,
  type BoardieTransferBoardRequest,
  type BoardieTransferRequest,
  type BoardieWriteMode,
} from './io'
import {
  BOARDIE_DEFAULT_RUNTIME_URL,
  BOARDIE_DEFAULT_WASM_URL,
  BoardieVm,
  createBoardieVm,
  loadBoardieRuntimeFactory,
  loadBoardieWasmBinary,
  type BoardieChunkData,
  type BoardieStepOutcome,
  type BoardieVmFault,
  type BoardieVmOptions,
  type BoardieVmRequest,
} from './vm'

const DEFAULT_SLICE_BUDGET = 50000

export interface BoardieResourceOptions {
  readonly compilerUrl?: URL | string
  readonly runtimeUrl?: URL | string
  readonly wasmUrl?: URL | string
  /** 跳过网络读取，直接使用已预取的 WASM 字节。 */
  readonly wasmBinary?: Uint8Array
}

export interface BoardieAdapterOptions extends BoardieResourceOptions {
  /** 每次 runSlice 允许执行的虚拟机指令预算，用于无延时循环及时让出。 */
  readonly sliceBudget?: number
  /** 将 MicroBlocks 引脚号映射为设备端口 ID，默认 IO<pin>。 */
  readonly pinPortId?: (pin: number) => string
  /** 程序诊断的本地源码编辑序号，写入 Diagnostic.source.editSeq，默认 0。 */
  readonly editSeq?: number
  /** 捕获 say/log/串口调试输出与虚拟机标准错误；每条输出以换行结束。 */
  readonly onOutput?: (text: string, stream: 'stdout' | 'stderr') => void
}

interface ResolvedBoardieOptions {
  readonly compilerUrl: URL | string
  readonly runtimeUrl: URL | string
  readonly wasmUrl: URL | string
  readonly wasmBinary: Uint8Array | undefined
  readonly sliceBudget: number
  readonly pinPortId: (pin: number) => string
  readonly editSeq: number
  readonly onOutput: ((text: string, stream: 'stdout' | 'stderr') => void) | undefined
}

function resolveOptions(options: BoardieAdapterOptions): ResolvedBoardieOptions {
  return {
    compilerUrl: options.compilerUrl ?? BOARDIE_DEFAULT_COMPILER_URL,
    runtimeUrl: options.runtimeUrl ?? BOARDIE_DEFAULT_RUNTIME_URL,
    wasmUrl: options.wasmUrl ?? BOARDIE_DEFAULT_WASM_URL,
    wasmBinary: options.wasmBinary,
    sliceBudget: options.sliceBudget ?? DEFAULT_SLICE_BUDGET,
    pinPortId: options.pinPortId ?? boardiePinPortId,
    editSeq: options.editSeq ?? 0,
    onOutput: options.onOutput,
  }
}

/** 宿主报告的 blocks 语言运行资源是否已就绪。 */
export function boardieResourcesReady(resources: RuntimeResources): boolean {
  return resources.ready('blocks')
}

/**
 * 预取官方编译器、Emscripten 胶水与 Boardie WASM；离线运行前由工作台调用。
 * 同一资源地址在页面内只加载一次。
 */
export async function preloadBoardieResources(
  options: BoardieResourceOptions = {},
): Promise<void> {
  const compiler = loadBoardieCompiler(options.compilerUrl ?? BOARDIE_DEFAULT_COMPILER_URL)
  const runtime = loadBoardieRuntimeFactory(options.runtimeUrl ?? BOARDIE_DEFAULT_RUNTIME_URL)
  const wasm =
    options.wasmBinary !== undefined
      ? Promise.resolve(options.wasmBinary)
      : loadBoardieWasmBinary(options.wasmUrl ?? BOARDIE_DEFAULT_WASM_URL)
  await Promise.all([compiler, runtime, wasm])
}

/**
 * MicroBlocks Boardie 积木程序适配器。
 * 运行在独立程序 Worker 中，prepare 在 Worker 内调用官方编译器生成字节块，
 * 每个适配器拥有自己的 WASM 虚拟机实例，I/O 与休眠由仿真时钟和 BoardIO 驱动。
 */
export class BoardieAdapter implements RuntimeAdapter<BoardieUnit> {
  private readonly options: ResolvedBoardieOptions
  private vm: BoardieVm | null = null
  private unit: BoardieUnit | null = null
  private board: BoardIO | null = null
  private started = false
  private disposed = false
  private runId: string | null = null
  private activeBoardId: string | null = null
  private operationSeq = 0
  private awaitingReply = false
  private pendingOperationId: string | null = null
  private pendingRequest: BoardieVmRequest | null = null

  constructor(options: BoardieAdapterOptions = {}) {
    this.options = resolveOptions(options)
  }

  async prepare(source: BoardProgram, _resources: AssetEntry[]): Promise<BoardieUnit> {
    if (this.disposed) {
      throw createBoardiePrepareDiagnostic(
        source.boardId,
        'BoardieAdapter 已释放',
        undefined,
        this.options.editSeq,
      )
    }
    const compileOptions: BoardieCompileOptions = { compilerUrl: this.options.compilerUrl }
    let outcome: BoardieCompileOutcome
    try {
      outcome = await compileBoardieProgram(source, compileOptions)
    } catch (error) {
      throw createBoardiePrepareDiagnostic(
        source.boardId,
        `无法加载 MicroBlocks 编译器：${errorText(error)}`,
        undefined,
        this.options.editSeq,
      )
    }
    if (!outcome.ok) {
      throw this.compileDiagnostic(source.boardId, outcome.diagnostics)
    }
    try {
      await this.ensureVm()
    } catch (error) {
      throw createBoardiePrepareDiagnostic(
        source.boardId,
        `无法加载 Boardie 虚拟机：${errorText(error)}`,
        undefined,
        this.options.editSeq,
      )
    }
    if (this.disposed) {
      throw createBoardiePrepareDiagnostic(
        source.boardId,
        'BoardieAdapter 已释放',
        undefined,
        this.options.editSeq,
      )
    }
    return outcome.unit
  }

  async start(unit: BoardieUnit, board: BoardIO): Promise<void> {
    if (this.disposed) {
      throw new RuntimeProtocolError('BoardieAdapter 已释放')
    }
    if (this.vm === null) {
      throw new RuntimeProtocolError('Boardie 程序尚未准备')
    }
    this.stop()
    this.vm.resetProgram()
    this.vm.loadChunks(unit.chunks)
    this.vm.start()
    this.unit = unit
    this.board = board
    this.started = true
  }

  async runSlice(slice: ProgramSlice): Promise<SliceResult> {
    const vm = this.vm
    const board = this.board
    const unit = this.unit
    if (!this.started || vm === null || board === null || unit === null) {
      throw new RuntimeProtocolError('Boardie 运行尚未启动')
    }
    if (this.runId === null) {
      this.runId = slice.runId
      this.activeBoardId = slice.boardId
    } else if (slice.runId !== this.runId || slice.boardId !== this.activeBoardId) {
      throw new RuntimeProtocolError(
        `Boardie 运行标识不匹配：当前 ${this.runId}/${this.activeBoardId}，收到 ${slice.runId}/${slice.boardId}`,
      )
    }
    if (slice.boardId !== unit.boardId) {
      throw new RuntimeProtocolError(
        `Boardie 程序属于板 ${unit.boardId}，不能绑定到板 ${slice.boardId}`,
      )
    }

    if (this.awaitingReply) {
      if (slice.reply === undefined) {
        throw new RuntimeProtocolError('缺少待恢复的 BoardIO 应答')
      }
      if (slice.reply.operationId !== this.pendingOperationId) {
        throw new RuntimeProtocolError(
          `BoardIO 应答操作标识不匹配：等待 ${this.pendingOperationId ?? '空'}，收到 ${slice.reply.operationId}`,
        )
      }
      const replyValue = slice.reply.value
      const pending = this.pendingRequest
      if (pending === null) {
        throw new RuntimeProtocolError('BoardIO 应答缺少对应的待处理请求')
      }
      switch (pending.kind) {
        case 'read': {
          if (typeof replyValue !== 'number' || !Number.isFinite(replyValue)) {
            throw new RuntimeProtocolError('BoardIO read 应答必须是有限数值')
          }
          const vmReply =
            pending.mode === 'analog' ? boardieAnalogReplyToVm(replyValue) : replyValue
          vm.deliverReply(vmReply)
          break
        }
        case 'transfer': {
          if (
            !Array.isArray(replyValue) ||
            !replyValue.every(
              (byte: unknown) => typeof byte === 'number' && Number.isFinite(byte),
            )
          ) {
            throw new RuntimeProtocolError('BoardIO transfer 应答必须是有限数值数组')
          }
          vm.deliverTransferReply(replyValue)
          break
        }
        case 'write':
          vm.deliverReply(0)
          break
      }
      this.awaitingReply = false
      this.pendingOperationId = null
      this.pendingRequest = null
    } else if (slice.reply !== undefined) {
      throw new RuntimeProtocolError('当前没有待恢复的 BoardIO 调用')
    }

    vm.setClock(slice.from, slice.until)
    const outcome: BoardieStepOutcome = vm.step(this.options.sliceBudget)
    const common = { runId: slice.runId, boardId: slice.boardId, time: slice.from }

    switch (outcome) {
      case 'io': {
        const vmRequest: BoardieVmRequest = vm.takeRequest()
        const request = boardieVmRequestToBoardRequest(
          slice.boardId,
          vmRequest,
          this.options.pinPortId,
        )
        switch (request.kind) {
          case 'read':
            void board.read(request.endpoint, request.mode)
            break
          case 'write':
            if (request.pwmHz === undefined) {
              void board.write(request.endpoint, request.value)
            } else {
              void board.write(request.endpoint, request.value, request.pwmHz)
            }
            break
          case 'transfer':
            void board.transfer(request.endpoint, request.bytes)
            break
        }
        const operationId = `boardie:${slice.runId}:${(this.operationSeq += 1)}`
        this.awaitingReply = true
        this.pendingOperationId = operationId
        this.pendingRequest = vmRequest
        return {
          ...common,
          reason: 'io',
          operationId,
          request,
        }
      }
      case 'sleep': {
        const wakeAt = vm.nextWakeSeconds()
        void board.sleepUntil(wakeAt)
        return {
          ...common,
          reason: 'sleep',
          wakeAt,
        }
      }
      case 'complete':
        return { ...common, reason: 'complete' }
      case 'fault': {
        const fault: BoardieVmFault = vm.takeFault()
        const diagnostic = createBoardieFaultDiagnostic(
          slice.runId,
          slice.boardId,
          unit,
          fault,
          this.options.editSeq,
        )
        return { ...common, reason: 'fault', diagnostic }
      }
      case 'boundary':
        return {
          runId: slice.runId,
          boardId: slice.boardId,
          time: slice.until,
          reason: 'boundary',
        }
    }
  }

  stop(): void {
    if (this.vm !== null && this.started) {
      this.vm.stop()
    }
    this.unit = null
    this.board = null
    this.resetRunState()
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.stop()
    this.disposed = true
    this.vm = null
  }

  private async ensureVm(): Promise<BoardieVm> {
    if (this.vm !== null) {
      return this.vm
    }
    const onOutput = this.options.onOutput
    const vmOptions: BoardieVmOptions = {
      runtimeUrl: this.options.runtimeUrl,
      wasmUrl: this.options.wasmUrl,
      ...(this.options.wasmBinary !== undefined
        ? { wasmBinary: this.options.wasmBinary }
        : {}),
      ...(onOutput === undefined
        ? {}
        : {
            onOutput: (text: string, stream: 'stdout' | 'stderr') => {
              onOutput(text.endsWith('\n') ? text : `${text}\n`, stream)
            },
          }),
    }
    this.vm = await createBoardieVm(vmOptions)
    return this.vm
  }

  private resetRunState(): void {
    this.started = false
    this.runId = null
    this.activeBoardId = null
    this.operationSeq = 0
    this.awaitingReply = false
    this.pendingOperationId = null
    this.pendingRequest = null
  }

  private compileDiagnostic(
    boardId: string,
    issues: readonly BoardieCompileIssue[],
  ): ReturnType<typeof createBoardiePrepareDiagnostic> {
    const first = issues[0]
    const message =
      issues.length === 0
        ? '积木工程编译失败'
        : issues.map((issue) => issue.message).join('；')
    return createBoardiePrepareDiagnostic(
      boardId,
      message,
      first?.line,
      this.options.editSeq,
    )
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export {
  BOARDIE_DEFAULT_COMPILER_URL,
  BOARDIE_DEFAULT_RUNTIME_URL,
  BOARDIE_DEFAULT_WASM_URL,
  BOARDIE_ANALOG_MAX,
  BOARDIE_PWM_HZ,
  BOARDIE_SERVO_HZ,
  BOARDIE_SERVO_MAX_US,
  BOARDIE_SERVO_PERIOD_US,
  BoardieVm,
  boardieAnalogReplyToVm,
  boardieBusEndpoint,
  boardieBusPortId,
  boardieErrorText,
  boardiePinEndpoint,
  boardiePinPortId,
  boardiePinRequestToBoardRequest,
  boardieTransferRequestToBoardRequest,
  boardieVmRequestToBoardRequest,
  compileBoardieProgram,
  createBoardieFaultDiagnostic,
  createBoardiePrepareDiagnostic,
  createBoardieVm,
  decodeBoardieUbp,
  loadBoardieCompiler,
  loadBoardieRuntimeFactory,
  loadBoardieWasmBinary,
  locateBoardieSite,
}
export type {
  BoardieBus,
  BoardieChunk,
  BoardieChunkData,
  BoardieCompileIssue,
  BoardieCompileOptions,
  BoardieCompileOutcome,
  BoardieCompilerModule,
  BoardieCompilerOutcome,
  BoardieFaultSite,
  BoardieFunctionInfo,
  BoardiePinBoardRequest,
  BoardiePinRequest,
  BoardieReadMode,
  BoardieSourceRange,
  BoardieStepOutcome,
  BoardieTransferBoardRequest,
  BoardieTransferRequest,
  BoardieUnit,
  BoardieVmFault,
  BoardieVmOptions,
  BoardieVmRequest,
  BoardieWriteMode,
}
