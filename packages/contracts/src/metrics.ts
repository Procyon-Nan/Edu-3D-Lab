import type { Depth, Id, ProductId } from './project'
import type { CriterionCheck } from './teaching'

export const DEFAULT_ASSESSMENT_SECONDS = 60

export type MetricKind = 'design' | 'simulation'
export type MetricValueType = 'boolean' | 'number'
export type MetricTargetScope = 'device' | 'port'

export interface MetricDefinition {
  id: Id
  label: string
  kind: MetricKind
  valueType: MetricValueType
  unit: string
  operators: readonly CriterionCheck['operator'][]
  depths: readonly Depth[]
  products: readonly ProductId[]
  target: MetricTargetScope
}

const ALL_DEPTHS: readonly Depth[] = ['basic', 'standard', 'advanced']
const ROBOT_PRODUCTS: readonly ProductId[] = ['robot-lab']
const LAB_PRODUCTS: readonly ProductId[] = [
  'robot-lab',
  'esp32-lab',
  'microblocks-lab',
  'circuit-lab',
  'industrial-lab',
]

export const METRIC_CATALOG: readonly MetricDefinition[] = [
  {
    id: 'port-connected',
    label: '指定端口已连接',
    kind: 'design',
    valueType: 'boolean',
    unit: 'boolean',
    operators: ['is'],
    depths: ALL_DEPTHS,
    products: LAB_PRODUCTS,
    target: 'port',
  },
  {
    id: 'lap-time',
    label: '完成循迹用时',
    kind: 'simulation',
    valueType: 'number',
    unit: 's',
    operators: ['lte', 'gte', 'within'],
    depths: ALL_DEPTHS,
    products: ROBOT_PRODUCTS,
    target: 'device',
  },
  {
    id: 'target-reached',
    label: '完成循迹一圈',
    kind: 'simulation',
    valueType: 'boolean',
    unit: 'boolean',
    operators: ['is'],
    depths: ALL_DEPTHS,
    products: ROBOT_PRODUCTS,
    target: 'device',
  },
  {
    id: 'off-track-count',
    label: '脱轨次数',
    kind: 'simulation',
    valueType: 'number',
    unit: 'count',
    operators: ['lte', 'gte', 'within'],
    depths: ALL_DEPTHS,
    products: ROBOT_PRODUCTS,
    target: 'device',
  },
]

export function formatMetricValue(metricId: Id, value: number | boolean, unit: string): string {
  if (typeof value === 'boolean') {
    if (metricId === 'port-connected') return value ? '已连接' : '未连接'
    return value ? '已完成' : '未完成'
  }
  if (unit === 's') return `${value} 秒`
  if (unit === 'count') return `${value} 次`
  return `${value} ${unit}`
}

export function describeMeasurementIssue(diagnosticId: Id): string {
  const [kind] = diagnosticId.split(':')
  switch (kind) {
    case 'assessment-no-lap': return '时限内未完成首圈，暂无用时'
    case 'assessment-missing-source': return '测评对象缺少可用读数'
    case 'assessment-unsupported-metric': return '当前场景不支持该指标'
    case 'assessment-run-failed': return '仿真运行失败'
    default: return '未取得有效测量值'
  }
}
