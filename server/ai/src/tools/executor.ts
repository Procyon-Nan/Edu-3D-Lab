import {
  parseAssetRef,
  parseToolCall,
  type AssetRef,
  type Id,
  type KnowledgeToolName,
  type ToolCall,
  type ToolResult,
} from '@edu/contracts'
import { AiError, validationError } from '../errors'
import type {
  ActorContext,
  AiPorts,
  KnowledgePassage,
  KnowledgeSearchHit,
} from '../types'
import type { TargetContext } from '../context/target'

export class ToolExecutionError extends Error {
  readonly code: string
  readonly field: string | undefined

  constructor(code: string, message: string, field?: string) {
    super(message)
    this.name = 'ToolExecutionError'
    this.code = code
    this.field = field
  }
}

export function isAuthorizationError(error: unknown): error is { status: number; code?: string; message?: string } {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as { status?: unknown; code?: unknown }
  if (candidate.status === 401) return true
  if (candidate.status === 403) return true
  return candidate.code === 'MISSING_ENTITLEMENT'
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}…`
}

function formatPassageTitles(passages: readonly KnowledgePassage[]): string {
  const labels = [...new Set(passages.map((item) => item.title))].slice(0, 3)
  if (labels.length === 0) return ''
  const first = passages[0]
  let sourceText = ''
  if (first.source.kind === 'asset') {
    sourceText = ` @${first.source.ref.assetId}:${first.source.ref.version}`
  } else {
    sourceText = ` @${first.source.courseId}:${first.source.version}#${first.source.chapterId}`
  }
  return `（${labels.join('、')}${sourceText}）`
}

function formatHitTitles(hits: readonly KnowledgeSearchHit[]): string {
  const labels = hits.slice(0, 3).map((hit) => {
    const path = hit.location.headingPath.length > 0 ? `/${hit.location.headingPath.join('/')}` : ''
    const source =
      hit.source.kind === 'course'
        ? ` @${hit.source.courseId}:${hit.source.version}`
        : ` @${hit.source.ref.assetId}:${hit.source.ref.version}`
    return `${hit.title}${path}${source}`
  })
  return labels.length > 0 ? `（${labels.join('；')}）` : ''
}

export interface KnowledgeExecutionResult {
  result: unknown
  outputText: string
  summary: string
}

function invalidInput(message: string, field?: string): ToolExecutionError {
  return new ToolExecutionError('VALIDATION_ERROR', message, field)
}

function parseObjectInput(raw: unknown, fieldPrefix = ''): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw invalidInput('工具参数必须是对象', fieldPrefix === '' ? undefined : fieldPrefix)
  }
  return raw as Record<string, unknown>
}

function rejectUnknownKeys(
  object: Record<string, unknown>,
  allowed: readonly string[],
  fieldPrefix: string,
): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      throw invalidInput(`未知参数: ${key}`, fieldPrefix === '' ? key : `${fieldPrefix}.${key}`)
    }
  }
}

function parseOptionalString(
  value: unknown,
  field: string,
): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length === 0) {
    throw invalidInput(`${field} 必须是非空字符串`, field)
  }
  return value
}

function guideSourceLabel(context: TargetContext): string {
  const source = context.instructionSource
  if (source === null) return '当前实验'
  if (source.kind === 'template') return `模板 ${source.templateId} 修订 ${source.revision}`
  return `发布内容 ${source.assignmentId}`
}

