import type {
  Connection,
  Endpoint,
  Id,
  Target,
} from '@edu/contracts'
import {
  isElectricalPort,
  targetLabel,
  type RequiredEndpoint,
  type ResolvedPartInfo,
} from '../model'

export interface BreadboardHole {
  portId: string
  target: RequiredEndpoint
  localX: number
  localZ: number
  groupId: string
  groupLabel: string
  groupPortIds: string[]
}

export interface BreadboardGroup {
  id: string
  label: string
  portIds: string[]
}

export interface BreadboardModel {
  deviceId: Id
  partPath: string[]
  holes: BreadboardHole[]
  holeByPortId: Map<string, BreadboardHole>
  groups: BreadboardGroup[]
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number }
  pitch: number
  columnLabels: Array<{ column: number; x: number; z: number }>
  railLabels: Array<{ label: string; x: number; z: number }>
}

const RAIL_LABELS: Readonly<Record<string, string>> = {
  'rail-top-pos': '顶部正电源轨',
  'rail-top-neg': '顶部负电源轨',
  'rail-bottom-pos': '底部正电源轨',
  'rail-bottom-neg': '底部负电源轨',
}

function readConnectivityParameter(part: ResolvedPartInfo): string | undefined {
  for (const key of ['connectivity', 'groups']) {
    const raw = part.parameters[key]
    if (typeof raw === 'string') return raw
  }
  return undefined
}

function parseConnectivityGroups(raw: string, known: ReadonlySet<string>): string[][] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('面包板 connectivity 参数不是有效的 JSON')
  }
  const groups: string[][] = []
  if (Array.isArray(parsed)) {
    for (const group of parsed) {
      if (!Array.isArray(group) || group.some((item) => typeof item !== 'string')) {
        throw new Error('面包板 connectivity 参数必须为端口 ID 字符串数组')
      }
      groups.push(group as string[])
    }
  } else if (parsed !== null && typeof parsed === 'object') {
    for (const value of Object.values(parsed as Record<string, unknown>)) {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
        throw new Error('面包板 connectivity 参数必须为端口 ID 字符串数组映射')
      }
      groups.push(value as string[])
    }
  } else {
    throw new Error('面包板 connectivity 参数必须为数组或映射')
  }
  for (const group of groups) {
    for (const portId of group) {
      if (!known.has(portId)) {
        throw new Error(`面包板 connectivity 引用了不存在的端口 ${portId}`)
      }
    }
  }
  return groups
}

function defaultGroups(part: ResolvedPartInfo, portIds: readonly string[]): BreadboardGroup[] {
  const byKey = new Map<string, { label: string; portIds: string[] }>()
  const add = (key: string, label: string, portId: string): void => {
    const entry = byKey.get(key) ?? { label, portIds: [] }
    entry.portIds.push(portId)
    byKey.set(key, entry)
  }

  const railPorts = new Map<string, number[]>()
  for (const portId of portIds) {
    const terminal = /^([a-jA-J])(\d+)$/.exec(portId)
    if (terminal !== null) {
      const row = (terminal[1] ?? 'a').toLowerCase()
      const column = terminal[2] ?? ''
      const bank = row <= 'e' ? 'upper' : 'lower'
      add(
        `terminal:${column}:${bank}`,
        `第 ${column} 列${bank === 'upper' ? '上半组（a–e）' : '下半组（f–j）'}`,
        portId,
      )
      continue
    }
    const rail = /^(rail-(?:top|bottom)-(?:pos|neg))-(\d+)$/i.exec(portId)
    if (rail !== null) {
      const railName = (rail[1] ?? '').toLowerCase()
      const index = Number(rail[2])
      const list = railPorts.get(railName) ?? []
      list.push(index)
      railPorts.set(railName, list)
      continue
    }
    add(`port:${portId}`, portId, portId)
  }

  const declaredRailHoles = part.definition.parameters.holesPerRail?.value
  const fallbackRailHoles =
    declaredRailHoles !== undefined && typeof declaredRailHoles === 'number'
      ? declaredRailHoles
      : Math.max(0, ...Array.from(railPorts.values()).flat())
  for (const portId of portIds) {
    const rail = /^(rail-(?:top|bottom)-(?:pos|neg))-(\d+)$/i.exec(portId)
    if (rail === null) continue
    const railName = (rail[1] ?? '').toLowerCase()
    const index = Number(rail[2])
    const total = Math.max(fallbackRailHoles, ...(railPorts.get(railName) ?? [index]))
    const half = Math.ceil(total / 2)
    const left = index <= half
    const rangeStart = left ? 1 : half + 1
    const rangeEnd = left ? half : total
    const base = RAIL_LABELS[railName] ?? railName
    add(
      `rail:${railName}:${left ? 'left' : 'right'}`,
      `${base} ${rangeStart}–${rangeEnd} 段`,
      portId,
    )
  }

  return [...byKey.entries()].map(([id, value]) => ({
    id,
    label: value.label,
    portIds: [...value.portIds].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  }))
}

function sortGroups(groups: BreadboardGroup[]): BreadboardGroup[] {
  return groups.map((group) => ({
    ...group,
    portIds: [...group.portIds].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  }))
}

