import type {
  DeviceDefinition,
  Diagnostic,
  Endpoint,
  ExperimentDesign,
  Id,
  Network,
  Sample,
} from '@edu/contracts'
import { isDigitalChipKind } from '@edu/contracts'
import { endpointKey, nodeVoltageChannel } from '../channels'
import {
  electricalKindOf,
  electricalPortsOfPart,
  endpointLabel,
  resolveDeviceParts,
  type ElectricalPortInfo,
} from '../model'

export type DiagnosisSeverity = 'error' | 'warning' | 'info'

export interface DiagnosisItem {
  severity: DiagnosisSeverity
  title: string
  detail: string
}

export interface DiagnosisReport {
  summary: string
  items: DiagnosisItem[]
  nodeCount: number
  branchCount: number
  connectionCount: number
  runId: Id | null
}

export interface StoredDiagnostic {
  diagnostic: Diagnostic
  time: number
  stale: boolean
  location: string | null
}

export interface DiagnoseSampleBuffer {
  channelId: Id
  unit: string
  samples: readonly Sample[]
  overwritten: number
}

export interface InvalidSummary {
  channelId: Id
  diagnosticId: Id
  count: number
  firstTime: number
  lastTime: number
}

/** 未使用的 GPIO 保持高阻。仅汇总当前仪表接入的测量窗口。 */
export function summarizeInvalid(buffers: ReadonlyMap<Id, DiagnoseSampleBuffer>): InvalidSummary[] {
  const groups = new Map<string, InvalidSummary>()
  for (const { channelId, samples } of buffers.values()) {
    for (const sample of samples) {
      if (sample.valid) continue
      const key = `${channelId}\u0000${sample.diagnosticId}`
      const group = groups.get(key)
      if (group) {
        group.count += 1
        group.lastTime = sample.time
      } else {
        groups.set(key, {
          channelId,
          diagnosticId: sample.diagnosticId,
          count: 1,
          firstTime: sample.time,
          lastTime: sample.time,
        })
      }
    }
  }
  return [...groups.values()]
}

export function measurementIssue(id: Id): string {
  if (id.startsWith('circuit:pin-not-driven:')) return '该引脚尚未输出 PWM 信号。'
  if (id.startsWith('circuit:floating-node:')) return '该节点悬空，请检查接线和参考地。'
  return `诊断编号 ${id}`
}

export interface DiagnoseInput {
  design: ExperimentDesign
  definitions: Map<string, DeviceDefinition>
  network: Network | null
  topologyError: string | null
  measurementError: string | null
  diagnostics: readonly StoredDiagnostic[]
  buffers: ReadonlyMap<Id, DiagnoseSampleBuffer>
  latest: ReadonlyMap<Id, Sample>
  channelNames: ReadonlyMap<Id, string>
  runId: Id | null
}

const DOMAIN_LABELS: Record<Diagnostic['domain'], string> = {
  program: '程序',
  circuit: '电路',
  physics: '物理',
  scheduler: '调度',
}

const SEVERITY_ORDER: Record<DiagnosisSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
}

function channelTitle(channelId: Id, names: ReadonlyMap<Id, string>): string {
  return names.get(channelId) ?? channelId
}

function latestValidSample(
  channelId: Id,
  input: DiagnoseInput,
): Sample | null {
  const buffer = input.buffers.get(channelId)
  if (buffer !== undefined) {
    for (let index = buffer.samples.length - 1; index >= 0; index -= 1) {
      const sample = buffer.samples[index]
      if (sample !== undefined && sample.valid) return sample
    }
  }
  const latest = input.latest.get(channelId)
  if (latest !== undefined && latest.valid) return latest
  return null
}

function findPort(ports: readonly ElectricalPortInfo[], ids: readonly string[]): ElectricalPortInfo | undefined {
  for (const port of ports) {
    const id = port.target.portId.trim().toLowerCase()
    if (ids.includes(id)) return port
  }
  return undefined
}

