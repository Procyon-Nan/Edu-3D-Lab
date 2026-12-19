import { ContractError } from './errors'
import {
  expectArray,
  expectBoolean,
  expectByte,
  expectEnum,
  expectNonNegativeInteger,
  expectNumber,
  expectObject,
  expectString,
  expectStringArray,
  fail,
  hasOwn,
  indexPath,
  joinPath,
  rejectUnknownKeys,
  requireKeys,
} from './validation'
import {
  LANGUAGES,
  type BoardProgram,
  parseDesignAt,
  parseDeviceDefinitionAt,
  parseEndpointAt,
  parsePoseAt,
  parseSampleAt,
  parseTargetAt,
  parseVec3At,
  type Depth,
  type DeviceDefinition,
  type Endpoint,
  type ExperimentDesign,
  type Id,
  type Pose,
  type Sample,
  type Target,
  type Vec3,
} from './project'
import { validateAssembly } from './assembly'

export type RunAction = 'start' | 'pause' | 'resume' | 'step' | 'stop' | 'restart'
export type RunState =
  | 'idle'
  | 'preparing'
  | 'ready'
  | 'running'
  | 'paused'
  | 'stopped'
  | 'failed'
  | 'disposed'

const CURRENT_BRANCH_FAMILIES = new Set([
  'resistor', 'voltmeter', 'ammeter', 'capacitor', 'inductor', 'voltage-source',
  'bench-supply', 'signal-generator', 'battery-pack', 'current-source', 'led',
  'diode', 'npn', 'opamp', 'dc-motor', 'switch',
])

export function supportsBranchCurrent(family: string): boolean {
  return CURRENT_BRANCH_FAMILIES.has(family)
}

export const LOGIC_GATE_TYPES = ['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor'] as const
export type LogicGateType = (typeof LOGIC_GATE_TYPES)[number]

const DIGITAL_CHIPS = ['logic-gate', 'd-flip-flop', 'counter-2bit', 'decoder-2to4'] as const
export type DigitalChipKind = (typeof DIGITAL_CHIPS)[number]

export function isDigitalChipKind(family: string): family is DigitalChipKind {
  return DIGITAL_CHIPS.some(kind => kind === family)
}

/** 电源脚和反相器的空闲输入不接入逻辑分析仪。 */
export function digitalSignalPortIds(
  family: DigitalChipKind,
  portIds: readonly string[],
  parameters: Record<string, unknown>,
): string[] {
  const inverter = family === 'logic-gate' && parameters.gate === 'not'
  return portIds.filter(id => id !== 'VCC' && id !== 'GND' && !(inverter && id === 'B'))
}

const REQUIRED_POSITIVE_PARAMETERS: Record<string, readonly string[]> = {
  resistor: ['resistanceOhm', 'resistance'],
  capacitor: ['capacitanceF', 'capacitance'],
  inductor: ['inductanceH', 'inductance'],
  'dc-motor': ['windingResistanceOhm', 'windingResistance', 'resistanceOhm', 'resistance'],
}

/** 制作台和发布任务共用电源配对与必要输入检查。 */
export function deviceElectricalIssue(
  definition: Pick<DeviceDefinition, 'models' | 'parameters'>,
  depth: Depth,
): string | undefined {
  const model = definition.models[depth]
  if (!model) return
  const electrical = model.electrical?.assetId
  const behavior = model.behavior?.assetId
  for (const source of ['signal-generator', 'bench-supply', 'battery-pack']) {
    const hasBehavior = behavior === `behavior-${source}-${depth}`
    const hasElectrical = electrical === `electrical-${source}-${depth}`
    if (hasBehavior !== hasElectrical) return `请同时选择 ${source} 的行为模型和电气模型`
  }
  if (!electrical) return
  const family = electrical.slice('electrical-'.length, -depth.length - 1)
  const params = definition.parameters
  const positive = REQUIRED_POSITIVE_PARAMETERS[family]
  if (positive) {
    const name = positive.find(key => hasOwn(params, key)) ?? positive[0]
    const value = params[name]?.value
    if (typeof value !== 'number' || value <= 0) return `请设置大于 0 的 ${name}`
  }
  if (family === 'signal-generator') {
    const values = Object.fromEntries(Object.entries(params).map(([name, param]) => [name, param.value]))
    try {
      parseSignalGeneratorSettings(values)
    } catch (error) {
      if (error instanceof ContractError) return error.message
      throw error
    }
  }
  if (family === 'bench-supply' && depth !== 'basic') {
    const limit = params.setCurrentLimitA?.value ?? params.currentLimitA?.value ?? params.currentLimit?.value
    if (typeof limit !== 'number' || limit < 0) return '请填写非负的限流值 setCurrentLimitA'
  }
  if (family === 'logic-gate' && params.gate && !LOGIC_GATE_TYPES.some(type => type === params.gate.value)) {
    return '请选择有效的逻辑门类型 gate'
  }
}

