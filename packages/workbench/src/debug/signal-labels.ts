import type { DeviceDefinition, ExperimentDesign, Id, Sample } from '@edu/contracts'
import { parseChannelId, unitForQuantity } from '@edu/device-model'
import type { SignalQuantity } from '@edu/device-model'
import { formatReadingValue } from '../format'
import { conciseAnnotation, definitionKey } from '../tree'

export type ChannelKind =
  | 'signal'
  | 'voltage-node'
  | 'current-branch'
  | 'digital'
  | 'adc'
  | 'adc-ratio'
  | 'pwm'
  | 'brightness'
  | 'kinematic'
  | 'industrial-sorting'
  | 'unknown'

export interface ChannelInfo {
  id: Id
  label: string
  /** 物理单位；缺省时按通道语义推断。 */
  unit: string
  /** 界面展示单位，无量纲的 "1" 以空字符串展示。 */
  displayUnit: string
  quantity: SignalQuantity | null
  kind: ChannelKind
  categoryLabel: string
  deviceId: Id | null
  partPath: readonly string[]
  pin: string | null
  /** 节点、支路或运动对象引用，用于关联同节点的 ADC/PWM/电压通道。 */
  ref: string | null
  searchText: string
}

export interface ChannelLabelContext {
  design?: ExperimentDesign
  definitions?: readonly DeviceDefinition[]
}

export interface ChannelReadingDisplay {
  text: string
  unit: string
  missing: boolean
}

export interface RecommendChannelsOptions {
  isValid?: (channelId: Id) => boolean
  max?: number
}

const QUANTITY_LABELS: Readonly<Record<SignalQuantity, string>> = {
  voltage: '电压',
  current: '电流',
  resistance: '电阻',
  shaftSpeed: '转速',
  torque: '转矩',
  angle: '转角',
  displacement: '位移',
  reflectance: '反射率',
  knobPosition: '旋钮位置',
  brightness: '亮度',
  digital: '数字电平',
}

const TOKEN_LABELS: Readonly<Record<string, string>> = {
  robot: '机器人',
  track: '循迹场地',
  table: '工作台',
  board: '主控板',
  controller: '主控板',
  breadboard: '面包板',
  psu: '电源',
  'psu-5v': '5V 电源',
  'psu-6v': '6V 电源',
  battery: '电池',
  led: 'LED',
  knob: '电位器',
  'signal-generator': '信号发生器',
  diode: '二极管',
  npn: 'NPN 三极管',
  opamp: '运放',
  'logic-gate': '逻辑门',
  'd-flip-flop': 'D 触发器',
  'counter-2bit': '二位计数器',
  'decoder-2to4': '二转四译码器',
  driver: '驱动板',
  sensor: '传感器',
  'sensor-left': '左探头',
  'sensor-right': '右探头',
  'drive-left': '左轮',
  'drive-right': '右轮',
  motor: '电机',
  shaft: '转轴',
  'drive-motor': '输送电机',
  conveyor: '输送带',
  arm: '机械臂',
  turntable: '底座',
  'upper-arm': '大臂',
  forearm: '小臂',
  gripper: '夹爪',
  'mount-base': '安装座',
  'joint-base': '底座关节',
  'joint-shoulder': '肩关节',
  'joint-elbow': '肘关节',
  'r-led': 'LED 限流电阻',
  r1: 'R1',
  r2: 'R2',
  'workpiece-red': '红色物料',
  'workpiece-blue': '蓝色物料',
  'workpiece-green': '绿色物料',
  'workpiece-yellow': '黄色物料',
  'workpiece-black': '黑色物料',
  'workpiece-white': '白色物料',
}

const PART_PATH_LABELS: Readonly<Record<string, string>> = {
  controller: '主控板',
  battery: '电池',
  sensor: '传感器',
  'sensor-left': '左探头',
  'sensor-right': '右探头',
  'drive-left': '左轮',
  'drive-right': '右轮',
  'drive-left/motor': '左轮电机',
  'drive-right/motor': '右轮电机',
  'drive-motor': '输送电机',
  turntable: '机械臂底座',
  'turntable/upper-arm': '机械臂大臂',
  'turntable/upper-arm/forearm': '机械臂小臂',
  'turntable/upper-arm/forearm/gripper': '机械臂夹爪',
  'upper-arm': '机械臂大臂',
  'upper-arm/forearm': '机械臂小臂',
  forearm: '机械臂小臂',
  gripper: '机械臂夹爪',
  'forearm/gripper': '机械臂夹爪',
}

