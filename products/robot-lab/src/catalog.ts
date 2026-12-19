import type { DeviceDefinition, ParametersMap } from '@edu/contracts'

export type PartCategory =
  | 'assembly'
  | 'track'
  | 'controller'
  | 'driver'
  | 'sensor'
  | 'power'
  | 'motor'
  | 'wheel'
  | 'mechanical'
  | 'other'

export interface CategoryMeta {
  id: PartCategory
  label: string
  description: string
  order: number
}

export const CATEGORY_META: Record<PartCategory, CategoryMeta> = {
  assembly: {
    id: 'assembly',
    label: '整机与组合',
    description: '可展开的底盘、驱动模块与组合机构',
    order: 1,
  },
  motor: {
    id: 'motor',
    label: '电机',
    description: '直流减速电机与执行器',
    order: 2,
  },
  wheel: {
    id: 'wheel',
    label: '车轮',
    description: '驱动轮与轮毂接口',
    order: 3,
  },
  controller: {
    id: 'controller',
    label: '控制板',
    description: 'ESP32 等可编程控制板',
    order: 4,
  },
  driver: {
    id: 'driver',
    label: '电机驱动',
    description: 'H 桥电机驱动模块',
    order: 5,
  },
  sensor: {
    id: 'sensor',
    label: '传感器',
    description: '循迹与反射式检测探头',
    order: 6,
  },
  power: {
    id: 'power',
    label: '电源',
    description: '电池盒与供电模块',
    order: 7,
  },
  mechanical: {
    id: 'mechanical',
    label: '结构件',
    description: '连杆、舵机、支架与场地部件',
    order: 8,
  },
  track: {
    id: 'track',
    label: '赛道场地',
    description: '循迹赛道与实验场地',
    order: 9,
  },
  other: {
    id: 'other',
    label: '其他',
    description: '其他可用部件',
    order: 10,
  },
}

export const LIBRARY_CATEGORIES: readonly PartCategory[] = [
  'assembly',
  'motor',
  'wheel',
  'controller',
  'driver',
  'sensor',
  'power',
  'mechanical',
  'track',
]

const KEY_LABELS: Record<string, string> = {
  robot: '机器人',
  chassis: '底盘',
  track: '赛道',
  board: '控制板',
  controller: '控制板',
  driver: '电机驱动',
  battery: '电池盒',
  motor: '电机',
  wheel: '车轮',
  hub: '轮毂',
  drive: '驱动模块',
  'drive-left': '左驱动模块',
  'drive-right': '右驱动模块',
  'sensor-left': '左探头',
  'sensor-right': '右探头',
  sensor: '探头',
  caster: '万向轮',
  buzzer: '蜂鸣器',
  'mount-controller': '控制板安装位',
  'mount-driver': '驱动板安装位',
  'mount-battery': '电池安装位',
  'mount-sensor-left': '左探头安装位',
  'mount-sensor-right': '右探头安装位',
  'mount-drive-left': '左驱动模块安装位',
  'mount-drive-right': '右驱动模块安装位',
}

export function displayPartKey(key: string): string {
  return KEY_LABELS[key] ?? key
}

export function behaviorAssetIds(definition: DeviceDefinition): string[] {
  const ids = new Set<string>()
  for (const model of Object.values(definition.models)) {
    if (model === undefined) continue
    if (model.behavior !== undefined) ids.add(model.behavior.assetId)
    if (model.electrical !== undefined) ids.add(model.electrical.assetId)
    if (model.mechanical !== undefined) ids.add(model.mechanical.assetId)
  }
  return [...ids]
}

function hasParam(definition: DeviceDefinition, ...keys: string[]): boolean {
  return keys.every((key) => Object.prototype.hasOwnProperty.call(definition.parameters, key))
}

function portIds(definition: DeviceDefinition): string[] {
  return definition.ports.map((port) => port.id)
}

function hasMechanicalPort(definition: DeviceDefinition): boolean {
  return definition.ports.some((port) => port.kind === 'mechanical')
}

function hasMechanicalModel(definition: DeviceDefinition): boolean {
  return Object.values(definition.models).some(
    (model) => model !== undefined && model.mechanical !== undefined,
  )
}