export const SIGNAL_WAVEFORMS = ['sine', 'square', 'triangle'] as const
export type SignalWaveform = (typeof SIGNAL_WAVEFORMS)[number]

export interface SignalGeneratorSettings {
  waveform: SignalWaveform
  frequencyHz: number
  amplitudeV: number
  offsetV: number
  outputEnabled: boolean
}

/** 器材定义、项目参数和运行时调节采用同一量程。 */
export function parseSignalGeneratorSettings(parameters: Record<string, unknown>): SignalGeneratorSettings {
  function inRange(key: string, min: number, max: number): number {
    const value = expectNumber(parameters[key], key)
    if (value < min || value > max) {
      fail('INVALID_INPUT', key, `信号发生器 ${key} 的范围为 ${min}～${max}`)
    }
    return value
  }
  return {
    waveform: expectEnum(parameters.waveform, 'waveform', SIGNAL_WAVEFORMS),
    frequencyHz: inRange('frequencyHz', 0.001, 10_000),
    amplitudeV: inRange('amplitudeV', 0, 30),
    offsetV: inRange('offsetV', -30, 30),
    outputEnabled: expectBoolean(parameters.outputEnabled, 'outputEnabled'),
  }
}

export interface Interaction {
  target: Target
  input: string
  value: number | boolean | Vec3 | SignalWaveform
}

export interface Diagnostic {
  id: Id
  domain: 'program' | 'circuit' | 'physics' | 'scheduler'
  message: string
  target?: Target
  source?: { editSeq: number; file?: string; line?: number; blockId?: Id }
}

export interface Contact {
  a: Target
  b: Target
  phase: 'enter' | 'leave'
  time: number
}

export interface RunFrame {
  runId: Id
  tick: number
  time: number
  poses: BodyPose[]
  contacts: Contact[]
  signals: Reading[]
  /** 相邻两帧之间接入探头的电路采样，按仿真时间排列。 */
  capture?: Reading[]
  diagnostics: Diagnostic[]
}

export interface MeasurementWindow {
  runId: Id
  channelId: Id
  unit: string
  samples: Sample[]
  overwritten: number
}

export interface RunAck {
  state: RunState
  runId: Id | null
  tick: number
  time: number
}

export type SimRequest =
  | { kind: 'preload'; boards: Pick<BoardProgram, 'boardId' | 'activeLanguage'>[] }
  | { kind: 'prepare'; design: ExperimentDesign; definitions: DeviceDefinition[] }
  | { kind: 'control'; action: RunAction }
  | { kind: 'interact'; input: Interaction }
  | { kind: 'topology'; design: ExperimentDesign; definitions: DeviceDefinition[] }
  | { kind: 'capture'; channelIds: Id[] }
  | { kind: 'measurements'; channelIds: Id[] }
  | { kind: 'dispose' }

export type SimResponse =
  | { kind: 'ack'; value: RunAck }
  | { kind: 'topology'; network: Network }
  | { kind: 'measurements'; windows: MeasurementWindow[] }
  | { kind: 'error'; diagnostic: Diagnostic }

export type SimEvent =
  | { kind: 'frame'; value: RunFrame }
  | { kind: 'state'; value: RunAck }
  | { kind: 'log'; boardId: Id; time: number; text: string }
  | { kind: 'diagnostic'; value: Diagnostic }

export interface SimEnvelope {
  sessionId: Id
  editSeq: number
  runId: Id | null
  seq: number
}

export type ControlMessage = SimEnvelope & {
  requestId: Id
  payload: SimRequest | SimResponse
}

export type EventMessage = SimEnvelope & { payload: SimEvent }

export type BoardRequest =
  | { kind: 'read'; endpoint: Endpoint; mode: 'digital' | 'analog' }
  | { kind: 'write'; endpoint: Endpoint; value: number; pwmHz?: number }
  | { kind: 'transfer'; endpoint: Endpoint; bytes: number[] }

export interface ProgramSlice {
  runId: Id
  boardId: Id
  from: number
  until: number
  inputs: Reading[]
  reply?: { operationId: Id; value: number | number[] | null }
}