export async function executeKnowledgeTool(
  actor: ActorContext,
  ports: AiPorts,
  context: TargetContext,
  tool: KnowledgeToolName,
  rawInput: unknown,
): Promise<KnowledgeExecutionResult> {
  if (tool === 'device.lookup') {
    const input = parseObjectInput(rawInput)
    rejectUnknownKeys(input, ['ref', 'portId'], '')
    let ref: AssetRef
    try {
      ref = parseAssetRef(input.ref)
    } catch (error) {
      throw invalidInput(error instanceof Error ? error.message : 'ref 无效', 'ref')
    }
    const portId = parseOptionalString(input.portId, 'portId')
    const passages = await ports.catalog.lookupDevice(actor, ref, portId)
    const label = `${ref.assetId}@${ref.version}${portId !== undefined ? ` 引脚 ${portId}` : ''}`
    if (passages.length === 0) {
      return {
        result: { passages: [], message: '未找到匹配资料' },
        outputText: '未找到匹配资料',
        summary: `device.lookup ${label}: 未找到匹配资料`,
      }
    }
    return {
      result: passages,
      outputText: JSON.stringify(passages),
      summary: truncate(
        `device.lookup ${label}: 返回 ${passages.length} 条说明${formatPassageTitles(passages)}`,
        1000,
      ),
    }
  }

  if (tool === 'course.read') {
    const input = parseObjectInput(rawInput)
    rejectUnknownKeys(input, ['source', 'chapterId', 'stepId'], '')
    const source = parseOptionalString(input.source, 'source')
    if (source !== undefined && source !== 'guide' && source !== 'course') {
      throw invalidInput('source 只接受 guide 或 course', 'source')
    }
    const chapterId = parseOptionalString(input.chapterId, 'chapterId')
    const stepId = parseOptionalString(input.stepId, 'stepId')
    const wantsGuide =
      source === 'guide' ||
      (source === undefined && chapterId === undefined && stepId === undefined)
    if (wantsGuide && context.steps.length > 0) {
      const label = guideSourceLabel(context)
      const steps = context.steps.map((text, index) => ({
        stepId: String(index + 1),
        step: index + 1,
        text,
      }))
      const result = {
        title: context.title ?? '实验指导',
        source: context.instructionSource,
        steps,
        citation: `${label} 步骤 1-${steps.length}`,
      }
      return {
        result,
        outputText: JSON.stringify(result),
        summary: truncate(`course.read 实验指导（${label}）: ${steps.length} 步`, 1000),
      }
    }
    if (context.courseSource === null) {
      if (context.steps.length > 0) {
        // 已给出 source=course 但模板没有课程来源
        throw invalidInput('当前实验没有课程来源', 'source')
      }
      return {
        result: { passages: [], message: '未找到匹配资料' },
        outputText: '未找到匹配资料',
        summary: `course.read: 未找到匹配资料`,
      }
    }
    const selectedChapterId = chapterId ?? context.courseSource.chapterId
    const passages = await ports.catalog.readCourse(
      actor,
      context.courseSource.courseId,
      context.courseSource.version,
      selectedChapterId,
      stepId,
    )
    const label = `${context.courseSource.courseId}@${context.courseSource.version} 章节 ${selectedChapterId}${
      stepId !== undefined ? ` 步骤 ${stepId}` : ''
    }`
    if (passages.length === 0) {
      return {
        result: { passages: [], message: '未找到匹配资料' },
        outputText: '未找到匹配资料',
        summary: `course.read ${label}: 未找到匹配资料`,
      }
    }
    return {
      result: passages,
      outputText: JSON.stringify(passages),
      summary: truncate(
        `course.read ${label}: 返回 ${passages.length} 条资料${formatPassageTitles(passages)}`,
        1000,
      ),
    }
  }

  const input = parseObjectInput(rawInput)
  rejectUnknownKeys(input, ['query'], '')
  if (typeof input.query !== 'string' || input.query.trim().length === 0) {
    throw invalidInput('query 必须是非空字符串', 'query')
  }
  const query = input.query.trim()
  const hits: KnowledgeSearchHit[] = await ports.catalog.searchKnowledge(
    actor,
    query,
    context.knowledgeRefs,
  )
  if (hits.length === 0) {
    return {
      result: { hits: [], message: '未找到匹配资料' },
      outputText: '未找到匹配资料',
      summary: `knowledge.search “${query}”: 未找到匹配资料`,
    }
  }
  return {
    result: hits,
    outputText: JSON.stringify(hits),
    summary: truncate(
      `knowledge.search “${query}”: ${hits.length} 条命中${formatHitTitles(hits)}`,
      1000,
    ),
  }
}

export interface BrowserToolCallInput {
  conversationId: Id
  sessionId: Id
  target: ToolCall['target']
  turnId: Id
  callId: Id
  editSeq: number
  tool: ToolCall['tool']
  rawInput: unknown
}

