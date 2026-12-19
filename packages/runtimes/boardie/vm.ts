import type {
  BoardieBus,
  BoardieReadMode,
  BoardieVmRequest,
  BoardieWriteMode,
} from './io'

export type { BoardieVmRequest } from './io'

export const BOARDIE_DEFAULT_RUNTIME_URL = new URL('./assets/boardie-runtime.mjs', import.meta.url)
export const BOARDIE_DEFAULT_WASM_URL = new URL('./assets/boardie-runtime.wasm', import.meta.url)

export interface BoardieVmFault {
  readonly code: number
  readonly taskChunk: number
  readonly chunk: number
  readonly location: number
}

export type BoardieStepOutcome = 'boundary' | 'io' | 'sleep' | 'complete' | 'fault'

export interface BoardieVmOptions {
  readonly runtimeUrl?: URL | string
  /** WASM 地址；未直接提供 wasmBinary 时由 Emscripten 按此地址加载。 */
  readonly wasmUrl?: URL | string
  /** 直接提供 WASM 字节，用于宿主预取后注入或离线验证。 */
  readonly wasmBinary?: Uint8Array
  /** 接收程序 say/log/调试输出与 Emscripten 标准错误。 */
  readonly onOutput?: (text: string, stream: 'stdout' | 'stderr') => void
}

interface BoardieWasmModule {
  readonly HEAPU8: Uint8Array
  _malloc(size: number): number
  _free(pointer: number): void
  _boardieInit(): void
  _boardieResetProgram(): void
  _boardieLoadChunk(
    chunkIndex: number,
    chunkType: number,
    bytesPointer: number,
    byteCount: number,
  ): number
  _boardieStart(): void
  _boardieStop(): void
  _boardieDeliverReply(value: number): void
  _boardieStep(budget: number): number
  _boardieGetNextWakeSeconds(): number
  _boardieHostSetClock(nowSeconds: number, untilSeconds: number): void
  _boardieHostRequestKind(): number
  _boardieHostRequestPin(): number
  _boardieHostRequestMode(): number
  _boardieHostRequestValue(): number
  _boardieHostRequestBus(): number
  _boardieHostRequestTransferData(): number
  _boardieHostRequestTransferCount(): number
  _boardieHostTransferReplyBuffer(count: number): number
  _boardieHostDeliverTransferReply(count: number): void
  _boardieHostFaultCode(): number
  _boardieHostFaultTaskChunk(): number
  _boardieHostFaultChunk(): number
  _boardieHostFaultLocation(): number
}

interface BoardieModuleFactoryOptions {
  readonly wasmBinary?: Uint8Array
  readonly locateFile?: (path: string) => string
  readonly boardieOutput?: (text: string, stream: 'stdout' | 'stderr') => void
  readonly print?: (text: string) => void
  readonly printErr?: (text: string) => void
}

type BoardieModuleFactory = (options: BoardieModuleFactoryOptions) => Promise<BoardieWasmModule>

export interface BoardieChunkData {
  readonly id: number
  readonly type: number
  readonly bytes: readonly number[]
}

const runtimeFactories = new Map<string, Promise<BoardieModuleFactory>>()
const wasmBinaries = new Map<string, Promise<Uint8Array>>()

function readModeFromCode(code: number): BoardieReadMode {
  switch (code) {
    case 0:
      return 'digital'
    case 1:
      return 'analog'
    default:
      throw new Error(`未知的 Boardie 读取模式：${code}`)
  }
}

function writeModeFromCode(code: number): BoardieWriteMode {
  switch (code) {
    case 0:
      return 'digital'
    case 1:
      return 'pwm'
    case 2:
      return 'servo'
    default:
      throw new Error(`未知的 Boardie 写入模式：${code}`)
  }
}

function busFromCode(code: number): BoardieBus {
  switch (code) {
    case 0:
      return 'i2c'
    case 1:
      return 'spi'
    default:
      throw new Error(`未知的 Boardie 总线类型：${code}`)
  }
}

export function loadBoardieRuntimeFactory(
  url: URL | string = BOARDIE_DEFAULT_RUNTIME_URL,
): Promise<BoardieModuleFactory> {
  const key = String(url)
  let pending = runtimeFactories.get(key)
  if (pending === undefined) {
    pending = import(/* @vite-ignore */ key).then(
      (loaded: unknown) => {
        const factory = (loaded as { default?: unknown }).default
        if (typeof factory !== 'function') {
          throw new Error(`Boardie 运行时模块没有导出默认工厂：${key}`)
        }
        return factory as BoardieModuleFactory
      },
      (error: unknown) => {
        runtimeFactories.delete(key)
        throw error
      },
    )
    runtimeFactories.set(key, pending)
  }
  return pending
}

export function loadBoardieWasmBinary(
  url: URL | string = BOARDIE_DEFAULT_WASM_URL,
): Promise<Uint8Array> {
  const key = String(url)
  let pending = wasmBinaries.get(key)
  if (pending === undefined) {
    pending = fetch(key).then(
      async (response) => {
        if (!response.ok) {
          throw new Error(`无法加载 Boardie WASM（${response.status}）：${key}`)
        }
        return new Uint8Array(await response.arrayBuffer())
      },
      (error: unknown) => {
        wasmBinaries.delete(key)
        throw error
      },
    )
    wasmBinaries.set(key, pending)
  }
  return pending
}