export type SliceResult = { runId: Id; boardId: Id; time: number } & (
  | { reason: 'io'; operationId: Id; request: BoardRequest }
  | { reason: 'sleep'; wakeAt: number }
  | { reason: 'boundary' | 'complete' }
  | { reason: 'fault'; diagnostic: Diagnostic }
)

export interface Network {
  nodes: { id: Id; endpoints: Endpoint[] }[]
  branches: {
    id: Id
    device: Target
    nodes: Id[]
    /** 开发板对仪表开放的端口，按器材端口顺序排列。 */
    boardPins?: { digital: Id[]; pwm: Id[]; adc: Id[] }
  }[]
}

export interface Reading {
  channelId: Id
  sample: Sample
}

export interface BodyPose {
  target: Target
  pose: Pose
}

export const RUN_ACTIONS: readonly RunAction[] = [
  'start',
  'pause',
  'resume',
  'step',
  'stop',
  'restart',
]
export const RUN_STATES: readonly RunState[] = [
  'idle',
  'preparing',
  'ready',
  'running',
  'paused',
  'stopped',
  'failed',
  'disposed',
]

export function parseInteractionAt(value: unknown, path: string): Interaction {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['target', 'input', 'value'], path)
  requireKeys(object, ['target', 'input', 'value'], path)
  const target = parseTargetAt(object.target, joinPath(path, 'target'))
  const input = expectString(object.input, joinPath(path, 'input'))
  const valuePath = joinPath(path, 'value')
  const rawValue = object.value
  let interactiveValue: Interaction['value']
  if (typeof rawValue === 'boolean') {
    interactiveValue = rawValue
  } else if (typeof rawValue === 'number') {
    interactiveValue = expectNumber(rawValue, valuePath)
  } else if (typeof rawValue === 'string' && input === 'waveform') {
    interactiveValue = expectEnum(rawValue, valuePath, SIGNAL_WAVEFORMS)
  } else if (Array.isArray(rawValue)) {
    interactiveValue = parseVec3At(rawValue, valuePath)
  } else {
    fail('INVALID_INPUT', valuePath, '输入值必须是数值、布尔值、向量或发生器波形')
  }
  return { target, input, value: interactiveValue }
}

export function parseDiagnosticAt(value: unknown, path: string): Diagnostic {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['id', 'domain', 'message', 'target', 'source'], path)
  requireKeys(object, ['id', 'domain', 'message'], path)
  const diagnostic: Diagnostic = {
    id: expectString(object.id, joinPath(path, 'id')),
    domain: expectEnum(object.domain, joinPath(path, 'domain'), [
      'program',
      'circuit',
      'physics',
      'scheduler',
    ] as const),
    message: expectString(object.message, joinPath(path, 'message')),
  }
  if (hasOwn(object, 'target')) {
    diagnostic.target = parseTargetAt(object.target, joinPath(path, 'target'))
  }
  if (hasOwn(object, 'source')) {
    const sourcePath = joinPath(path, 'source')
    const source = expectObject(object.source, sourcePath)
    rejectUnknownKeys(source, ['editSeq', 'file', 'line', 'blockId'], sourcePath)
    requireKeys(source, ['editSeq'], sourcePath)
    const parsedSource: NonNullable<Diagnostic['source']> = {
      editSeq: expectNonNegativeInteger(
        source.editSeq,
        joinPath(sourcePath, 'editSeq'),
      ),
    }
    if (hasOwn(source, 'file')) {
      parsedSource.file = expectString(source.file, joinPath(sourcePath, 'file'))
    }
    if (hasOwn(source, 'line')) {
      parsedSource.line = expectNonNegativeInteger(
        source.line,
        joinPath(sourcePath, 'line'),
      )
    }
    if (hasOwn(source, 'blockId')) {
      parsedSource.blockId = expectString(
        source.blockId,
        joinPath(sourcePath, 'blockId'),
      )
    }
    diagnostic.source = parsedSource
  }
  return diagnostic
}

function parseContactAt(value: unknown, path: string): Contact {
  const object = expectObject(value, path)
  const fields = ['a', 'b', 'phase', 'time']
  rejectUnknownKeys(object, fields, path)
  requireKeys(object, fields, path)
  return {
    a: parseTargetAt(object.a, joinPath(path, 'a')),
    b: parseTargetAt(object.b, joinPath(path, 'b')),
    phase: expectEnum(object.phase, joinPath(path, 'phase'), ['enter', 'leave']),
    time: expectNumber(object.time, joinPath(path, 'time')),
  }
}

