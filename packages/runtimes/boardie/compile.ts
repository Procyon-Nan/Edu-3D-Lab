import type { BoardProgram, Diagnostic, Id } from '@edu/contracts'

export interface BoardieSourceRange {
  readonly start: number
  readonly count: number
  readonly blockPath: string | null
}

export interface BoardieChunk {
  readonly id: number
  readonly type: number
  readonly key: string
  readonly name: string
  readonly bytes: readonly number[]
  readonly sourceMap: readonly BoardieSourceRange[]
  readonly source: string
}

export interface BoardieFunctionInfo {
  readonly name: string
  readonly chunkId: number
  readonly sourceMap: readonly BoardieSourceRange[]
}

export interface BoardieUnit {
  readonly boardId: Id
  readonly sourceVersion: string
  readonly projectName: string | null
  readonly chunks: readonly BoardieChunk[]
  readonly functions: readonly BoardieFunctionInfo[]
}

export interface BoardieCompileIssue {
  readonly message: string
  readonly line?: number
}

export type BoardieCompileOutcome =
  | { readonly ok: true; readonly unit: BoardieUnit }
  | { readonly ok: false; readonly diagnostics: readonly BoardieCompileIssue[] }

export type BoardieCompilerOutcome =
  | {
      readonly ok: true
      readonly projectName: string | null
      readonly chunks: readonly BoardieChunk[]
      readonly functions: readonly BoardieFunctionInfo[]
    }
  | {
      readonly ok: false
      readonly diagnostics: readonly BoardieCompileIssue[]
    }

export interface BoardieCompilerModule {
  compileBoardieUbp(ubpBase64: string): BoardieCompilerOutcome
  decodeBoardieUbp(ubpBase64: string): string
}

export interface BoardieCompileOptions {
  /** 官方编译器无头模块地址，默认读取包内 assets/boardie-compiler.js。 */
  readonly compilerUrl?: URL | string
}

export interface BoardieFaultSite {
  readonly chunkId: number
  readonly chunkKey: string
  readonly word: number
  readonly blockPath: string | null
  readonly range: BoardieSourceRange | null
}

export const BOARDIE_DEFAULT_COMPILER_URL = new URL('./assets/boardie-compiler.js', import.meta.url)

const compilerModules = new Map<string, Promise<BoardieCompilerModule>>()

export function loadBoardieCompiler(
  url: URL | string = BOARDIE_DEFAULT_COMPILER_URL,
): Promise<BoardieCompilerModule> {
  const key = String(url)
  let pending = compilerModules.get(key)
  if (pending === undefined) {
    pending = import(/* @vite-ignore */ key).then(
      (loaded: unknown) => loaded as BoardieCompilerModule,
      (error: unknown) => {
        compilerModules.delete(key)
        throw error
      },
    )
    compilerModules.set(key, pending)
  }
  return pending
}

/**
 * 使用官方 MicroBlocks 编译器把积木工程编译为 Boardie 可加载的字节块，
 * 并连同积木节点位置映射和源码版本一起交付。
 */
export async function compileBoardieProgram(
  source: BoardProgram,
  options: BoardieCompileOptions = {},
): Promise<BoardieCompileOutcome> {
  if (source.activeLanguage !== 'blocks') {
    return {
      ok: false,
      diagnostics: [{ message: `板 ${source.boardId} 的活动语言不是 blocks` }],
    }
  }
  const program = source.sources.blocks
  if (program === undefined) {
    return {
      ok: false,
      diagnostics: [{ message: `板 ${source.boardId} 缺少积木工程源` }],
    }
  }
  const compiler = await loadBoardieCompiler(options.compilerUrl)
  const raw = compiler.compileBoardieUbp(program.ubp)
  if (!raw.ok) {
    return { ok: false, diagnostics: raw.diagnostics }
  }
  const sourceVersion = await digestText(program.ubp)
  return {
    ok: true,
    unit: {
      boardId: source.boardId,
      sourceVersion,
      projectName: raw.projectName,
      chunks: raw.chunks,
      functions: raw.functions,
    },
  }
}

/** 将项目保存的 Base64 积木工程解码为官方 .ubp 文本，供编辑器导入与往返校验。 */
export async function decodeBoardieUbp(
  ubpBase64: string,
  options: BoardieCompileOptions = {},
): Promise<string> {
  const compiler = await loadBoardieCompiler(options.compilerUrl)
  return compiler.decodeBoardieUbp(ubpBase64)
}

/**
 * 将 Boardie 运行时上报的 32 位故障位置解码为块节点。
 * 位置编码与官方 MB_Connection.errorLocation 一致：高 24 位为 VM 字偏移加 4 字块头，
 * 低 8 位为发生故障的块 ID。
 */