export function normalizeBrowserToolInput(
  tool: ToolCall['tool'],
  rawInput: unknown,
): unknown {
  if (tool !== 'run.control') return rawInput
  if (typeof rawInput === 'object' && rawInput !== null && !Array.isArray(rawInput)) {
    const object = rawInput as Record<string, unknown>
    if ('action' in object) {
      return object.action
    }
  }
  return rawInput
}

export function validateBrowserToolCall(input: BrowserToolCallInput): ToolCall {
  const normalizedInput = normalizeBrowserToolInput(input.tool, input.rawInput)
  const candidate = {
    conversationId: input.conversationId,
    sessionId: input.sessionId,
    target: input.target,
    turnId: input.turnId,
    callId: input.callId,
    editSeq: input.editSeq,
    tool: input.tool,
    input: normalizedInput,
  }
  try {
    return parseToolCall(candidate)
  } catch (error) {
    const field = (error as { field?: string }).field
    const message = error instanceof Error ? error.message : '工具调用参数无效'
    throw new ToolExecutionError('VALIDATION_ERROR', message, field)
  }
}

export function checkBrowserToolPolicy(
  input: {
    tool: ToolCall['tool']
    toolInput: ToolCall['input'] | unknown
    mode: 'guide' | 'operate'
    readOnly: boolean
    lockHardware: boolean
    language: AssignmentLanguage
  },
): void {
  if (
    input.mode !== 'operate' ||
    input.readOnly
  ) {
    if (
      input.tool === 'design.edit' ||
      input.tool === 'program.edit' ||
      input.tool === 'run.control'
    ) {
      throw new ToolExecutionError('FORBIDDEN', '当前模式不允许修改设计、程序或控制运行')
    }
  }
  if (input.mode === 'operate' && input.lockHardware && input.tool === 'design.edit') {
    throw new ToolExecutionError('FORBIDDEN', '作业已锁定硬件与设计装配，不能执行设计编辑')
  }
  if (input.tool === 'program.edit') {
    const command = input.toolInput as { kind?: string; language?: string }
    if (
      input.language !== 'free' &&
      command.language !== undefined &&
      command.language !== input.language
    ) {
      throw new ToolExecutionError('FORBIDDEN', `作业仅允许 ${input.language} 程序`)
    }
  }
}

type AssignmentLanguage = 'blocks' | 'micropython' | 'arduino' | 'free'

export interface BrowserResultDescription {
  summary: string
  runId: Id | null
  outputText: string
}

type OutputOf<K extends ToolCall['tool']> = Extract<
  Extract<ToolResult, { ok: true }>,
  { tool: K }
>['result']

function outputForTool<K extends ToolCall['tool']>(
  tool: K,
  result: Extract<ToolResult, { ok: true }>,
): OutputOf<K> {
  if (result.tool !== tool) {
    throw new Error(`工具结果不匹配: 期望 ${tool}，实际 ${result.tool}`)
  }
  return result.result as OutputOf<K>
}

function resultRunId(tool: ToolCall['tool'], result: Extract<ToolResult, { ok: true }>): Id | null {
  if (tool === 'run.inspect') {
    return outputForTool('run.inspect', result).runId
  }
  if (tool === 'run.control') {
    return outputForTool('run.control', result).runId
  }
  if (tool === 'signals.read') {
    const windows = outputForTool('signals.read', result)
    return windows.length > 0 ? windows[0].runId : null
  }
  return null
}