function endpointToNodeMap(network: Network): Map<string, Id> {
  const map = new Map<string, Id>()
  for (const node of network.nodes) {
    for (const endpoint of node.endpoints) {
      map.set(endpointKey(endpoint), node.id)
    }
  }
  return map
}

export function diagnoseCircuit(input: DiagnoseInput): DiagnosisReport {
  const items: DiagnosisItem[] = []
  const network = input.network
  const diagnosticsById = new Map<Id, Diagnostic>()
  for (const entry of input.diagnostics) {
    diagnosticsById.set(entry.diagnostic.id, entry.diagnostic)
  }

  if (input.topologyError !== null) {
    items.push({
      severity: 'error',
      title: '电气网络生成失败',
      detail: input.topologyError,
    })
  }
  if (input.measurementError !== null) {
    items.push({
      severity: 'warning',
      title: '采样数据读取失败',
      detail: input.measurementError,
    })
  }

  for (const entry of input.diagnostics) {
    const diagnostic = entry.diagnostic
    const targetText =
      diagnostic.target === undefined
        ? ''
        : `；对象 ${diagnostic.target.deviceId}${diagnostic.target.partPath.length > 0 ? `.${diagnostic.target.partPath.join('.')}` : ''}${diagnostic.target.portId !== undefined ? `.${diagnostic.target.portId}` : ''}`
    const staleText = entry.stale ? '（该诊断产生于旧设计版本）' : ''
    items.push({
      severity: 'error',
      title: `${DOMAIN_LABELS[diagnostic.domain]}求解诊断${staleText}`,
      detail: `${diagnostic.message}${targetText}（诊断 ID：${diagnostic.id}）`,
    })
  }

  for (const group of summarizeInvalid(input.buffers)) {
    const diagnostic = diagnosticsById.get(group.diagnosticId)
    const reason = diagnostic?.message ?? measurementIssue(group.diagnosticId)
    const range =
      group.firstTime === group.lastTime
        ? `t = ${group.firstTime} s`
        : `t = ${group.firstTime}–${group.lastTime} s 共 ${group.count} 个采样点`
    items.push({
      severity: 'error',
      title: `通道不可用：${channelTitle(group.channelId, input.channelNames)}`,
      detail: `${range} 的采样无效。${reason}`,
    })
  }

  if (network !== null) {
    const endpointToNode = endpointToNodeMap(network)
    const portsByDevicePart = new Map<string, ElectricalPortInfo[]>()
    const parts = resolveDeviceParts(input.design, input.definitions)
    for (const part of parts) {
      const key = `${part.deviceId}\u0000${part.partPath.join('\u0000')}`
      portsByDevicePart.set(key, electricalPortsOfPart(part))
    }

    for (const part of parts) {
      const kind = electricalKindOf(part.definition, input.design.depth)
      if (kind !== 'voltage-source' && kind !== 'led' && kind !== 'diode') continue
      const key = `${part.deviceId}\u0000${part.partPath.join('\u0000')}`
      const ports = portsByDevicePart.get(key) ?? []
      const label = `${part.deviceId}${part.partPath.length > 0 ? `.${part.partPath.join('.')}` : ''}`
      const displayName = kind === 'diode' ? '二极管' : 'LED'
      if (kind === 'voltage-source') {
        const positive = findPort(ports, ['+', 'pos', 'positive', 'v+', 'p', 'out'])
        const negative = findPort(ports, ['-', '−', 'neg', 'negative', 'v-', 'n', 'gnd'])
        if (positive !== undefined && negative !== undefined) {
          const posNode = endpointToNode.get(positive.key)
          const negNode = endpointToNode.get(negative.key)
          if (posNode !== undefined && posNode === negNode) {
            items.push({
              severity: 'error',
              title: `电源两端接在同一节点：${label}`,
              detail: `正端 ${positive.target.portId} 与负端 ${negative.target.portId} 处于同一电气节点 ${posNode}，电源被直接短接。`,
            })
          }
        }
      } else {
        const anode = findPort(ports, ['anode', '+', 'a', 'positive'])
        const cathode = findPort(ports, ['cathode', '-', 'k', 'c', 'negative'])
        if (anode !== undefined && cathode !== undefined) {
          const anodeNode = endpointToNode.get(anode.key)
          const cathodeNode = endpointToNode.get(cathode.key)
          if (anodeNode !== undefined && anodeNode === cathodeNode) {
            items.push({
              severity: 'warning',
              title: `${displayName} 两端处于同一节点 · ${label}`,
              detail: `阳极 ${anode.target.portId} 与阴极 ${cathode.target.portId} 同属节点 ${anodeNode}，${displayName} 被短接。`,
            })
            continue
          }
          if (anodeNode !== undefined && cathodeNode !== undefined) {
            const anodeSample = latestValidSample(nodeVoltageChannel(anodeNode), input)
            const cathodeSample = latestValidSample(nodeVoltageChannel(cathodeNode), input)
            if (
              anodeSample !== null &&
              anodeSample.valid &&
              cathodeSample !== null &&
              cathodeSample.valid &&
              anodeSample.value < cathodeSample.value - 0.05
            ) {
              items.push({
                severity: 'warning',
                title: `${displayName} 反向偏置 · ${label}`,
                detail: `实测阳极电位 ${anodeSample.value.toFixed(3)} V 低于阴极电位 ${cathodeSample.value.toFixed(3)} V，${displayName} 处于反向偏置。`,
              })
            }
          }
        }
      }
    }

    const optionalEndpoints = new Set<string>()
    for (const part of parts) {
      const kind = electricalKindOf(part.definition, input.design.depth)
      for (const { key, target } of electricalPortsOfPart(part)) {
        const pin = target.portId
        if (kind === 'board' || kind === 'breadboard' || kind === 'voltage-source' && pin === 'gnd') {
          optionalEndpoints.add(key)
        }
        if (kind === 'logic-gate' && part.parameters.gate === 'not' && pin === 'B') {
          optionalEndpoints.add(key)
        }
        if (kind === 'opamp' || (kind && isDigitalChipKind(kind))) {
          if (input.design.depth === 'basic' && ['V+', 'V-', 'VCC', 'GND'].includes(pin)) optionalEndpoints.add(key)
          if (['Q', 'QN', 'Q0', 'Q1', 'Y', 'Y0', 'Y1', 'Y2', 'Y3'].includes(pin)) optionalEndpoints.add(key)
        }
      }
    }
    const dangling = network.nodes.filter(
      (node) =>
        node.endpoints.length === 1 &&
        !optionalEndpoints.has(endpointKey(node.endpoints[0] as Endpoint)),
    )
    if (dangling.length > 0) {
      const listed = dangling
        .slice(0, 8)
        .map((node) => endpointLabel(node.endpoints[0] as Endpoint))
      const more = dangling.length > listed.length ? ` 等 ${dangling.length} 个` : ''
      items.push({
        severity: 'warning',
        title: '存在未与其他端口连接的元件端点',
        detail: `${listed.join('、')}${more}。这些端点的节点只包含自身，若实验需要接入电路请检查接线。`,
      })
    }
  }

  items.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  const errors = items.filter((item) => item.severity === 'error').length
  const warnings = items.filter((item) => item.severity === 'warning').length
  let summary = '尚未取得电气网络，无法完成拓扑诊断。'
  if (input.network !== null) {
    const result = errors || warnings ? `发现 ${errors} 项异常、${warnings} 项提示` : '未发现求解异常或悬空端点'
    summary = `${result}。网络共 ${input.network.nodes.length} 个节点、${input.network.branches.length} 个支路。`
  }

  return {
    summary,
    items,
    nodeCount: input.network?.nodes.length ?? 0,
    branchCount: input.network?.branches.length ?? 0,
    connectionCount: input.design.connections.length,
    runId: input.runId,
  }
}