export function parseRunFrameAt(value: unknown, path: string): RunFrame {
  const object = expectObject(value, path)
  const fields = ['runId', 'tick', 'time', 'poses', 'contacts', 'signals', 'diagnostics']
  rejectUnknownKeys(object, [...fields, 'capture'], path)
  requireKeys(object, fields, path)
  const posesPath = joinPath(path, 'poses')
  const poseItems = expectArray(object.poses, posesPath)
  const contactsPath = joinPath(path, 'contacts')
  const contacts = expectArray(object.contacts, contactsPath)
  const signalsPath = joinPath(path, 'signals')
  const signalItems = expectArray(object.signals, signalsPath)
  const diagnosticsPath = joinPath(path, 'diagnostics')
  const diagnosticItems = expectArray(object.diagnostics, diagnosticsPath)
  const frame: RunFrame = {
    runId: expectString(object.runId, joinPath(path, 'runId')),
    tick: expectNonNegativeInteger(object.tick, joinPath(path, 'tick')),
    time: expectNumber(object.time, joinPath(path, 'time')),
    poses: poseItems.map((item, index) =>
      parseBodyPoseAt(item, indexPath(posesPath, index)),
    ),
    contacts: contacts.map((item, index) =>
      parseContactAt(item, indexPath(contactsPath, index)),
    ),
    signals: signalItems.map((item, index) =>
      parseReadingAt(item, indexPath(signalsPath, index)),
    ),
    diagnostics: diagnosticItems.map((item, index) =>
      parseDiagnosticAt(item, indexPath(diagnosticsPath, index)),
    ),
  }
  if (hasOwn(object, 'capture')) {
    const at = joinPath(path, 'capture')
    frame.capture = expectArray(object.capture, at).map((item, index) =>
      parseReadingAt(item, indexPath(at, index)),
    )
  }
  return frame
}

export function parseMeasurementWindowAt(value: unknown, path: string): MeasurementWindow {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['runId', 'channelId', 'unit', 'samples', 'overwritten'],
    path,
  )
  requireKeys(object, ['runId', 'channelId', 'unit', 'samples', 'overwritten'], path)
  const samplesPath = joinPath(path, 'samples')
  const sampleItems = expectArray(object.samples, samplesPath)
  return {
    runId: expectString(object.runId, joinPath(path, 'runId')),
    channelId: expectString(object.channelId, joinPath(path, 'channelId')),
    unit: expectString(object.unit, joinPath(path, 'unit')),
    samples: sampleItems.map((item, index) =>
      parseSampleAt(item, indexPath(samplesPath, index)),
    ),
    overwritten: expectNonNegativeInteger(
      object.overwritten,
      joinPath(path, 'overwritten'),
    ),
  }
}

export function parseRunAckAt(value: unknown, path: string): RunAck {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['state', 'runId', 'tick', 'time'], path)
  requireKeys(object, ['state', 'runId', 'tick', 'time'], path)
  const runIdPath = joinPath(path, 'runId')
  const runId = object.runId === null ? null : expectString(object.runId, runIdPath)
  return {
    state: expectEnum(object.state, joinPath(path, 'state'), RUN_STATES),
    runId,
    tick: expectNonNegativeInteger(object.tick, joinPath(path, 'tick')),
    time: expectNumber(object.time, joinPath(path, 'time')),
  }
}

export function parseSimRequestAt(value: unknown, path: string): SimRequest {
  const object = expectObject(value, path)
  requireKeys(object, ['kind'], path)
  const kindPath = joinPath(path, 'kind')
  const kind = expectString(object.kind, kindPath)
  if (kind === 'preload') {
    rejectUnknownKeys(object, ['kind', 'boards'], path)
    const boardsPath = joinPath(path, 'boards')
    const boards = expectArray(object.boards, boardsPath).map((item, index) => {
      const at = indexPath(boardsPath, index)
      const board = expectObject(item, at)
      rejectUnknownKeys(board, ['boardId', 'activeLanguage'], at)
      return {
        boardId: expectString(board.boardId, joinPath(at, 'boardId')),
        activeLanguage: expectEnum(board.activeLanguage, joinPath(at, 'activeLanguage'), LANGUAGES),
      }
    })
    return { kind, boards }
  }
  if (kind === 'prepare' || kind === 'topology') {
    rejectUnknownKeys(object, ['kind', 'design', 'definitions'], path)
    requireKeys(object, ['design', 'definitions'], path)
    const definitionsPath = joinPath(path, 'definitions')
    const definitionItems = expectArray(object.definitions, definitionsPath)
    const design = parseDesignAt(object.design, joinPath(path, 'design'))
    const definitions = definitionItems.map((item, index) =>
      parseDeviceDefinitionAt(item, indexPath(definitionsPath, index)),
    )
    validateAssembly(design, definitions)
    return {
      kind,
      design,
      definitions,
    }
  }
  if (kind === 'control') {
    rejectUnknownKeys(object, ['kind', 'action'], path)
    requireKeys(object, ['action'], path)
    return {
      kind,
      action: expectEnum(object.action, joinPath(path, 'action'), RUN_ACTIONS),
    }
  }
  if (kind === 'interact') {
    rejectUnknownKeys(object, ['kind', 'input'], path)
    requireKeys(object, ['input'], path)
    return {
      kind,
      input: parseInteractionAt(object.input, joinPath(path, 'input')),
    }
  }
  if (kind === 'capture' || kind === 'measurements') {
    rejectUnknownKeys(object, ['kind', 'channelIds'], path)
    requireKeys(object, ['channelIds'], path)
    return {
      kind,
      channelIds: expectStringArray(object.channelIds, joinPath(path, 'channelIds')),
    }
  }
  if (kind === 'dispose') {
    rejectUnknownKeys(object, ['kind'], path)
    return { kind }
  }
  fail('UNSUPPORTED_MESSAGE', kindPath, `未知的 SimRequest 类型: ${kind}`)
}

