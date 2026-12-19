import type { Diagnostic, ProgramSlice, SliceResult } from '@edu/contracts'
import { RuntimeProtocolError, type BoardIO } from '../src/protocol'
import type { ArduinoUnit } from './compiler'
import {
  ArduinoProgramExit,
  createArduinoImports,
  type ArduinoBus,
  type ArduinoImportBridge,
  type ArduinoWasmExports,
} from './imports'

type PendingSettled =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: unknown }

interface PendingIo {
  readonly kind: 'io'
  readonly request: Extract<SliceResult, { reason: 'io' }>['request']
  readonly done: Promise<void>
  readonly state: { settled: PendingSettled | null }
  operationId: string | null
}

interface PendingSleep {
  readonly kind: 'sleep'
  readonly wakeAt: number
  readonly done: Promise<void>
  readonly state: { settled: PendingSettled | null }
}

interface PendingBoundary {
  readonly kind: 'boundary'
}

type PendingSuspension = PendingIo | PendingSleep | PendingBoundary

export interface ArduinoExecutionOptions {
  readonly sliceBudgetMs: number
  readonly pinPortId: (pin: number) => string
  readonly serialPortId: (port: number) => string
  readonly busPortId: (bus: ArduinoBus, id: number) => string
  readonly onOutput: ((text: string, stream: 'stdout' | 'stderr') => void) | undefined
}

export class ArduinoExecution {
  private readonly unit: ArduinoUnit
  private readonly board: BoardIO
  private readonly options: ArduinoExecutionOptions
  private readonly instance: WebAssembly.Instance
  private readonly exports: ArduinoWasmExports
  private readonly asyncifyData: number
  private pending: PendingSuspension | null = null
  private reply: unknown = undefined
  private operationSequence = 0
  private faultSequence = 0
  private budgetDeadline = 0
  private ctorsDone = false
  private root: 'ctors' | 'run' = 'ctors'
  private cancelled = false

  constructor(unit: ArduinoUnit, board: BoardIO, options: ArduinoExecutionOptions) {
    this.unit = unit
    this.board = board
    this.options = options
    const bridge = this.createBridge()
    const imports = createArduinoImports(bridge)
    this.instance = new WebAssembly.Instance(unit.module, imports)
    this.exports = this.instance.exports as unknown as ArduinoWasmExports
    this.asyncifyData = this.exports.arduino_asyncify_data()
    const stackBase = this.exports.arduino_asyncify_stack()
    const stackSize = this.exports.arduino_asyncify_stack_size()
    const view = new DataView(this.exports.memory.buffer)
    view.setInt32(this.asyncifyData, stackBase, true)
    view.setInt32(this.asyncifyData + 4, stackBase + stackSize, true)
  }

  async runSlice(slice: ProgramSlice): Promise<SliceResult> {
    if (this.cancelled) {
      throw new RuntimeProtocolError('Arduino 执行上下文已停止')
    }
    this.resetBudget()

    if (this.pending !== null) {
      if (this.pending.kind === 'io') {
        if (slice.reply === undefined) {
          throw new RuntimeProtocolError('缺少 Arduino 宿主调用的应答')
        }
        if (this.pending.operationId !== null && slice.reply.operationId !== this.pending.operationId) {
          throw new RuntimeProtocolError(
            `Arduino 宿主调用应答标识不匹配：等待 ${this.pending.operationId}，收到 ${slice.reply.operationId}`,
          )
        }
      } else if (slice.reply !== undefined) {
        throw new RuntimeProtocolError('Arduino 当前宿主调用不接受 I/O 应答')
      }
      const reply = await this.consumePending()
      this.reply = reply
      this.pending = null
      const exports = this.requireExports()
      exports.asyncify_stop_unwind()
      exports.asyncify_start_rewind(this.asyncifyData)
      try {
        this.invokeRoot()
      } catch (error) {
        return this.handleWasmError(error, slice)
      }
      return this.resultAfterInvoke(slice)
    }

    if (slice.reply !== undefined) {
      throw new RuntimeProtocolError('Arduino 当前没有待恢复的宿主调用')
    }

    if (!this.ctorsDone) {
      this.root = 'ctors'
    } else {
      this.root = 'run'
    }
    try {
      this.invokeRoot()
    } catch (error) {
      return this.handleWasmError(error, slice)
    }
    return this.resultAfterInvoke(slice)
  }

  stop(): void {
    this.cancelled = true
    this.pending = null
    this.reply = undefined
  }

  private invokeRoot(): void {
    if (this.root === 'ctors') {
      this.requireExports().__wasm_call_ctors()
      if (this.pending === null) {
        this.ctorsDone = true
        this.root = 'run'
        this.requireExports().arduino_run()
      }
      return
    }
    this.requireExports().arduino_run()
  }

  private async consumePending(): Promise<unknown> {
    const pending = this.pending
    if (pending === null) {
      return undefined
    }
    if (pending.kind === 'boundary') {
      return undefined
    }
    await pending.done
    const settled = pending.state.settled
    if (settled === null) {
      throw new RuntimeProtocolError('BoardIO 异步调用尚未兑现')
    }
    if (!settled.ok) {
      throw settled.error
    }
    return settled.value
  }