export function locateBoardieSite(
  unit: BoardieUnit,
  location: number,
): BoardieFaultSite | null {
  const where = location >>> 0
  const chunkId = where & 0xff
  const word = ((where >>> 8) & 0xffff) - 5
  if (word < 0) return null
  const chunk = unit.chunks.find((candidate) => candidate.id === chunkId)
  if (chunk === undefined) return null
  const range = chunk.sourceMap.find(
    (candidate) =>
      candidate.count > 0 && word >= candidate.start && word < candidate.start + candidate.count,
  )
  return {
    chunkId,
    chunkKey: chunk.key,
    word,
    blockPath: range?.blockPath ?? null,
    range: range ?? null,
  }
}

const ERROR_TEXT: Readonly<Record<number, string>> = {
  1: '未知错误',
  2: '未知代码块编号',
  10: '对象内存不足',
  11: '需要一个列表',
  12: '需要一个布尔值',
  13: '需要一个整数',
  14: '需要一个字符串',
  15: '这些对象不能比较是否相等',
  16: '列表大小必须是非负整数',
  17: '列表或字符串索引必须是整数',
  18: '列表或字符串索引越界',
  19: '字节数组只能保存 0 到 255 的整数',
  20: '十六进制输入超出范围',
  21: 'I2C 设备地址必须在 0 到 127 之间',
  22: 'I2C 寄存器地址必须在 0 到 255 之间',
  23: 'I2C 数值必须在 0 到 255 之间',
  24: '不能在函数外访问参数',
  25: 'for 循环参数必须是正整数或列表',
  26: '栈空间不足',
  27: '该原语未在当前虚拟机中实现',
  28: '传给原语的参数不足',
  29: '最长等待时间为一小时',
  30: '该板不支持 WiFi',
  31: '不能除以零或对零取模',
  32: '参数索引越界',
  33: '参数超出范围',
  34: '参数个数无效',
  35: 'I2C 传输失败',
  36: '需要一个字节数组',
  37: '串口未打开',
  38: '串口单次写入最多 128 字节',
  39: '需要整数列表',
  40: '需要 0 到 255 之间的值',
  41: '范围增量必须是正整数',
  42: '需要整数或整数列表',
  43: '未连接 WiFi 网络',
  44: '不能转换为整数',
  45: '不能转换为布尔值',
  46: '不能转换为列表',
  47: '不能转换为字节数组',
  48: '未知数据类型',
  49: 'Unicode 值必须在 0 到 0x10FFFF 之间',
  50: '通过蓝牙连接 IDE 时不能使用此功能',
  51: '需要 8 位位图',
  52: '需要颜色调色板',
  53: '编码器未启动，引脚不支持中断',
  54: '脚本过大',
  55: 'UDP 端口未打开',
  56: '连接 IDE 时不能使用此原语',
  57: '引脚保留、只读或在此板上不可用',
}

export function boardieErrorText(code: number): string {
  return ERROR_TEXT[code] ?? `MicroBlocks 运行时错误 ${code}`
}

export function createBoardiePrepareDiagnostic(
  boardId: Id,
  message: string,
  line?: number,
  editSeq?: number,
): Diagnostic {
  const source =
    editSeq === undefined
      ? undefined
      : {
          editSeq,
          file: 'project.ubp',
          ...(line !== undefined ? { line } : {}),
        }
  return {
    id: `boardie:${boardId}:prepare`,
    domain: 'program',
    message,
    target: { deviceId: boardId, partPath: [] },
    ...(source !== undefined ? { source } : {}),
  }
}

export function createBoardieFaultDiagnostic(
  runId: Id,
  boardId: Id,
  unit: BoardieUnit,
  fault: { readonly code: number; readonly chunk: number; readonly location: number },
  editSeq?: number,
): Diagnostic {
  const site = locateBoardieSite(unit, fault.location)
  const where =
    site === null
      ? `块 ${fault.chunk}`
      : `块 ${site.blockPath ?? site.chunkKey}，字偏移 ${site.word}`
  const message = `MicroBlocks 运行错误：${boardieErrorText(fault.code)}（${where}）`
  const locationWord = fault.location >>> 0
  const source =
    editSeq === undefined
      ? undefined
      : {
          editSeq,
          file: 'project.ubp',
          ...(site?.blockPath != null ? { blockId: site.blockPath } : {}),
        }
  return {
    id: `boardie:${runId}:fault:${fault.chunk}:${locationWord}`,
    domain: 'program',
    message,
    target: { deviceId: boardId, partPath: [] },
    ...(source !== undefined ? { source } : {}),
  }
}

async function digestText(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const result = new Uint8Array(digest)
  let hex = ''
  for (let index = 0; index < result.length; index += 1) {
    hex += result[index].toString(16).padStart(2, '0')
  }
  return hex
}