export function parseSimResponseAt(value: unknown, path: string): SimResponse {
  const object = expectObject(value, path)
  requireKeys(object, ['kind'], path)
  const kindPath = joinPath(path, 'kind')
  const kind = expectString(object.kind, kindPath)
  if (kind === 'ack') {
    rejectUnknownKeys(object, ['kind', 'value'], path)
    requireKeys(object, ['value'], path)
    return { kind, value: parseRunAckAt(object.value, joinPath(path, 'value')) }
  }
  if (kind === 'topology') {
    rejectUnknownKeys(object, ['kind', 'network'], path)
    requireKeys(object, ['network'], path)
    return {
      kind,
      network: parseNetworkAt(object.network, joinPath(path, 'network')),
    }
  }
  if (kind === 'measurements') {
    rejectUnknownKeys(object, ['kind', 'windows'], path)
    requireKeys(object, ['windows'], path)
    const windowsPath = joinPath(path, 'windows')
    const windowItems = expectArray(object.windows, windowsPath)
    return {
      kind,
      windows: windowItems.map((item, index) =>
        parseMeasurementWindowAt(item, indexPath(windowsPath, index)),
      ),
    }
  }
  if (kind === 'error') {
    rejectUnknownKeys(object, ['kind', 'diagnostic'], path)
    requireKeys(object, ['diagnostic'], path)
    return {
      kind,
      diagnostic: parseDiagnosticAt(object.diagnostic, joinPath(path, 'diagnostic')),
    }
  }
  fail('UNSUPPORTED_MESSAGE', kindPath, `未知的 SimResponse 类型: ${kind}`)
}

export function parseSimEventAt(value: unknown, path: string): SimEvent {
  const object = expectObject(value, path)
  requireKeys(object, ['kind'], path)
  const kindPath = joinPath(path, 'kind')
  const kind = expectString(object.kind, kindPath)
  if (kind === 'frame') {
    rejectUnknownKeys(object, ['kind', 'value'], path)
    requireKeys(object, ['value'], path)
    return { kind, value: parseRunFrameAt(object.value, joinPath(path, 'value')) }
  }
  if (kind === 'state') {
    rejectUnknownKeys(object, ['kind', 'value'], path)
    requireKeys(object, ['value'], path)
    return { kind, value: parseRunAckAt(object.value, joinPath(path, 'value')) }
  }
  if (kind === 'log') {
    rejectUnknownKeys(object, ['kind', 'boardId', 'time', 'text'], path)
    requireKeys(object, ['boardId', 'time', 'text'], path)
    return {
      kind,
      boardId: expectString(object.boardId, joinPath(path, 'boardId')),
      time: expectNumber(object.time, joinPath(path, 'time')),
      text: expectString(object.text, joinPath(path, 'text')),
    }
  }
  if (kind === 'diagnostic') {
    rejectUnknownKeys(object, ['kind', 'value'], path)
    requireKeys(object, ['value'], path)
    return {
      kind,
      value: parseDiagnosticAt(object.value, joinPath(path, 'value')),
    }
  }
  fail('UNSUPPORTED_MESSAGE', kindPath, `未知的 SimEvent 类型: ${kind}`)
}