  private resultAfterInvoke(slice: ProgramSlice): SliceResult {
    const pending = this.pending
    if (pending === null) {
      return {
        runId: slice.runId,
        boardId: slice.boardId,
        time: slice.from,
        reason: 'complete',
      }
    }
    switch (pending.kind) {
      case 'io': {
        const operationId = `arduino:${this.unit.boardId}:${++this.operationSequence}`
        pending.operationId = operationId
        return {
          runId: slice.runId,
          boardId: slice.boardId,
          time: slice.from,
          reason: 'io',
          operationId,
          request: pending.request,
        }
      }
      case 'sleep':
        return {
          runId: slice.runId,
          boardId: slice.boardId,
          time: slice.from,
          reason: 'sleep',
          wakeAt: pending.wakeAt,
        }
      case 'boundary':
        return {
          runId: slice.runId,
          boardId: slice.boardId,
          time: slice.from,
          reason: 'boundary',
        }
    }
  }

  private handleWasmError(error: unknown, slice: ProgramSlice): SliceResult {
    if (error instanceof ArduinoProgramExit) {
      if (error.code === 0) {
        this.pending = null
        return {
          runId: slice.runId,
          boardId: slice.boardId,
          time: slice.from,
          reason: 'complete',
        }
      }
      return this.faultResult(slice, `Arduino 程序以退出码 ${error.code} 结束`)
    }
    if (error instanceof WebAssembly.RuntimeError) {
      return this.faultResult(slice, `WebAssembly 执行异常：${error.message}`)
    }
    const WasmException = (WebAssembly as unknown as {
      readonly Exception?: new (...args: never[]) => Error
    }).Exception
    if (WasmException !== undefined && error instanceof WasmException) {
      return this.faultResult(slice, `WebAssembly 异常：${error.message}`)
    }
    throw error
  }

  private faultResult(slice: ProgramSlice, message: string): SliceResult {
    this.pending = null
    const diagnostic: Diagnostic = {
      id: `arduino:${this.unit.boardId}:fault:${++this.faultSequence}`,
      domain: 'program',
      message,
      target: { deviceId: this.unit.boardId, partPath: [] },
    }
    return {
      runId: slice.runId,
      boardId: slice.boardId,
      time: slice.from,
      reason: 'fault',
      diagnostic,
    }
  }

  private resetBudget(): void {
    this.budgetDeadline = performance.now() + this.options.sliceBudgetMs
  }

  private requireExports(): ArduinoWasmExports {
    return this.exports
  }

  private createBridge(): ArduinoImportBridge {
    return {
      board: () => this.board,
      wasm: () => this.requireExports(),
      pinEndpoint: (pin: number) => ({
        deviceId: this.unit.boardId,
        partPath: [],
        portId: this.options.pinPortId(pin),
      }),
      busEndpoint: (bus: ArduinoBus, id: number) => ({
        deviceId: this.unit.boardId,
        partPath: [],
        portId: this.options.busPortId(bus, id),
      }),
      serialEndpoint: (port: number) => ({
        deviceId: this.unit.boardId,
        partPath: [],
        portId: this.options.serialPortId(port),
      }),
      emitOutput: (bytes, stream) => {
        const onOutput = this.options.onOutput
        if (onOutput === undefined) {
          return false
        }
        if (bytes.length > 0) {
          const text = new TextDecoder().decode(Uint8Array.from(bytes))
          if (text.length > 0) {
            onOutput(text, stream)
          }
        }
        return true
      },
      budgetExceeded: () => performance.now() >= this.budgetDeadline,
      recordIo: (request, promise) => {
        if (this.pending !== null) {
          throw new RuntimeProtocolError('同一时刻只允许一个待恢复的 Arduino 宿主调用')
        }
        const state: { settled: PendingSettled | null } = { settled: null }
        const done = promise.then(
          (value) => {
            state.settled = { ok: true, value }
          },
          (error: unknown) => {
            state.settled = { ok: false, error }
          },
        )
        this.pending = { kind: 'io', request, done, state, operationId: null }
      },
      recordSleep: (wakeAt, promise) => {
        if (this.pending !== null) {
          throw new RuntimeProtocolError('同一时刻只允许一个待恢复的 Arduino 宿主调用')
        }
        const state: { settled: PendingSettled | null } = { settled: null }
        const done = promise.then(
          () => {
            state.settled = { ok: true, value: undefined }
          },
          (error: unknown) => {
            state.settled = { ok: false, error }
          },
        )
        this.pending = { kind: 'sleep', wakeAt, done, state }
      },
      recordBoundary: () => {
        if (this.pending !== null) {
          throw new RuntimeProtocolError('同一时刻只允许一个待恢复的 Arduino 宿主调用')
        }
        this.pending = { kind: 'boundary' }
      },
      resetBudget: () => {
        this.resetBudget()
      },
      takeReply: () => {
        const value = this.reply
        this.reply = undefined
        return value
      },
    }
  }
}

export function createArduinoExecution(
  unit: ArduinoUnit,
  board: BoardIO,
  options: ArduinoExecutionOptions,
): ArduinoExecution {
  return new ArduinoExecution(unit, board, options)
}