export function classifyDefinition(definition: DeviceDefinition): PartCategory {
  const behaviors = behaviorAssetIds(definition)
  const behaviorText = `${definition.ref.assetId} ${behaviors.join(' ')}`
  const ports = portIds(definition)
  const upperPorts = ports.map((port) => port.toUpperCase())

  if (definition.parts.length > 0) return 'assembly'
  if (
    hasParam(definition, 'startX', 'startZ', 'startHeadingRad') ||
    /line-track|track-mat/i.test(behaviorText)
  ) {
    return 'track'
  }
  if (
    /esp32/i.test(behaviorText) ||
    (hasMechanicalPort(definition) &&
      upperPorts.some((port) => port === '3V3' || port === '3.3V') &&
      upperPorts.filter((port) => /^(IO|GPIO)\d+/.test(port)).length >= 2)
  ) {
    return 'controller'
  }
  if (
    upperPorts.includes('PWMA') ||
    upperPorts.includes('AIN1') ||
    /tb6612|motor-driver|h-bridge/i.test(behaviorText)
  ) {
    return 'driver'
  }
  if (
    hasParam(definition, 'darkReflectance') ||
    hasParam(definition, 'thresholdReflectance') ||
    hasParam(definition, 'sensingDistanceM') ||
    /tcrt|reflectance|sensor|tcs34725|color-sensor/i.test(behaviorText) ||
    (upperPorts.includes('AO') && (upperPorts.includes('DO') || upperPorts.includes('OUT')))
  ) {
    return 'sensor'
  }
  if (
    hasParam(definition, 'nominalVoltageV') ||
    hasParam(definition, 'cellCount') ||
    /battery/i.test(behaviorText)
  ) {
    return 'power'
  }
  if (
    hasParam(definition, 'noLoadSpeedRpm') ||
    hasParam(definition, 'torqueConstantNmPerA') ||
    hasParam(definition, 'backEmfConstantVsPerRad') ||
    /dc-motor|motor/i.test(behaviorText) ||
    (upperPorts.includes('M+') && upperPorts.includes('M-'))
  ) {
    return 'motor'
  }
  if (
    hasParam(definition, 'diameterM', 'widthM') ||
    /wheel/i.test(behaviorText) ||
    (hasMechanicalPort(definition) &&
      definition.ports.some((port) => port.id === 'hub' && port.kind === 'mechanical'))
  ) {
    return 'wheel'
  }
  if (hasMechanicalPort(definition) || hasMechanicalModel(definition)) return 'mechanical'
  return 'other'
}

export function definitionLabel(definition: DeviceDefinition): string {
  const rootAnnotation = definition.annotations.find(
    (annotation) => annotation.partPath.length === 0,
  )
  const text = rootAnnotation?.text ?? definition.annotations[0]?.text ?? ''
  const beforeColon = text.split(/[：:]/)[0]?.trim() ?? ''
  if (beforeColon.length > 0 && beforeColon.length <= 34) return beforeColon
  if (beforeColon.length > 34) return `${beforeColon.slice(0, 32)}…`
  return definition.ref.assetId
}

export function definitionDescription(definition: DeviceDefinition): string {
  const rootAnnotation = definition.annotations.find(
    (annotation) => annotation.partPath.length === 0,
  )
  const text = rootAnnotation?.text ?? definition.annotations[0]?.text
  if (text !== undefined && text.trim().length > 0) return text.trim()
  return `${definition.ref.assetId}@${definition.ref.version}`
}

export function formatParameterValue(
  value: string | number | boolean,
  unit?: string,
): string {
  if (typeof value === 'number') {
    const rounded = Number(value.toFixed(4))
    return unit !== undefined && unit.length > 0 ? `${rounded} ${unit}` : String(rounded)
  }
  if (typeof value === 'boolean') return value ? '是' : '否'
  return value
}

export function parameterSummary(
  definition: DeviceDefinition,
  parameters?: ParametersMap,
  limit = 4,
): string[] {
  const entries: string[] = []
  for (const [key, meta] of Object.entries(definition.parameters)) {
    const value =
      parameters !== undefined && Object.prototype.hasOwnProperty.call(parameters, key)
        ? parameters[key]
        : meta.value
    if (value === undefined) continue
    entries.push(`${key}: ${formatParameterValue(value, meta.unit)}`)
    if (entries.length >= limit) break
  }
  return entries
}

export function definitionRefKey(ref: { assetId: string; version: string }): string {
  return `${ref.assetId}\u0000${ref.version}`
}