function parseSimEnvelopeFields(object: Record<string, unknown>, path: string): SimEnvelope {
  const runIdPath = joinPath(path, 'runId')
  return {
    sessionId: expectString(object.sessionId, joinPath(path, 'sessionId')),
    editSeq: expectNonNegativeInteger(object.editSeq, joinPath(path, 'editSeq')),
    runId: object.runId === null ? null : expectString(object.runId, runIdPath),
    seq: expectNonNegativeInteger(object.seq, joinPath(path, 'seq')),
  }
}

export function parseSimEnvelopeAt(value: unknown, path: string): SimEnvelope {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['sessionId', 'editSeq', 'runId', 'seq'], path)
  requireKeys(object, ['sessionId', 'editSeq', 'runId', 'seq'], path)
  return parseSimEnvelopeFields(object, path)
}

function parseControlPayloadAt(value: unknown, path: string): SimRequest | SimResponse {
  const object = expectObject(value, path)
  requireKeys(object, ['kind'], path)
  const kindPath = joinPath(path, 'kind')
  const kind = expectString(object.kind, kindPath)
  if (
    kind === 'preload' ||
    kind === 'prepare' ||
    kind === 'control' ||
    kind === 'capture' ||
    kind === 'interact' ||
    kind === 'dispose'
  ) {
    return parseSimRequestAt(value, path)
  }
  if (kind === 'ack' || kind === 'error') {
    return parseSimResponseAt(value, path)
  }
  if (kind === 'topology') {
    if (hasOwn(object, 'network')) {
      return parseSimResponseAt(value, path)
    }
    return parseSimRequestAt(value, path)
  }
  if (kind === 'measurements') {
    if (hasOwn(object, 'windows')) {
      return parseSimResponseAt(value, path)
    }
    return parseSimRequestAt(value, path)
  }
  fail('UNSUPPORTED_MESSAGE', kindPath, `未知的仿真控制消息类型: ${kind}`)
}

export function parseControlMessageAt(value: unknown, path: string): ControlMessage {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['sessionId', 'editSeq', 'runId', 'seq', 'requestId', 'payload'],
    path,
  )
  requireKeys(
    object,
    ['sessionId', 'editSeq', 'runId', 'seq', 'requestId', 'payload'],
    path,
  )
  const envelope = parseSimEnvelopeFields(object, path)
  return {
    ...envelope,
    requestId: expectString(object.requestId, joinPath(path, 'requestId')),
    payload: parseControlPayloadAt(object.payload, joinPath(path, 'payload')),
  }
}

export function parseEventMessageAt(value: unknown, path: string): EventMessage {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['sessionId', 'editSeq', 'runId', 'seq', 'payload'], path)
  requireKeys(object, ['sessionId', 'editSeq', 'runId', 'seq', 'payload'], path)
  const envelope = parseSimEnvelopeFields(object, path)
  return {
    ...envelope,
    payload: parseSimEventAt(object.payload, joinPath(path, 'payload')),
  }
}

export function parseBoardRequestAt(value: unknown, path: string): BoardRequest {
  const object = expectObject(value, path)
  requireKeys(object, ['kind'], path)
  const kindPath = joinPath(path, 'kind')
  const kind = expectString(object.kind, kindPath)
  if (kind === 'read') {
    rejectUnknownKeys(object, ['kind', 'endpoint', 'mode'], path)
    requireKeys(object, ['endpoint', 'mode'], path)
    return {
      kind,
      mode: expectEnum(object.mode, joinPath(path, 'mode'), ['digital', 'analog']),
      endpoint: parseEndpointAt(object.endpoint, joinPath(path, 'endpoint')),
    }
  }
  if (kind === 'write') {
    rejectUnknownKeys(object, ['kind', 'endpoint', 'value', 'pwmHz'], path)
    requireKeys(object, ['endpoint', 'value'], path)
    const pwmHz = hasOwn(object, 'pwmHz') ? expectNumber(object.pwmHz, joinPath(path, 'pwmHz')) : undefined
    if (pwmHz !== undefined && pwmHz <= 0) fail('INVALID_INPUT', joinPath(path, 'pwmHz'), 'PWM 频率须大于 0')
    return {
      kind,
      ...(pwmHz !== undefined ? { pwmHz } : {}),
      endpoint: parseEndpointAt(object.endpoint, joinPath(path, 'endpoint')),
      value: expectNumber(object.value, joinPath(path, 'value')),
    }
  }
  if (kind === 'transfer') {
    rejectUnknownKeys(object, ['kind', 'endpoint', 'bytes'], path)
    requireKeys(object, ['endpoint', 'bytes'], path)
    const bytesPath = joinPath(path, 'bytes')
    const byteItems = expectArray(object.bytes, bytesPath)
    return {
      kind,
      endpoint: parseEndpointAt(object.endpoint, joinPath(path, 'endpoint')),
      bytes: byteItems.map((item, index) =>
        expectByte(item, indexPath(bytesPath, index)),
      ),
    }
  }
  fail('UNSUPPORTED_MESSAGE', kindPath, `未知的 BoardRequest 类型: ${kind}`)
}