export async function createBoardieVm(options: BoardieVmOptions = {}): Promise<BoardieVm> {
  const factory = await loadBoardieRuntimeFactory(options.runtimeUrl ?? BOARDIE_DEFAULT_RUNTIME_URL)
  const wasmUrl = String(options.wasmUrl ?? BOARDIE_DEFAULT_WASM_URL)
  let binary = options.wasmBinary
  if (binary === undefined) {
    const cached = wasmBinaries.get(wasmUrl)
    if (cached !== undefined) {
      binary = await cached
    }
  }
  const output = options.onOutput
  const factoryOptions: BoardieModuleFactoryOptions = {
    locateFile: (path: string) => (path === 'boardie-runtime.wasm' ? wasmUrl : path),
    ...(binary !== undefined ? { wasmBinary: binary } : {}),
    ...(output === undefined
      ? {}
      : {
          boardieOutput: output,
          print: (text: string) => {
            output(text, 'stdout')
          },
          printErr: (text: string) => {
            output(text, 'stderr')
          },
        }),
  }
  const module = await factory(factoryOptions)
  module._boardieInit()
  return new BoardieVm(module)
}

/**
 * 管理 Worker 内单个 Boardie WASM 虚拟机实例。
 * 时钟由宿主切片传入；引脚与总线 I/O 由解释器挂起任务后经 C 桥接返回，
 * 不含墙钟计时器或浏览器 UI 状态。
 */
export class BoardieVm {
  constructor(private readonly module: BoardieWasmModule) {}

  setClock(nowSeconds: number, untilSeconds: number): void {
    this.module._boardieHostSetClock(nowSeconds, untilSeconds)
  }

  resetProgram(): void {
    this.module._boardieResetProgram()
  }

  loadChunks(chunks: readonly BoardieChunkData[]): void {
    for (const chunk of chunks) {
      if (chunk.bytes.length === 0 || chunk.bytes.length % 4 !== 0) {
        throw new Error(`Boardie 代码块 ${chunk.id} 的字节数必须是 4 的正倍数`)
      }
      const pointer = this.module._malloc(chunk.bytes.length)
      if (pointer === 0) {
        throw new Error(`Boardie 虚拟机内存不足，无法加载代码块 ${chunk.id}`)
      }
      try {
        this.module.HEAPU8.set(chunk.bytes, pointer)
        const loaded = this.module._boardieLoadChunk(
          chunk.id,
          chunk.type,
          pointer,
          chunk.bytes.length,
        )
        if (loaded !== 1) {
          throw new Error(`Boardie 虚拟机拒绝代码块 ${chunk.id}`)
        }
      } finally {
        this.module._free(pointer)
      }
    }
  }

  start(): void {
    this.module._boardieStart()
  }

  stop(): void {
    this.module._boardieStop()
  }

  deliverReply(value: number): void {
    this.module._boardieDeliverReply(value)
  }

  deliverTransferReply(bytes: readonly number[]): void {
    const count = bytes.length
    if (count > 0) {
      const pointer = this.module._boardieHostTransferReplyBuffer(count)
      if (pointer === 0) {
        throw new Error('Boardie 虚拟机内存不足，无法写入总线应答')
      }
      this.module.HEAPU8.set(bytes, pointer)
    }
    this.module._boardieHostDeliverTransferReply(count)
  }

  step(budget: number): BoardieStepOutcome {
    const outcome = this.module._boardieStep(budget)
    switch (outcome) {
      case 0:
        return 'boundary'
      case 1:
        return 'io'
      case 2:
        return 'sleep'
      case 3:
        return 'complete'
      case 4:
        return 'fault'
      default:
        throw new Error(`未知的 Boardie 步骤结果：${outcome}`)
    }
  }

  nextWakeSeconds(): number {
    return this.module._boardieGetNextWakeSeconds()
  }

  takeRequest(): BoardieVmRequest {
    const kindCode = this.module._boardieHostRequestKind()
    switch (kindCode) {
      case 1:
        return {
          kind: 'read',
          pin: this.module._boardieHostRequestPin(),
          mode: readModeFromCode(this.module._boardieHostRequestMode()),
        }
      case 2:
        return {
          kind: 'write',
          pin: this.module._boardieHostRequestPin(),
          mode: writeModeFromCode(this.module._boardieHostRequestMode()),
          value: this.module._boardieHostRequestValue(),
        }
      case 3: {
        const count = this.module._boardieHostRequestTransferCount()
        if (!Number.isInteger(count) || count < 0) {
          throw new Error(`Boardie 虚拟机返回无效的传输字节数：${count}`)
        }
        const pointer = this.module._boardieHostRequestTransferData()
        if (count > 0 && pointer === 0) {
          throw new Error('Boardie 虚拟机没有提供传输字节缓冲区')
        }
        const bytes =
          count === 0 ? [] : Array.from(this.module.HEAPU8.subarray(pointer, pointer + count))
        return {
          kind: 'transfer',
          bus: busFromCode(this.module._boardieHostRequestBus()),
          bytes,
        }
      }
      default:
        throw new Error(`Boardie 虚拟机没有待处理的宿主请求：${kindCode}`)
    }
  }

  takeFault(): BoardieVmFault {
    return {
      code: this.module._boardieHostFaultCode(),
      taskChunk: this.module._boardieHostFaultTaskChunk(),
      chunk: this.module._boardieHostFaultChunk(),
      location: this.module._boardieHostFaultLocation() >>> 0,
    }
  }
}
