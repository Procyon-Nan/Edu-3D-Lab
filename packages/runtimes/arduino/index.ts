import type { AssetEntry, BoardProgram, ProgramSlice, SliceResult } from '@edu/contracts'
import { RuntimeProtocolError, type BoardIO, type RuntimeAdapter } from '../src/protocol'
import {
  clearArduinoCompilerCache,
  compileArduinoProgram,
  preloadArduinoCompiler,
  type ArduinoCompilerOptions,
  type ArduinoUnit,
} from './compiler'
import { createArduinoExecution, type ArduinoExecution, type ArduinoExecutionOptions } from './machine'
import type { ArduinoBus } from './imports'

export type {
  ArduinoCompilerOptions,
  ArduinoLibraryVersion,
  ArduinoOptimization,
  ArduinoUnit,
} from './compiler'
export type { RuntimeResources } from '../src/protocol'
export type {
  ArduinoDiagnostic,
  ArduinoDiagnosticCategory,
  ArduinoDiagnosticSeverity,
} from './diagnostics'
export { formatArduinoDiagnostic } from './diagnostics'
export type { ArduinoBus } from './imports'

export interface ArduinoAdapterOptions extends ArduinoCompilerOptions {
  readonly sliceBudgetMs?: number
  readonly pinPortId?: (pin: number) => string
  readonly serialPortId?: (port: number) => string
  readonly busPortId?: (bus: ArduinoBus, id: number) => string
  /** 产生程序诊断时写入 Diagnostic.source 的当前源码编辑序号。 */
  readonly editSeq?: number
  /** 接收串口与标准输出/错误文本；缺省时串口写回落到 BoardIO.transfer。 */
  readonly onOutput?: (text: string, stream: 'stdout' | 'stderr') => void
}

export interface ArduinoToolchainInfo {
  readonly toolchainVersion: string
}

const DEFAULT_SLICE_BUDGET_MS = 8

export class ArduinoAdapter implements RuntimeAdapter<ArduinoUnit> {
  private readonly compilerOptions: ArduinoCompilerOptions
  private readonly executionOptions: ArduinoExecutionOptions
  private readonly editSeq: number
  private execution: ArduinoExecution | null = null

  constructor(options: ArduinoAdapterOptions) {
    const sliceBudgetMs = options.sliceBudgetMs ?? DEFAULT_SLICE_BUDGET_MS
    if (!Number.isFinite(sliceBudgetMs) || sliceBudgetMs <= 0) {
      throw new RangeError('Arduino sliceBudgetMs 必须是正数')
    }
    this.editSeq = options.editSeq ?? 0
    this.compilerOptions = {
      toolchainBaseUrl: options.toolchainBaseUrl,
      ...(options.cppStandard !== undefined ? { cppStandard: options.cppStandard } : {}),
      ...(options.optimization !== undefined ? { optimization: options.optimization } : {}),
    }
    this.executionOptions = {
      sliceBudgetMs,
      pinPortId: options.pinPortId ?? ((pin: number) => `IO${pin}`),
      serialPortId: options.serialPortId ?? ((port: number) => `serial${port}`),
      busPortId: options.busPortId ?? ((bus: ArduinoBus, id: number) => `${bus}${id}`),
      onOutput: options.onOutput,
    }
  }

  async prepare(source: BoardProgram, resources: AssetEntry[]): Promise<ArduinoUnit> {
    return compileArduinoProgram(source, resources, this.compilerOptions, this.editSeq)
  }

  async start(unit: ArduinoUnit, board: BoardIO): Promise<void> {
    this.stop()
    this.execution = createArduinoExecution(unit, board, this.executionOptions)
  }

  async runSlice(slice: ProgramSlice): Promise<SliceResult> {
    if (this.execution === null) {
      throw new RuntimeProtocolError('Arduino 适配器尚未启动程序')
    }
    return this.execution.runSlice(slice)
  }

  stop(): void {
    if (this.execution !== null) {
      this.execution.stop()
      this.execution = null
    }
  }

  dispose(): void {
    this.stop()
  }
}

export function createArduinoAdapter(options: ArduinoAdapterOptions): ArduinoAdapter {
  return new ArduinoAdapter(options)
}

export async function preloadArduinoToolchain(
  options: ArduinoCompilerOptions,
): Promise<ArduinoToolchainInfo> {
  return preloadArduinoCompiler(options)
}

export { clearArduinoCompilerCache }