export function parseProgramSliceAt(value: unknown, path: string): ProgramSlice {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['runId', 'boardId', 'from', 'until', 'inputs', 'reply'],
    path,
  )
  requireKeys(object, ['runId', 'boardId', 'from', 'until', 'inputs'], path)
  const inputsPath = joinPath(path, 'inputs')
  const inputItems = expectArray(object.inputs, inputsPath)
  const slice: ProgramSlice = {
    runId: expectString(object.runId, joinPath(path, 'runId')),
    boardId: expectString(object.boardId, joinPath(path, 'boardId')),
    from: expectNumber(object.from, joinPath(path, 'from')),
    until: expectNumber(object.until, joinPath(path, 'until')),
    inputs: inputItems.map((item, index) =>
      parseReadingAt(item, indexPath(inputsPath, index)),
    ),
  }
  if (hasOwn(object, 'reply')) {
    const replyPath = joinPath(path, 'reply')
    const reply = expectObject(object.reply, replyPath)
    rejectUnknownKeys(reply, ['operationId', 'value'], replyPath)
    requireKeys(reply, ['operationId', 'value'], replyPath)
    const valuePath = joinPath(replyPath, 'value')
    const rawValue = reply.value
    let replyValue: number | number[] | null
    if (rawValue === null) {
      replyValue = null
    } else if (typeof rawValue === 'number') {
      replyValue = expectNumber(rawValue, valuePath)
    } else if (Array.isArray(rawValue)) {
      replyValue = rawValue.map((item, index) =>
        expectNumber(item, indexPath(valuePath, index)),
      )
    } else {
      fail('INVALID_INPUT', valuePath, '回执值必须是数值、数值数组或 null')
    }
    slice.reply = {
      operationId: expectString(reply.operationId, joinPath(replyPath, 'operationId')),
      value: replyValue,
    }
  }
  return slice
}

export function parseSliceResultAt(value: unknown, path: string): SliceResult {
  const object = expectObject(value, path)
  requireKeys(object, ['runId', 'boardId', 'time', 'reason'], path)
  const base = {
    runId: expectString(object.runId, joinPath(path, 'runId')),
    boardId: expectString(object.boardId, joinPath(path, 'boardId')),
    time: expectNumber(object.time, joinPath(path, 'time')),
  }
  const reasonPath = joinPath(path, 'reason')
  const reason = expectString(object.reason, reasonPath)
  if (reason === 'io') {
    rejectUnknownKeys(
      object,
      ['runId', 'boardId', 'time', 'reason', 'operationId', 'request'],
      path,
    )
    requireKeys(object, ['operationId', 'request'], path)
    return {
      ...base,
      reason,
      operationId: expectString(object.operationId, joinPath(path, 'operationId')),
      request: parseBoardRequestAt(object.request, joinPath(path, 'request')),
    }
  }
  if (reason === 'sleep') {
    rejectUnknownKeys(object, ['runId', 'boardId', 'time', 'reason', 'wakeAt'], path)
    requireKeys(object, ['wakeAt'], path)
    return {
      ...base,
      reason,
      wakeAt: expectNumber(object.wakeAt, joinPath(path, 'wakeAt')),
    }
  }
  if (reason === 'boundary' || reason === 'complete') {
    rejectUnknownKeys(object, ['runId', 'boardId', 'time', 'reason'], path)
    return { ...base, reason }
  }
  if (reason === 'fault') {
    rejectUnknownKeys(
      object,
      ['runId', 'boardId', 'time', 'reason', 'diagnostic'],
      path,
    )
    requireKeys(object, ['diagnostic'], path)
    return {
      ...base,
      reason,
      diagnostic: parseDiagnosticAt(object.diagnostic, joinPath(path, 'diagnostic')),
    }
  }
  fail('UNSUPPORTED_MESSAGE', reasonPath, `未知的 SliceResult 原因: ${reason}`)
}