const NODE_PATH_LABELS: Readonly<Record<string, string>> = {
  'robot/controller': '主控板',
  'robot/battery': '电池',
  'robot/drive-left/motor': '左轮电机',
  'robot/drive-right/motor': '右轮电机',
  'robot/sensor-left': '左探头',
  'robot/sensor-right': '右探头',
  'conveyor/drive-motor': '输送电机',
  'arm/turntable': '机械臂底座',
  'arm/turntable/upper-arm': '机械臂大臂',
  'arm/turntable/upper-arm/forearm': '机械臂小臂',
  'arm/turntable/upper-arm/forearm/gripper': '机械臂夹爪',
}

const WRAPPER_DEVICES = new Set(['robot', 'conveyor', 'arm', 'board', 'breadboard'])

const PIN_LABELS: Readonly<Record<string, string>> = {
  '+': '正极',
  '-': '负极',
  gnd: 'GND',
  'gnd-1': 'GND',
  'gnd-2': 'GND',
  'gnd-3': 'GND',
  do: 'DO',
  ao: 'AO',
  '5v': '5V',
  '3v3': '3V3',
  int: 'INT',
  led: 'LED',
  'pwm-base': '底座 PWM',
  'pwm-shoulder': '肩部 PWM',
  'pwm-elbow': '肘部 PWM',
  'pwm-gripper': '夹爪 PWM',
}

const IGNORED_PORTS = new Set(['shaft', 'mount', 'mount-base'])

const SORTING_COLOR_LABELS: Readonly<Record<string, string>> = {
  red: '红色',
  blue: '蓝色',
  green: '绿色',
  yellow: '黄色',
  black: '黑色',
  white: '白色',
}

const SORTING_SENSOR_LABELS: Readonly<Record<string, string>> = {
  clear: '透明通道',
  red: '红色通道',
  green: '绿色通道',
  blue: '蓝色通道',
}

const KINEMATIC_METRICS: Readonly<Record<string, { label: string; unit: string }>> = {
  beltSpeedMps: { label: '速度', unit: 'm/s' },
  beltPositionM: { label: '位置', unit: 'm' },
}

const KIND_CATEGORY_LABELS: Readonly<Record<Exclude<ChannelKind, 'signal' | 'unknown'>, string>> = {
  'voltage-node': '节点电压',
  'current-branch': '支路电流',
  digital: '数字电平',
  adc: 'ADC 采样',
  'adc-ratio': 'ADC 比例',
  pwm: 'PWM 占空比',
  brightness: '亮度',
  kinematic: '运动状态',
  'industrial-sorting': '分拣信号',
}

const UNIT_GROUP_LABELS: Readonly<Record<string, string>> = {
  '': '数字量 / 无量纲',
  V: '电压（V）',
  A: '电流（A）',
  'rad/s': '角速度（rad/s）',
  rad: '角度（rad）',
  'm/s': '速度（m/s）',
  m: '位移（m）',
  'N·m': '转矩（N·m）',
  Ω: '电阻（Ω）',
}

const UNIT_PREFERENCE = ['V', 'A', 'rad/s', 'rad', 'm/s', 'm', 'N·m', 'Ω', '']

interface LabelNameIndex {
  rootName(deviceId: Id): string | null
}