export function buildBreadboardModel(part: ResolvedPartInfo): BreadboardModel {
  const electricalPorts = part.definition.ports.filter(isElectricalPort)
  const portIds = electricalPorts.map((port) => port.id)
  const known = new Set(portIds)
  const connectivity = readConnectivityParameter(part)
  let groups: BreadboardGroup[]
  if (connectivity !== undefined) {
    const parsed = parseConnectivityGroups(connectivity, known)
    groups = (parsed ?? []).map((ids, index) => ({
      id: `group-${index + 1}`,
      label: `连通组 ${index + 1}`,
      portIds: [...ids],
    }))
  } else {
    groups = defaultGroups(part, portIds)
  }
  groups = sortGroups(groups)

  const groupByPort = new Map<string, BreadboardGroup>()
  for (const group of groups) {
    for (const portId of group.portIds) groupByPort.set(portId, group)
  }

  const holes: BreadboardHole[] = []
  const holeByPortId = new Map<string, BreadboardHole>()
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  for (const spec of electricalPorts) {
    const x = spec.local.position[0]
    const z = spec.local.position[2]
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minZ = Math.min(minZ, z)
    maxZ = Math.max(maxZ, z)
    const group = groupByPort.get(spec.id) ?? {
      id: `port:${spec.id}`,
      label: spec.id,
      portIds: [spec.id],
    }
    const target: RequiredEndpoint = {
      deviceId: part.deviceId,
      partPath: [...part.partPath],
      portId: spec.id,
    }
    const hole: BreadboardHole = {
      portId: spec.id,
      target,
      localX: x,
      localZ: z,
      groupId: group.id,
      groupLabel: group.label,
      groupPortIds: group.portIds,
    }
    holes.push(hole)
    holeByPortId.set(spec.id, hole)
  }

  const xs = [...new Set(holes.map((hole) => hole.localX))].sort((a, b) => a - b)
  let pitch = 0.00254
  if (xs.length >= 2) {
    let minGap = Number.POSITIVE_INFINITY
    for (let index = 1; index < xs.length; index += 1) {
      const gap = xs[index]! - xs[index - 1]!
      if (gap > 1e-6 && gap < minGap) minGap = gap
    }
    if (Number.isFinite(minGap)) pitch = minGap
  }

  const terminalColumns = new Map<number, { column: number; x: number; z: number }>()
  const railLabels = new Map<string, { label: string; x: number; z: number }>()
  for (const hole of holes) {
    const terminal = /^([a-jA-J])(\d+)$/.exec(hole.portId)
    if (terminal !== null) {
      const column = Number(terminal[2])
      const current = terminalColumns.get(column)
      if (current === undefined || hole.portId.startsWith('a') || hole.portId.startsWith('A')) {
        terminalColumns.set(column, { column, x: hole.localX, z: hole.localZ })
      }
      continue
    }
    const rail = /^(rail-(?:top|bottom)-(?:pos|neg))-/i.exec(hole.portId)
    if (rail !== null) {
      const name = (rail[1] ?? '').toLowerCase()
      const existing = railLabels.get(name)
      if (existing === undefined) {
        railLabels.set(name, {
          label: RAIL_LABELS[name] ?? name,
          x: hole.localX,
          z: hole.localZ,
        })
      }
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -0.01
    maxX = 0.01
    minZ = -0.01
    maxZ = 0.01
  }

  return {
    deviceId: part.deviceId,
    partPath: [...part.partPath],
    holes,
    holeByPortId,
    groups,
    bounds: { minX, maxX, minZ, maxZ },
    pitch,
    columnLabels: [...terminalColumns.values()].sort((a, b) => a.column - b.column),
    railLabels: [...railLabels.values()],
  }
}

export function nearestBreadboardHole(
  model: BreadboardModel,
  localX: number,
  localZ: number,
  radius: number,
): BreadboardHole | null {
  let best: BreadboardHole | null = null
  let bestDistance = radius
  for (const hole of model.holes) {
    const dx = hole.localX - localX
    const dz = hole.localZ - localZ
    const distance = Math.sqrt(dx * dx + dz * dz)
    if (distance <= bestDistance) {
      best = hole
      bestDistance = distance
    }
  }
  return best
}

export interface BreadboardWireView {
  id: Id
  from: { x: number; z: number; label: string }
  to: { x: number; z: number; label: string } | null
  otherLabel: string | null
  bothOnBoard: boolean
  color: string
}

function wireEndpointPosition(
  endpoint: Endpoint,
  model: BreadboardModel,
): { x: number; z: number; label: string } | null {
  if (endpoint.deviceId !== model.deviceId) return null
  if (endpoint.partPath.length !== model.partPath.length) return null
  if (!endpoint.partPath.every((segment, index) => segment === model.partPath[index])) {
    return null
  }
  const hole = model.holeByPortId.get(endpoint.portId)
  if (hole === undefined) return null
  return { x: hole.localX, z: hole.localZ, label: targetLabel(endpoint) }
}

export function buildBreadboardWires(
  connections: readonly Connection[],
  model: BreadboardModel,
): BreadboardWireView[] {
  const result: BreadboardWireView[] = []
  for (const connection of connections) {
    if (connection.kind !== 'wire') continue
    const from = wireEndpointPosition(connection.a, model)
    const to = wireEndpointPosition(connection.b, model)
    if (from === null && to === null) continue
    const color =
      typeof connection.parameters.color === 'string' ? connection.parameters.color : 'wire'
    if (from !== null && to !== null) {
      result.push({
        id: connection.id,
        from,
        to,
        otherLabel: null,
        bothOnBoard: true,
        color,
      })
    } else if (from !== null) {
      result.push({
        id: connection.id,
        from,
        to: null,
        otherLabel: targetLabel(connection.b),
        bothOnBoard: false,
        color,
      })
    } else if (to !== null) {
      result.push({
        id: connection.id,
        from: to,
        to: null,
        otherLabel: targetLabel(connection.a),
        bothOnBoard: false,
        color,
      })
    }
  }
  return result
}

export function holeTarget(hole: BreadboardHole): Target {
  return {
    deviceId: hole.target.deviceId,
    partPath: [...hole.target.partPath],
    portId: hole.target.portId,
  }
}