export function parseNetworkAt(value: unknown, path: string): Network {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['nodes', 'branches'], path)
  requireKeys(object, ['nodes', 'branches'], path)
  const nodesPath = joinPath(path, 'nodes')
  const nodeItems = expectArray(object.nodes, nodesPath)
  const nodes = nodeItems.map((item, index) => {
    const itemPath = indexPath(nodesPath, index)
    const nodeObject = expectObject(item, itemPath)
    rejectUnknownKeys(nodeObject, ['id', 'endpoints'], itemPath)
    requireKeys(nodeObject, ['id', 'endpoints'], itemPath)
    const endpointsPath = joinPath(itemPath, 'endpoints')
    const endpointItems = expectArray(nodeObject.endpoints, endpointsPath)
    return {
      id: expectString(nodeObject.id, joinPath(itemPath, 'id')),
      endpoints: endpointItems.map((endpoint, endpointIndex) =>
        parseEndpointAt(endpoint, indexPath(endpointsPath, endpointIndex)),
      ),
    }
  })
  const branchesPath = joinPath(path, 'branches')
  const branchItems = expectArray(object.branches, branchesPath)
  const branches = branchItems.map((item, index) => {
    const itemPath = indexPath(branchesPath, index)
    const branchObject = expectObject(item, itemPath)
    rejectUnknownKeys(branchObject, ['id', 'device', 'nodes', 'boardPins'], itemPath)
    requireKeys(branchObject, ['id', 'device', 'nodes'], itemPath)
    const branch: Network['branches'][number] = {
      id: expectString(branchObject.id, joinPath(itemPath, 'id')),
      device: parseTargetAt(branchObject.device, joinPath(itemPath, 'device')),
      nodes: expectStringArray(branchObject.nodes, joinPath(itemPath, 'nodes')),
    }
    if (hasOwn(branchObject, 'boardPins')) {
      const at = joinPath(itemPath, 'boardPins')
      const pins = expectObject(branchObject.boardPins, at)
      rejectUnknownKeys(pins, ['digital', 'pwm', 'adc'], at)
      branch.boardPins = {
        digital: expectStringArray(pins.digital, joinPath(at, 'digital')),
        pwm: expectStringArray(pins.pwm, joinPath(at, 'pwm')),
        adc: expectStringArray(pins.adc, joinPath(at, 'adc')),
      }
    }
    return branch
  })
  return { nodes, branches }
}

export function parseReadingAt(value: unknown, path: string): Reading {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['channelId', 'sample'], path)
  requireKeys(object, ['channelId', 'sample'], path)
  return {
    channelId: expectString(object.channelId, joinPath(path, 'channelId')),
    sample: parseSampleAt(object.sample, joinPath(path, 'sample')),
  }
}

export function parseBodyPoseAt(value: unknown, path: string): BodyPose {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['target', 'pose'], path)
  requireKeys(object, ['target', 'pose'], path)
  return {
    target: parseTargetAt(object.target, joinPath(path, 'target')),
    pose: parsePoseAt(object.pose, joinPath(path, 'pose')),
  }
}

export function parseInteraction(input: unknown): Interaction {
  return parseInteractionAt(input, '')
}

export function parseDiagnostic(input: unknown): Diagnostic {
  return parseDiagnosticAt(input, '')
}

export function parseRunFrame(input: unknown): RunFrame {
  return parseRunFrameAt(input, '')
}

export function parseMeasurementWindow(input: unknown): MeasurementWindow {
  return parseMeasurementWindowAt(input, '')
}

export function parseRunAck(input: unknown): RunAck {
  return parseRunAckAt(input, '')
}

export function parseSimRequest(input: unknown): SimRequest {
  return parseSimRequestAt(input, '')
}

export function parseSimResponse(input: unknown): SimResponse {
  return parseSimResponseAt(input, '')
}

export function parseSimEvent(input: unknown): SimEvent {
  return parseSimEventAt(input, '')
}

export function parseSimEnvelope(input: unknown): SimEnvelope {
  return parseSimEnvelopeAt(input, '')
}

export function parseControlMessage(input: unknown): ControlMessage {
  return parseControlMessageAt(input, '')
}

export function parseEventMessage(input: unknown): EventMessage {
  return parseEventMessageAt(input, '')
}

export function parseBoardRequest(input: unknown): BoardRequest {
  return parseBoardRequestAt(input, '')
}

export function parseProgramSlice(input: unknown): ProgramSlice {
  return parseProgramSliceAt(input, '')
}

export function parseSliceResult(input: unknown): SliceResult {
  return parseSliceResultAt(input, '')
}

export function parseNetwork(input: unknown): Network {
  return parseNetworkAt(input, '')
}

export function parseReading(input: unknown): Reading {
  return parseReadingAt(input, '')
}

export function parseBodyPose(input: unknown): BodyPose {
  return parseBodyPoseAt(input, '')
}