export function summarizeBrowserResult(
  call: ToolCall,
  result: ToolResult,
): BrowserResultDescription {
  if (!result.ok) {
    const summary = truncate(
      `${call.tool} 执行失败 [${result.code}]: ${result.message}`,
      1000,
    )
    return {
      summary,
      runId: null,
      outputText: JSON.stringify({
        ok: false,
        code: result.code,
        message: result.message,
        editSeq: result.editSeq,
      }),
    }
  }

  const runId = resultRunId(call.tool, result)
  let summary: string
  switch (call.tool) {
    case 'scene.inspect': {
      const output = outputForTool('scene.inspect', result)
      const deviceText = output.devices
        .slice(0, 6)
        .map((device) => `${device.id}@${device.definition.assetId}:${device.definition.version}`)
        .join('、')
      summary = `scene.inspect: 设备 ${output.devices.length} 个${
        deviceText !== '' ? `（${deviceText}）` : ''
      }，连接 ${output.connections.length} 条`
      break
    }
    case 'run.inspect': {
      const output = outputForTool('run.inspect', result)
      summary = `run.inspect: state=${output.state}, runId=${
        output.runId ?? '无'
      }, runEditSeq=${output.runEditSeq ?? '无'}, 通道 ${output.channels.length}，诊断 ${
        output.diagnostics.length
      }，日志 ${output.logs.length}`
      break
    }
    case 'signals.read': {
      const windows = outputForTool('signals.read', result)
      const sampleCount = windows.reduce((total, window) => total + window.samples.length, 0)
      const channelText = windows.map((window) => window.channelId).join('、')
      summary = `signals.read: runId=${call.input.runId}, 通道 ${windows.length}${
        channelText !== '' ? `（${channelText}）` : ''
      }, 窗口 ${call.input.from}-${call.input.until}, 样本 ${sampleCount}`
      break
    }
    case 'program.read': {
      const output = outputForTool('program.read', result)
      const source = output.source
      let sizeText: string
      if ('files' in source) {
        sizeText = `文件 ${Object.keys(source.files).join('、')}`
      } else {
        sizeText = '积木工程'
      }
      summary = `program.read: boardId=${output.boardId}, language=${output.language}, ${sizeText}`
      break
    }
    case 'view.highlight': {
      summary = `view.highlight: deviceId=${call.input.target.deviceId}, partPath=[${call.input.target.partPath.join(
        '/',
      )}]${call.input.target.portId !== undefined ? `, portId=${call.input.target.portId}` : ''}`
      break
    }
    case 'design.edit':
    case 'program.edit': {
      const output = outputForTool(call.tool, result)
      const { input } = call
      let operation: string = input.kind
      if ('deviceId' in input) operation += `(${input.deviceId})`
      if (input.kind === 'disconnect') operation += `(${input.connectionId})`
      if ('boardId' in input) operation += `(${input.boardId}/${input.language})`
      summary = `${call.tool} 成功: editSeq=${output.editSeq}, 操作=${operation}, 设备 [${output.deviceIds.join(
        '、',
      )}], 连接 [${output.connectionIds.join('、')}], 板卡 [${output.boardIds.join(
        '、',
      )}], topologyChanged=${String(output.topologyChanged)}`
      break
    }
    case 'run.control': {
      const output = outputForTool('run.control', result)
      summary = `run.control: state=${output.state}, runId=${
        output.runId ?? '无'
      }, tick=${output.tick}, time=${output.time}`
      break
    }
  }
  return {
    summary: truncate(summary, 1000),
    runId,
    outputText: JSON.stringify({
      ok: true,
      tool: result.tool,
      editSeq: result.editSeq,
      result: result.result,
    }),
  }
}

export function validateKnowledgeInputError(error: unknown): ToolExecutionError {
  if (error instanceof ToolExecutionError) return error
  if (error instanceof AiError) {
    return new ToolExecutionError(error.code, error.message, error.field)
  }
  if (error instanceof Error) {
    return new ToolExecutionError('VALIDATION_ERROR', error.message)
  }
  return new ToolExecutionError('VALIDATION_ERROR', '工具参数无效')
}

export function unknownModelToolError(toolName: string): ToolExecutionError {
  return new ToolExecutionError('UNSUPPORTED_TOOL', `未知或本轮不可用的工具: ${toolName}`)
}

export function normalizeKnowledgeInputError(error: unknown): never {
  throw validateKnowledgeInputError(error)
}

export function validationToolError(message: string, field?: string): ToolExecutionError {
  return new ToolExecutionError('VALIDATION_ERROR', message, field)
}

export function assetRefLabel(ref: AssetRef): string {
  return `${ref.assetId}@${ref.version}`
}

export { validationError }
