/**
 * 语言宿主与三种语言适配器共用的运行协议。
 *
 * 跨进程传输类型由 `@edu/contracts` 根入口提供，本文件只定义包内的
 * `BoardIO`、`RuntimeAdapter`、资源就绪视图与运行时错误。
 */
import type {
  AssetEntry,
  BoardProgram,
  Endpoint,
  Language,
  ProgramSlice,
  SliceResult,
} from '@edu/contracts'

export type {
  AssetEntry,
  AssetKind,
  AssetRef,
  BoardProgram,
  BoardRequest,
  Diagnostic,
  Endpoint,
  Id,
  Language,
  ProgramSlice,
  Reading,
  Sample,
  SliceResult,
  Sources,
  Target,
  TextProgram,
} from '@edu/contracts'

/**
 * 宿主提供给适配器的虚拟板异步接口。
 *
 * 适配器在语言代码触发 I/O 或延时时调用对应方法，挂起语言层同步调用，
 * 并由 `runSlice` 返回与本次调用一致的 `SliceResult`：
 * - I/O 结果携带适配器在当前运行内唯一的 `operationId` 与对应请求；
 * - 休眠结果携带与 `sleepUntil` 一致的绝对唤醒时刻；
 * - 每个运行同一时刻只允许一个未完成的宿主调用。
 *
 * 宿主收到匹配的 `ProgramSlice.reply` 或到达唤醒时刻后兑现对应 Promise，
 * 然后再次调用 `runSlice` 恢复执行。运行停止、重启或释放后，旧 Promise
 * 和旧 BoardIO 引用上的调用以 `RuntimeCancelledError` 结束且不再影响新运行。
 */
export interface BoardIO {
  /** 当前仿真时刻（秒）。 */
  now(): number
  read(endpoint: Endpoint, mode: 'digital' | 'analog'): Promise<number>
  write(endpoint: Endpoint, value: number, pwmHz?: number): Promise<void>
  transfer(endpoint: Endpoint, bytes: number[]): Promise<number[]>
  /** 登记绝对仿真唤醒时刻，只能预约未来时刻。 */
  sleepUntil(time: number): Promise<void>
}

/**
 * 语言适配器协议。`prepare` 失败时以 `Diagnostic` 拒绝；
 * `start` 仅初始化独立执行上下文，程序执行从首次 `runSlice` 开始；
 * `runSlice` 在 I/O、休眠、区间边界、结束或异常处交还执行权。
 */
export interface RuntimeAdapter<Unit> {
  prepare(source: BoardProgram, resources: AssetEntry[]): Promise<Unit>
  start(unit: Unit, board: BoardIO): Promise<void>
  runSlice(slice: ProgramSlice): Promise<SliceResult>
  stop(): void
  dispose(): void
}

/** 单种语言预取后的运行资源状态。 */
export interface RuntimeLanguageResources {
  /** 代码工具、库与虚拟机已经全部就绪。 */
  readonly ready: boolean
  /** 本次程序按版本锁定的资源条目。 */
  readonly assets: readonly AssetEntry[]
}

/** 工作台预取运行资源后交给语言宿主查询的视图。 */
export interface RuntimeResources {
  /** 指定语言的代码工具、库与虚拟机是否齐备。 */
  ready(language: Language): boolean
  /** 指定语言本次程序可用的资源条目。 */
  assets(language: Language): readonly AssetEntry[]
}

/** 适配器或宿主违反运行协议时抛出的错误。 */
export class RuntimeProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RuntimeProtocolError'
  }
}

/** 运行已停止、重启或被释放后，旧回调与迟到调用收到的取消错误。 */
export class RuntimeCancelledError extends Error {
  constructor(message = '运行时执行已取消') {
    super(message)
    this.name = 'RuntimeCancelledError'
  }
}