function createLabelIndex(context?: ChannelLabelContext): LabelNameIndex {
  const deviceNames = new Map<Id, string>()
  const definitions = new Map<string, DeviceDefinition>()
  for (const definition of context?.definitions ?? []) {
    definitions.set(definitionKey(definition.ref), definition)
  }
  for (const device of context?.design?.devices ?? []) {
    const definition = definitions.get(definitionKey(device.definition))
    if (!definition) continue
    const annotation = definition.annotations.find((item) => item.partPath.length === 0)?.text
    const name = conciseAnnotation(annotation)
    if (name) deviceNames.set(device.id, name)
  }
  return {
    rootName: (deviceId) => deviceNames.get(deviceId) ?? null,
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function humanToken(token: string): string {
  return TOKEN_LABELS[token] ?? token
}

function appendSuffix(base: string, suffix: string): string {
  const last = base.split(' ').pop() ?? base
  return /[A-Za-z0-9]$/.test(last) ? `${base} ${suffix}` : `${base}${suffix}`
}

function joinBasePin(base: string, pin: string): string {
  if (/^[\u4e00-\u9fff]/.test(pin)) return `${base}${pin}`
  return `${base} ${pin}`
}

function composeLabel(base: string, pin: string | null, suffix: string): string {
  const head = pin === null ? base : joinBasePin(base, pin)
  return appendSuffix(head, suffix)
}

function partPhrase(partPath: readonly string[]): string {
  if (partPath.length === 0) return ''
  const key = partPath.join('/')
  const exact = PART_PATH_LABELS[key]
  if (exact) return exact
  const mapped = partPath.map(humanToken).filter((segment) => segment.length > 0)
  return mapped.length > 0 ? mapped.join('') : key
}

function humanNodePath(path: string, index: LabelNameIndex): string {
  const exact = NODE_PATH_LABELS[path]
  if (exact) return exact
  const segments = path.split('/').filter((segment) => segment.length > 0)
  if (segments.length === 0) return path
  if (segments.length === 1) {
    const single = segments[0] ?? path
    return TOKEN_LABELS[single] ?? index.rootName(single) ?? single
  }
  const device = segments[0] ?? ''
  const tail = segments.slice(1)
  const tailKey = tail.join('/')
  const tailExact = PART_PATH_LABELS[tailKey]
  if (tailExact) {
    return WRAPPER_DEVICES.has(device) ? tailExact : `${humanToken(device)} ${tailExact}`
  }
  const deviceName = TOKEN_LABELS[device] ?? index.rootName(device) ?? device
  const tailName = partPhrase(tail)
  return tailName.length > 0 ? `${deviceName} ${tailName}` : deviceName
}

function humanPin(raw: string): string {
  const decoded = safeDecode(raw)
  const mapped = PIN_LABELS[decoded] ?? PIN_LABELS[decoded.toLowerCase()]
  if (mapped !== undefined) return mapped
  const rail = /^rail-(top|bottom)-(pos|neg)-(\d+)$/.exec(decoded)
  if (rail) {
    const side = rail[1] === 'top' ? '顶部' : '底部'
    const polarity = rail[2] === 'pos' ? '正极轨' : '负极轨'
    const position = rail[3] ?? ''
    return `${side}${polarity} ${position}`
  }
  return decoded
}

function splitNodeRef(ref: string): { path: string; pin: string | null } {
  const separator = ref.lastIndexOf(':')
  if (separator < 0) return { path: ref, pin: null }
  return { path: ref.slice(0, separator), pin: ref.slice(separator + 1) }
}

function normalizeUnit(unit: string | undefined): string {
  return unit === undefined ? '' : unit.trim()
}

function displayUnitFor(unit: string): string {
  return unit === '1' ? '' : unit
}

function inferUnit(kind: ChannelKind, quantity: SignalQuantity | null): string {
  if (kind === 'signal' && quantity !== null) return unitForQuantity(quantity)
  if (kind === 'voltage-node') return 'V'
  if (kind === 'current-branch') return 'A'
  if (kind === 'brightness') return unitForQuantity('brightness')
  return ''
}

function emptyInfo(id: Id, label: string, unit: string): ChannelInfo {
  return {
    id,
    label,
    unit,
    displayUnit: displayUnitFor(unit),
    quantity: null,
    kind: 'unknown',
    categoryLabel: '其他通道',
    deviceId: null,
    partPath: [],
    pin: null,
    ref: null,
    searchText: `${label} ${id}`.toLowerCase(),
  }
}

function describeUnknown(id: Id, explicitUnit: string): ChannelInfo {
  const unit = explicitUnit.length > 0 ? explicitUnit : ''
  const separator = id.indexOf(':')
  if (separator < 0) return emptyInfo(id, id, unit)
  const prefix = id.slice(0, separator)
  const rest = id.slice(separator + 1)
  const readableRest = rest
    .split(/[:/]/)
    .filter((segment) => segment.length > 0)
    .map((segment) => humanToken(safeDecode(segment)))
    .join(' ')
  const label = readableRest.length > 0 ? `${prefix} ${readableRest}` : prefix
  return { ...emptyInfo(id, label, unit), searchText: `${label} ${id}`.toLowerCase() }
}

function describeChannelWithIndex(
  channelId: Id,
  rawUnit: string | undefined,
  index: LabelNameIndex,
): ChannelInfo {
  const explicitUnit = normalizeUnit(rawUnit)

  if (channelId.startsWith('signal:')) {
    let parsed: ReturnType<typeof parseChannelId> | null = null
    try {
      parsed = parseChannelId(channelId)
    } catch {
      parsed = null
    }
    if (parsed === null) {
      const unit = explicitUnit.length > 0 ? explicitUnit : ''
      return {
        ...emptyInfo(channelId, '未识别信号通道', unit),
        kind: 'signal',
        categoryLabel: '设备信号',
      }
    }
    const { target, quantity } = parsed
    const partName =
      target.partPath.length > 0
        ? partPhrase(target.partPath)
        : TOKEN_LABELS[target.deviceId] ?? index.rootName(target.deviceId) ?? target.deviceId
    const portId = target.portId ?? null
    let portLabel = ''
    if (portId !== null && !IGNORED_PORTS.has(portId)) {
      const readablePort = /^[\u4e00-\u9fff]/.test(portId) ? portId : portId.toUpperCase()
      portLabel = ` ${readablePort}`
    }
    const quantityLabel = QUANTITY_LABELS[quantity]
    const label = appendSuffix(`${partName}${portLabel}`, quantityLabel)
    const unit = explicitUnit.length > 0 ? explicitUnit : inferUnit('signal', quantity)
    const searchText = [
      label,
      channelId,
      quantity,
      quantityLabel,
      target.deviceId,
      target.partPath.join('/'),
      portId ?? '',
      unit,
    ]
      .join(' ')
      .toLowerCase()
    return {
      id: channelId,
      label,
      unit,
      displayUnit: displayUnitFor(unit),
      quantity,
      kind: 'signal',
      categoryLabel: quantityLabel,
      deviceId: target.deviceId,
      partPath: [...target.partPath],
      pin: portId,
      ref: null,
      searchText,
    }
  }

  if (channelId.startsWith('voltage:node:')) {
    const ref = channelId.slice('voltage:node:'.length)
    const { path, pin } = splitNodeRef(ref)
    const segments = path.split('/').filter((segment) => segment.length > 0)
    const pinLabel = pin === null ? null : humanPin(pin)
    const label = composeLabel(humanNodePath(path, index), pinLabel, '电压')
    const unit = explicitUnit.length > 0 ? explicitUnit : inferUnit('voltage-node', 'voltage')
    return buildInfo({
      id: channelId,
      label,
      unit,
      quantity: 'voltage',
      kind: 'voltage-node',
      categoryLabel: KIND_CATEGORY_LABELS['voltage-node'],
      deviceId: segments[0] ?? null,
      partPath: segments.slice(1),
      pin: pin === null ? null : safeDecode(pin),
      ref,
    })
  }

  if (channelId.startsWith('current:branch:')) {
    const ref = channelId.slice('current:branch:'.length)
    const segments = ref.split('/').filter((segment) => segment.length > 0)
    const label = appendSuffix(humanNodePath(ref, index), '支路电流')
    const unit = explicitUnit.length > 0 ? explicitUnit : inferUnit('current-branch', 'current')
    return buildInfo({
      id: channelId,
      label,
      unit,
      quantity: 'current',
      kind: 'current-branch',
      categoryLabel: KIND_CATEGORY_LABELS['current-branch'],
      deviceId: segments[0] ?? null,
      partPath: segments.slice(1),
      pin: null,
      ref,
    })
  }

  if (channelId.startsWith('digital:')) {
    const ref = channelId.slice('digital:'.length)
    const { path, pin } = splitNodeRef(ref)
    const segments = path.split('/').filter((segment) => segment.length > 0)
    const pinLabel = pin === null ? null : humanPin(pin)
    const label = composeLabel(humanNodePath(path, index), pinLabel, '数字电平')
    const unit = explicitUnit.length > 0 ? explicitUnit : inferUnit('digital', 'digital')
    return buildInfo({
      id: channelId,
      label,
      unit,
      quantity: 'digital',
      kind: 'digital',
      categoryLabel: KIND_CATEGORY_LABELS.digital,
      deviceId: segments[0] ?? null,
      partPath: segments.slice(1),
      pin: pin === null ? null : safeDecode(pin),
      ref,
    })
  }

  if (channelId.startsWith('adc:')) {
    const ref = channelId.slice('adc:'.length)
    const { path, pin } = splitNodeRef(ref)
    const segments = path.split('/').filter((segment) => segment.length > 0)
    const pinLabel = pin === null ? null : humanPin(pin)
    const label = composeLabel(humanNodePath(path, index), pinLabel, 'ADC 采样')
    const unit = explicitUnit.length > 0 ? explicitUnit : inferUnit('adc', null)
    return buildInfo({
      id: channelId,
      label,
      unit,
      quantity: null,
      kind: 'adc',
      categoryLabel: KIND_CATEGORY_LABELS.adc,
      deviceId: segments[0] ?? null,
      partPath: segments.slice(1),
      pin: pin === null ? null : safeDecode(pin),
      ref,
    })
  }

  if (channelId.startsWith('adc-ratio:')) {
    const ref = channelId.slice('adc-ratio:'.length)
    const { path, pin } = splitNodeRef(ref)
    const segments = path.split('/').filter((segment) => segment.length > 0)
    const pinLabel = pin === null ? null : humanPin(pin)
    const label = composeLabel(humanNodePath(path, index), pinLabel, 'ADC 比例')
    const unit = explicitUnit.length > 0 ? explicitUnit : inferUnit('adc-ratio', null)
    return buildInfo({
      id: channelId,
      label,
      unit,
      quantity: null,
      kind: 'adc-ratio',
      categoryLabel: KIND_CATEGORY_LABELS['adc-ratio'],
      deviceId: segments[0] ?? null,
      partPath: segments.slice(1),
      pin: pin === null ? null : safeDecode(pin),
      ref,
    })
  }

  if (channelId.startsWith('pwm:')) {
    const ref = channelId.slice('pwm:'.length)
    const { path, pin } = splitNodeRef(ref)
    const segments = path.split('/').filter((segment) => segment.length > 0)
    const pinLabel = pin === null ? null : humanPin(pin)
    const label = composeLabel(humanNodePath(path, index), pinLabel, 'PWM 占空比')
    const unit = explicitUnit.length > 0 ? explicitUnit : inferUnit('pwm', null)
    return buildInfo({
      id: channelId,
      label,
      unit,
      quantity: null,
      kind: 'pwm',
      categoryLabel: KIND_CATEGORY_LABELS.pwm,
      deviceId: segments[0] ?? null,
      partPath: segments.slice(1),
      pin: pin === null ? null : safeDecode(pin),
      ref,
    })
  }

  if (channelId.startsWith('brightness:')) {
    const ref = channelId.slice('brightness:'.length)
    const segments = ref.split('/').filter((segment) => segment.length > 0)
    const label = appendSuffix(humanNodePath(ref, index), '亮度')
    const unit = explicitUnit.length > 0 ? explicitUnit : inferUnit('brightness', 'brightness')
    return buildInfo({
      id: channelId,
      label,
      unit,
      quantity: 'brightness',
      kind: 'brightness',
      categoryLabel: KIND_CATEGORY_LABELS.brightness,
      deviceId: segments[0] ?? null,
      partPath: segments.slice(1),
      pin: null,
      ref,
    })
  }

  if (channelId.startsWith('kinematic:')) {
    const ref = channelId.slice('kinematic:'.length)
    const separator = ref.lastIndexOf(':')
    const target = separator < 0 ? ref : ref.slice(0, separator)
    const metric = separator < 0 ? '' : ref.slice(separator + 1)
    const known = KINEMATIC_METRICS[metric]
    const targetName = humanNodePath(target, index)
    const metricLabel = known?.label ?? humanToken(metric)
    const label = `${targetName}${metricLabel}`
    const segments = target.split('/').filter((segment) => segment.length > 0)
    const unit =
      explicitUnit.length > 0
        ? explicitUnit
        : known?.unit ?? inferUnit('kinematic', null)
    return buildInfo({
      id: channelId,
      label,
      unit,
      quantity: null,
      kind: 'kinematic',
      categoryLabel: KIND_CATEGORY_LABELS.kinematic,
      deviceId: segments[0] ?? null,
      partPath: segments.slice(1),
      pin: null,
      ref,
    })
  }

  if (channelId.startsWith('industrial-sorting:')) {
    const ref = channelId.slice('industrial-sorting:'.length)
    const segments = ref.split(':').filter((segment) => segment.length > 0)
    let label = segments.map((segment) => humanToken(segment)).join(' ')
    if (segments[0] === 'held') {
      const workpiece = segments.slice(1).join(':')
      const colorKey = workpiece.startsWith('workpiece-')
        ? workpiece.slice('workpiece-'.length)
        : workpiece
      const colorLabel = SORTING_COLOR_LABELS[colorKey]
      if (colorLabel !== undefined) label = `夹持${colorLabel}物料`
    } else if (segments[0] === 'sensor') {
      const channel = segments[segments.length - 1] ?? ''
      const sensorLabel = SORTING_SENSOR_LABELS[channel]
      if (sensorLabel !== undefined) label = `颜色传感器${sensorLabel}`
    }
    const unit = explicitUnit.length > 0 ? explicitUnit : inferUnit('industrial-sorting', null)
    return buildInfo({
      id: channelId,
      label,
      unit,
      quantity: null,
      kind: 'industrial-sorting',
      categoryLabel: KIND_CATEGORY_LABELS['industrial-sorting'],
      deviceId: segments[0] ?? null,
      partPath: segments.slice(1),
      pin: null,
      ref,
    })
  }

  return describeUnknown(channelId, explicitUnit)
}

function buildInfo(input: {
  id: Id
  label: string
  unit: string
  quantity: SignalQuantity | null
  kind: ChannelKind
  categoryLabel: string
  deviceId: Id | null
  partPath: readonly string[]
  pin: string | null
  ref: string | null
}): ChannelInfo {
  const searchText = [
    input.label,
    input.id,
    input.categoryLabel,
    input.quantity ?? '',
    input.unit,
    input.deviceId ?? '',
    input.partPath.join('/'),
    input.pin ?? '',
  ]
    .join(' ')
    .toLowerCase()
  return {
    id: input.id,
    label: input.label,
    unit: input.unit,
    displayUnit: displayUnitFor(input.unit),
    quantity: input.quantity,
    kind: input.kind,
    categoryLabel: input.categoryLabel,
    deviceId: input.deviceId,
    partPath: [...input.partPath],
    pin: input.pin,
    ref: input.ref,
    searchText,
  }
}

export function describeChannel(
  channelId: Id,
  unit?: string,
  context?: ChannelLabelContext,
): ChannelInfo {
  return describeChannelWithIndex(channelId, unit, createLabelIndex(context))
}

export function buildChannelCatalog(
  channelIds: readonly Id[],
  channelUnits: Readonly<Record<Id, string>>,
  context?: ChannelLabelContext,
): ChannelInfo[] {
  const index = createLabelIndex(context)
  return channelIds.map((channelId) =>
    describeChannelWithIndex(channelId, channelUnits[channelId], index),
  )
}

export function channelUnitGroupKey(channel: ChannelInfo): string {
  return channel.unit === '1' ? '' : channel.unit
}

export function channelUnitGroupLabel(unit: string): string {
  const key = unit === '1' ? '' : unit
  return UNIT_GROUP_LABELS[key] ?? key
}

export function channelQuantityLabel(quantity: SignalQuantity | null): string | null {
  return quantity === null ? null : QUANTITY_LABELS[quantity]
}

export function formatChannelReading(
  channel: ChannelInfo,
  sample: Sample | null | undefined,
): ChannelReadingDisplay {
  if (!sample || !sample.valid || !Number.isFinite(sample.value)) {
    return { text: '缺测', unit: channel.displayUnit, missing: true }
  }
  if (channel.kind === 'industrial-sorting' && channel.id.startsWith('industrial-sorting:held:')) {
    return { text: sample.value !== 0 ? '已夹持' : '未夹持', unit: '', missing: false }
  }
  if (channel.kind === 'digital' || channel.quantity === 'digital') {
    return { text: sample.value !== 0 ? '高' : '低', unit: '', missing: false }
  }
  return {
    text: formatReadingValue(sample.value),
    unit: channel.displayUnit,
    missing: false,
  }
}

export function formatChannelSummary(
  channel: ChannelInfo,
  sample: Sample | null | undefined,
): string {
  const display = formatChannelReading(channel, sample)
  if (display.missing) return `${channel.label} 缺测`
  return display.unit.length > 0
    ? `${channel.label} ${display.text} ${display.unit}`
    : `${channel.label} ${display.text}`
}

function sideOfChannel(channel: ChannelInfo): 'left' | 'right' | null {
  const part = channel.partPath.join('-').toLowerCase()
  if (/(^|[-_/])left($|[-_/])/.test(part) || part.includes('左')) return 'left'
  if (/(^|[-_/])right($|[-_/])/.test(part) || part.includes('右')) return 'right'
  if (channel.label.includes('左')) return 'left'
  if (channel.label.includes('右')) return 'right'
  return null
}

function leftRightPair(candidates: readonly ChannelInfo[]): ChannelInfo[] {
  if (candidates.length === 0) return []
  const left = candidates.find((channel) => sideOfChannel(channel) === 'left')
  const right = candidates.find((channel) => sideOfChannel(channel) === 'right')
  if (left && right) return [left, right]
  if (left) return [left]
  if (right) return [right]
  return candidates.length >= 2 ? [candidates[0] as ChannelInfo, candidates[1] as ChannelInfo] : []
}

function isPowerRail(channel: ChannelInfo): boolean {
  if (channel.kind !== 'voltage-node' || channel.pin === null) return false
  const pin = channel.pin.toUpperCase()
  if (pin === 'GND' || pin === '3V3' || pin === '5V') return true
  if (/^RAIL-(TOP|BOTTOM)-(POS|NEG)/.test(pin)) return true
  return false
}

function preferredSortingSensor(channel: ChannelInfo): number {
  if (channel.id.endsWith(':red')) return 0
  if (channel.id.endsWith(':blue')) return 1
  if (channel.id.endsWith(':clear')) return 2
  if (channel.id.endsWith(':green')) return 3
  return 4
}

export function recommendDefaultChannels(
  catalog: readonly ChannelInfo[],
  options?: RecommendChannelsOptions,
): Id[] {
  const max = Math.max(1, options?.max ?? 3)
  const isValid = options?.isValid ?? (() => true)
  const active = catalog.filter((channel) => isValid(channel.id))
  if (active.length === 0) return []

  const orderedIndex = new Map<Id, number>()
  catalog.forEach((channel, index) => orderedIndex.set(channel.id, index))

  const sameUnit = (items: readonly ChannelInfo[]): Id[] => {
    const first = items[0]
    if (!first) return []
    const unit = channelUnitGroupKey(first)
    const result: Id[] = []
    for (const item of items) {
      if (channelUnitGroupKey(item) !== unit) continue
      result.push(item.id)
      if (result.length >= max) break
    }
    return result
  }

  // 1. 产线分拣信号：夹持状态优先，其次颜色传感器各通道。
  const sorting = active.filter((channel) => channel.kind === 'industrial-sorting')
  if (sorting.length > 0) {
    const held = sorting.filter((channel) => channel.id.includes(':held:'))
    if (held.length > 0) return sameUnit(held)
    const sensors = sorting
      .filter((channel) => channel.id.startsWith('industrial-sorting:sensor:'))
      .sort((a, b) => preferredSortingSensor(a) - preferredSortingSensor(b))
    if (sensors.length > 0) return sameUnit(sensors)
    return sameUnit(sorting)
  }

  const signalActive = active.filter((channel) => channel.kind === 'signal')

  // 2. 循迹机器人：两侧传感器电压/反射率优先，其次左右轮转速。
  for (const quantity of ['voltage', 'reflectance'] as const) {
    const pair = leftRightPair(signalActive.filter((channel) => channel.quantity === quantity))
    if (pair.length > 0) return sameUnit(pair)
  }
  const wheelPair = leftRightPair(
    signalActive.filter((channel) => channel.quantity === 'shaftSpeed'),
  )
  if (wheelPair.length > 0) return sameUnit(wheelPair)
  const sensorDigitalPair = leftRightPair(
    signalActive.filter((channel) => channel.quantity === 'digital'),
  )
  if (sensorDigitalPair.length > 0) return sameUnit(sensorDigitalPair)

  // 3. 电路实验：与 ADC 采样节点关联的电压和与 PWM 调光节点关联的电压。
  const activeVoltages = active.filter((channel) => channel.kind === 'voltage-node')
  const adcRefs = new Set(
    active
      .filter((channel) => channel.kind === 'adc' || channel.kind === 'adc-ratio')
      .map((channel) => channel.ref)
      .filter((ref): ref is string => ref !== null),
  )
  const pwmRefs = new Set(
    active
      .filter((channel) => channel.kind === 'pwm')
      .map((channel) => channel.ref)
      .filter((ref): ref is string => ref !== null),
  )
  const dimmingVoltage =
    activeVoltages.find((channel) => channel.ref !== null && pwmRefs.has(channel.ref)) ?? null
  const samplingVoltage =
    activeVoltages.find(
      (channel) =>
        channel.ref !== null &&
        adcRefs.has(channel.ref) &&
        !pwmRefs.has(channel.ref) &&
        channel.id !== dimmingVoltage?.id,
    ) ??
    activeVoltages.find(
      (channel) =>
        channel.ref !== null && adcRefs.has(channel.ref) && channel.id !== dimmingVoltage?.id,
    ) ??
    null
  const circuitPair: ChannelInfo[] = []
  if (samplingVoltage) circuitPair.push(samplingVoltage)
  if (dimmingVoltage) circuitPair.push(dimmingVoltage)
  if (circuitPair.length > 0) return sameUnit(circuitPair)

  // 4. 无节点电压时，用 ADC 采样比例和 PWM 调光占空比对照。
  const adcRatio = active.find((channel) => channel.kind === 'adc-ratio') ?? null
  const pwmDuty = active.find((channel) => channel.kind === 'pwm') ?? null
  const ratioPair: ChannelInfo[] = []
  if (adcRatio) ratioPair.push(adcRatio)
  if (pwmDuty) ratioPair.push(pwmDuty)
  if (ratioPair.length > 0) return sameUnit(ratioPair)

  // 5. 其他设备信号：取同一量纲内数量最多的一组，保持目录顺序。
  if (signalActive.length > 0) {
    const groups = new Map<string, ChannelInfo[]>()
    for (const channel of signalActive) {
      const key = `${channel.quantity ?? 'unknown'}:${channelUnitGroupKey(channel)}`
      const list = groups.get(key) ?? []
      list.push(channel)
      groups.set(key, list)
    }
    const candidates = [...groups.values()].sort((a, b) => {
      if (b.length !== a.length) return b.length - a.length
      const aIndex = orderedIndex.get(a[0]?.id ?? '') ?? Number.MAX_SAFE_INTEGER
      const bIndex = orderedIndex.get(b[0]?.id ?? '') ?? Number.MAX_SAFE_INTEGER
      return aIndex - bIndex
    })
    const best = candidates[0]
    if (best) return sameUnit(best)
  }

  // 6. 有源节点电压优先排除电源轨和地。
  const nonRailVoltages = activeVoltages.filter((channel) => !isPowerRail(channel))
  if (nonRailVoltages.length > 0) return sameUnit(nonRailVoltages)
  if (activeVoltages.length > 0) return sameUnit(activeVoltages)

  // 7. 按物理量纲优先级选取同量纲的一组通道。
  const byUnit = new Map<string, ChannelInfo[]>()
  for (const channel of active) {
    const key = channelUnitGroupKey(channel)
    const list = byUnit.get(key) ?? []
    list.push(channel)
    byUnit.set(key, list)
  }
  for (const unit of UNIT_PREFERENCE) {
    const group = byUnit.get(unit)
    if (group && group.length > 0) return sameUnit(group)
  }
  const firstActive = active[0]
  if (!firstActive) return []
  return sameUnit(byUnit.get(channelUnitGroupKey(firstActive)) ?? [])
}
