import type {
  Depth,
  DigitalChipKind,
  LogicGateType,
  DeviceDefinition,
  Endpoint,
  ExperimentDesign,
  Id,
  Network,
  ParametersMap,
  Target,
} from '@edu/contracts'
import { isDigitalChipKind } from '@edu/contracts'
import { parameterDisplay, parameterLabel } from '@edu/workbench'
import { endpointKey } from '../channels'
import {
  electricalKindOf,
  electricalPortsOfPart,
  endpointLabel as modelEndpointLabel,
  formatParameterValue,
  isBreadboardDefinition,
  isSignalGeneratorDefinition,
  logicGateTypeOf,
  partLabel as formatPartLabel,
  resolveDeviceParts,
  type ElectricalKind,
  type ElectricalPortInfo,
  type ResolvedPartInfo,
} from '../model'

export type SchematicSymbolKind = ElectricalKind | 'generic' | 'signal-generator'

export type SchematicPinSide = 'left' | 'right' | 'top' | 'bottom'

export interface SchematicPin {
  key: string
  portId: string
  label: string
  purpose: string
  nodeId: Id | null
  nodeIndex: number | null
  target: Target
  side: SchematicPinSide
  x: number
  y: number
  bodyEdgeX: number
  bodyEdgeY: number
}

export interface SchematicParameter {
  key: string
  label: string
  value: string
}

export interface SchematicComponent {
  key: string
  target: Target
  branchId: Id | null
  label: string
  description: string
  kind: SchematicSymbolKind
  symbolText: string
  body: { x: number; y: number; width: number; height: number }
  pins: SchematicPin[]
  parameters: SchematicParameter[]
  annotation: string
}

export interface SchematicWire {
  nodeId: Id
  nodeIndex: number
  d: string
  hub: { x: number; y: number } | null
  pinCount: number
}

export interface SchematicNodeSummary {
  id: Id
  index: number
  endpoints: Endpoint[]
  label: string
}

export interface SchematicLayout {
  width: number
  height: number
  components: SchematicComponent[]
  wires: SchematicWire[]
  nodes: SchematicNodeSummary[]
}

interface ComponentDraft {
  key: string
  target: Target
  branchId: Id | null
  label: string
  description: string
  kind: SchematicSymbolKind
  symbolText: string
  definition: DeviceDefinition
  parameters: ParametersMap
  parametersList: SchematicParameter[]
  ports: ElectricalPortInfo[]
  depth: Depth
  width: number
  height: number
}

const DEPTH_LABELS: Readonly<Record<Depth, string>> = {
  basic: '基础档',
  standard: '标准档',
  advanced: '进阶档',
}

const LOGIC_GATE_LABELS: Readonly<Record<LogicGateType, string>> = {
  and: '与门',
  or: '或门',
  not: '非门',
  nand: '与非门',
  nor: '或非门',
  xor: '异或门',
  xnor: '同或门',
}

function supplyModeNote(kind: SchematicSymbolKind, depth: Depth): string | null {
  if (kind === 'opamp') {
    return depth === 'basic'
      ? '基础档内置 ±12 V 供电（V+ / V- 无需外接线）'
      : `${DEPTH_LABELS[depth]}需外接 V+ / V- 电源（漏接时运放输出无效）`
  }
  if (isDigitalChipKind(kind)) {
    return depth === 'basic'
      ? '基础档内置 3.3 V 供电（VCC / GND 无需外接线）'
      : `${DEPTH_LABELS[depth]}需外接 VCC / GND 电源（漏接时芯片输出无效）`
  }
  return null
}

function logicGateTypeText(gate: LogicGateType): string {
  return `${LOGIC_GATE_LABELS[gate]}（${gate}）`
}

function supplyPinPurpose(
  kind: 'opamp' | DigitalChipKind,
  portId: string,
  depth: Depth,
): string | null {
  if (kind === 'opamp') {
    if (portId === 'V+') {
      return depth === 'basic'
        ? '正电源（基础档内置 +12 V，无需外接线）'
        : `正电源（${DEPTH_LABELS[depth]}需外接 V+）`
    }
    if (portId === 'V-') {
      return depth === 'basic'
        ? '负电源（基础档内置 -12 V，无需外接线）'
        : `负电源（${DEPTH_LABELS[depth]}需外接 V-）`
    }
    return null
  }
  if (portId === 'VCC') {
    return depth === 'basic'
      ? '逻辑电源正（基础档内置 3.3 V，无需外接线）'
      : `逻辑电源正（${DEPTH_LABELS[depth]}需外接 VCC）`
  }
  if (portId === 'GND') {
    return depth === 'basic'
      ? '逻辑地（基础档内置，无需外接线）'
      : `逻辑地（${DEPTH_LABELS[depth]}需外接 GND）`
  }
  return null
}

function pinPurpose(
  kind: SchematicSymbolKind,
  portId: string,
  depth: Depth,
  parameters: ParametersMap,
): string {
  if (isDigitalChipKind(kind) || kind === 'opamp') {
    const supply = supplyPinPurpose(kind, portId, depth)
    if (supply !== null) return supply
  }

  switch (kind) {
    case 'diode':
      if (portId === 'anode') return '阳极（正向电流流入）'
      if (portId === 'cathode') return '阴极（正向电流流出）'
      break
    case 'npn':
      if (portId === 'B') return '基极（控制输入）'
      if (portId === 'C') return '集电极（集电极电流流入）'
      if (portId === 'E') return '发射极（电流流出）'
      break
    case 'opamp':
      if (portId === 'IN+') return '同相输入'
      if (portId === 'IN-') return '反相输入'
      if (portId === 'OUT') return '输出（输出电流流出）'
      break
    case 'logic-gate': {
      const gate = logicGateTypeOf(parameters)
      if (portId === 'A') return '输入 A'
      if (portId === 'B') return gate === 'not' ? '未使用（非门不使用 B）' : '输入 B'
      if (portId === 'Y') return '输出 Y'
      break
    }
    case 'd-flip-flop':
      if (portId === 'D') return '数据输入 D'
      if (portId === 'CLK') return '时钟输入 CLK（上升沿触发）'
      if (portId === 'Q') return '同相输出 Q'
      if (portId === 'QN') return '反相输出 QN'
      break
    case 'counter-2bit':
      if (portId === 'CLK') return '时钟输入 CLK（上升沿递增）'
      if (portId === 'RST') return '异步复位 RST（高电平有效）'
      if (portId === 'Q0') return '输出 Q0（低位 LSB）'
      if (portId === 'Q1') return '输出 Q1（高位）'
      break
    case 'decoder-2to4':
      if (portId === 'A0') return '地址输入 A0（低位）'
      if (portId === 'A1') return '地址输入 A1（高位）'
      if (/^Y[0-3]$/.test(portId)) return `输出 ${portId}（选中一路高电平）`
      break
    case 'signal-generator':
      if (portId === 'OUT') return '波形输出'
      if (portId === 'GND') return '参考地'
      break
    case 'voltage-source':
      if (portId === '+' || portId === 'pos' || portId === 'positive') return '正输出'
      if (portId === '-' || portId === '−' || portId === 'neg' || portId === 'negative') return '负输出'
      if (portId === 'gnd' || portId === 'GND') return '保护地'
      break
    case 'led':
      if (portId === 'anode') return '阳极（LED 正向电流流入）'
      if (portId === 'cathode') return '阴极（LED 正向电流流出）'
      break
    default:
      break
  }
  return portId
}

function symbolSize(
  kind: SchematicSymbolKind,
  pinCount: number,
): { width: number; height: number } | null {
  switch (kind) {
    case 'resistor':
    case 'capacitor':
    case 'inductor':
    case 'voltage-source':
    case 'signal-generator':
    case 'current-source':
    case 'led':
    case 'diode':
    case 'dc-motor':
    case 'switch':
    case 'voltmeter':
    case 'ammeter':
      return { width: 118, height: 54 }
    case 'ground':
      return { width: 92, height: 46 }
    case 'potentiometer':
      return { width: 122, height: 80 }
    case 'npn':
      return { width: 118, height: 86 }
    case 'opamp':
      return { width: 150, height: 108 }
    case 'logic-gate':
      return { width: 172, height: 114 }
    case 'd-flip-flop':
      return { width: 184, height: 122 }
    case 'counter-2bit':
      return { width: 184, height: 122 }
    case 'decoder-2to4':
      return { width: 196, height: 146 }
    default: {
      if (pinCount > 4) {
        return { width: 186, height: Math.max(84, Math.ceil(pinCount / 2) * 22 + 38) }
      }
      return { width: 150, height: Math.max(58, Math.ceil(pinCount / 2) * 18 + 30) }
    }
  }
}

function symbolTextOf(kind: SchematicSymbolKind, parameters: ParametersMap): string {
  switch (kind) {
    case 'logic-gate':
      return logicGateTypeOf(parameters).toUpperCase()
    case 'd-flip-flop':
      return 'D 触发器'
    case 'counter-2bit':
      return '2 位计数器'
    case 'decoder-2to4':
      return '2→4 译码器'
    default:
      return ''
  }
}

function collectParameters(part: ResolvedPartInfo): SchematicParameter[] {
  const list: SchematicParameter[] = []
  for (const [key, declaration] of Object.entries(part.definition.parameters)) {
    const value = part.parameters[key] ?? declaration.value
    const { unit, scale } = parameterDisplay(declaration.unit)
    const display = typeof value === 'number' ? value * scale : value
    const option = declaration.options?.find(item => item.value === value)
    list.push({
      key,
      label: parameterLabel(key),
      value: option?.label ?? formatParameterValue(display, unit),
    })
  }
  return list
}

function draftParameters(
  part: ResolvedPartInfo,
  kind: SchematicSymbolKind,
  depth: Depth,
): SchematicParameter[] {
  const parameters = collectParameters(part)
  const supply = supplyModeNote(kind, depth)
  if (supply) parameters.unshift({ key: 'supplyMode', label: '供电方式', value: supply })
  return parameters
}

function pinLabelText(pin: ElectricalPortInfo): string {
  return pin.target.portId
}

function draftComponent(
  part: ResolvedPartInfo,
  branchId: Id | null,
  depth: Depth,
): ComponentDraft | null {
  if (isBreadboardDefinition(part.definition, depth)) return null
  const ports = electricalPortsOfPart(part)
  if (ports.length === 0) return null
  const kindValue = electricalKindOf(part.definition, depth)
  if (kindValue === 'breadboard') return null
  let kind: SchematicSymbolKind
  if (kindValue === undefined || kindValue === 'unmodeled') {
    kind = 'generic'
  } else if (kindValue === 'voltage-source' && isSignalGeneratorDefinition(part.definition, depth)) {
    kind = 'signal-generator'
  } else {
    kind = kindValue
  }
  const size = symbolSize(kind, ports.length)
  const width = size?.width ?? 150
  const height = size?.height ?? 56
  const target: Target = {
    deviceId: part.deviceId,
    partPath: [...part.partPath],
  }
  const baseDescription =
    part.definition.annotations.find((item) => item.partPath.length === 0)?.text ??
    part.definition.annotations[0]?.text ??
    part.definition.ref.assetId
  const notes: string[] = []
  if (kind === 'logic-gate') {
    notes.push(`逻辑门类型：${logicGateTypeText(logicGateTypeOf(part.parameters))}`)
  }
  const supplyNote = supplyModeNote(kind, depth)
  if (supplyNote !== null) notes.push(`供电方式：${supplyNote}`)
  const description = notes.length > 0 ? `${baseDescription}；${notes.join('；')}` : baseDescription
  return {
    key: branchId ?? `part:${formatPartLabel(target)}`,
    target,
    branchId,
    label: formatPartLabel(target),
    description,
    kind,
    symbolText: symbolTextOf(kind, part.parameters),
    definition: part.definition,
    parameters: part.parameters,
    parametersList: draftParameters(part, kind, depth),
    ports,
    depth,
    width,
    height,
  }
}

function symbolPinSide(
  kind: SchematicSymbolKind,
  portId: string,
): SchematicPinSide | null {
  switch (kind) {
    case 'diode':
      if (portId === 'anode') return 'left'
      if (portId === 'cathode') return 'right'
      return null
    case 'npn':
      if (portId === 'B') return 'left'
      if (portId === 'C') return 'top'
      if (portId === 'E') return 'bottom'
      return null
    case 'opamp':
      if (portId === 'IN+' || portId === 'IN-') return 'left'
      if (portId === 'OUT') return 'right'
      if (portId === 'V+') return 'top'
      if (portId === 'V-') return 'bottom'
      return null
    case 'logic-gate':
      if (portId === 'A' || portId === 'B') return 'left'
      if (portId === 'Y') return 'right'
      if (portId === 'VCC') return 'top'
      if (portId === 'GND') return 'bottom'
      return null
    case 'd-flip-flop':
      if (portId === 'D' || portId === 'CLK') return 'left'
      if (portId === 'Q' || portId === 'QN') return 'right'
      if (portId === 'VCC') return 'top'
      if (portId === 'GND') return 'bottom'
      return null
    case 'counter-2bit':
      if (portId === 'CLK' || portId === 'RST') return 'left'
      if (portId === 'Q0' || portId === 'Q1') return 'right'
      if (portId === 'VCC') return 'top'
      if (portId === 'GND') return 'bottom'
      return null
    case 'decoder-2to4':
      if (portId === 'A0' || portId === 'A1') return 'left'
      if (/^Y[0-3]$/.test(portId)) return 'right'
      if (portId === 'VCC') return 'top'
      if (portId === 'GND') return 'bottom'
      return null
    default:
      return null
  }
}

function isSimpleSideKind(kind: SchematicSymbolKind): boolean {
  switch (kind) {
    case 'resistor':
    case 'capacitor':
    case 'inductor':
    case 'voltage-source':
    case 'signal-generator':
    case 'current-source':
    case 'led':
    case 'diode':
    case 'dc-motor':
    case 'switch':
    case 'voltmeter':
    case 'ammeter':
    case 'ground':
      return true
    default:
      return false
  }
}

function sidesForDraft(draft: ComponentDraft): SchematicPinSide[] {
  const ports = draft.ports
  const explicit = ports.map((port) => symbolPinSide(draft.kind, port.target.portId))
  if (ports.length && explicit.every((side) => side !== null)) {
    return explicit as SchematicPinSide[]
  }

  const isPot = draft.kind === 'potentiometer' && ports.length === 3
  const simple = isSimpleSideKind(draft.kind) && draft.kind !== 'potentiometer'
  const sides: SchematicPinSide[] = []
  if (simple && ports.length >= 2) {
    sides.push('left', 'right')
    for (let index = 2; index < ports.length; index += 1) sides.push('bottom')
  } else if (isPot) {
    sides.push('left', 'right', 'bottom')
  } else {
    const leftCount = Math.ceil(ports.length / 2)
    for (let index = 0; index < ports.length; index += 1) {
      sides.push(index < leftCount ? 'left' : 'right')
    }
  }
  return sides
}

function assignPinSides(
  draft: ComponentDraft,
  body: { x: number; y: number; width: number; height: number },
  endpointToNode: ReadonlyMap<string, Id>,
  nodeIndex: ReadonlyMap<Id, number>,
): SchematicPin[] {
  const pins: SchematicPin[] = []
  const ports = draft.ports
  const sides = sidesForDraft(draft)
  const indicesBySide: Record<SchematicPinSide, number[]> = {
    left: [],
    right: [],
    top: [],
    bottom: [],
  }
  sides.forEach((side, index) => {
    indicesBySide[side].push(index)
  })

  const padding = Math.min(24, Math.max(14, body.height * 0.18))
  const yForSlot = (slot: number, count: number): number => {
    if (count <= 1) return body.y + body.height / 2
    return body.y + padding + ((body.height - padding * 2) * slot) / (count - 1)
  }
  const yForPin = (index: number, side: SchematicPinSide, portId: string): number => {
    if (draft.kind === 'opamp') {
      if (portId === 'IN+') return body.y + body.height * 0.3
      if (portId === 'IN-') return body.y + body.height * 0.7
    }
    const list = indicesBySide[side]
    return yForSlot(list.indexOf(index), list.length)
  }
  const xForTopBottom = (index: number, side: 'top' | 'bottom'): number => {
    const list = indicesBySide[side]
    const slot = list.indexOf(index)
    if (list.length <= 1) {
      if (draft.kind === 'npn') return body.x + body.width * 0.68
      if (draft.kind === 'opamp') return body.x + body.width * 0.56
      return body.x + body.width * 0.5
    }
    return body.x + padding + ((body.width - padding * 2) * slot) / (list.length - 1)
  }

  ports.forEach((port, index) => {
    const side = sides[index] ?? 'left'
    const portId = port.target.portId
    const nodeId = endpointToNode.get(port.key) ?? null
    let x = body.x
    let y = body.y + body.height / 2
    let edgeX = body.x
    let edgeY = y
    if (side === 'left') {
      y = yForPin(index, side, portId)
      x = body.x - 24
      edgeX = body.x
      edgeY = y
    } else if (side === 'right') {
      y = yForPin(index, side, portId)
      x = body.x + body.width + 24
      edgeX = body.x + body.width
      edgeY = y
    } else if (side === 'top') {
      x = xForTopBottom(index, side)
      y = body.y - 24
      edgeX = x
      edgeY = body.y
    } else {
      x = xForTopBottom(index, side)
      y = body.y + body.height + 24
      edgeX = x
      edgeY = body.y + body.height
    }
    const target: Target = {
      deviceId: port.target.deviceId,
      partPath: [...port.target.partPath],
      portId: port.target.portId,
    }
    pins.push({
      key: port.key,
      portId,
      label: pinLabelText(port),
      purpose: pinPurpose(draft.kind, portId, draft.depth, draft.parameters),
      nodeId,
      nodeIndex: nodeId !== null ? nodeIndex.get(nodeId) ?? null : null,
      target,
      side,
      x,
      y,
      bodyEdgeX: edgeX,
      bodyEdgeY: edgeY,
    })
  })
  return pins
}

interface Point {
  x: number
  y: number
}

function roundPoint(point: Point): Point {
  return { x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 }
}

function pathFromSegments(segments: Array<[Point, Point]>): string {
  const parts: string[] = []
  for (const [a, b] of segments) {
    parts.push(`M ${a.x.toFixed(1)} ${a.y.toFixed(1)} L ${b.x.toFixed(1)} ${b.y.toFixed(1)}`)
  }
  return parts.join(' ')
}

function routePinToHub(pin: SchematicPin, hub: Point, lane: number, segments: Array<[Point, Point]>): void {
  const start = roundPoint({ x: pin.x, y: pin.y })
  if (pin.side === 'top') {
    const laneY = start.y - (16 + lane * 4)
    const p1 = roundPoint({ x: start.x, y: laneY })
    const p2 = roundPoint({ x: hub.x, y: laneY })
    segments.push([start, p1], [p1, p2], [p2, hub])
    return
  }
  if (pin.side === 'bottom') {
    const laneY = start.y + 16 + lane * 4
    const p1 = roundPoint({ x: start.x, y: laneY })
    const p2 = roundPoint({ x: hub.x, y: laneY })
    segments.push([start, p1], [p1, p2], [p2, hub])
    return
  }
  const dir = pin.side === 'left' ? -1 : 1
  const laneX = start.x + dir * (16 + lane * 4)
  const p1 = roundPoint({ x: laneX, y: start.y })
  const p2 = roundPoint({ x: laneX, y: hub.y })
  segments.push([start, p1], [p1, p2], [p2, hub])
}

export function buildSchematicLayout(
  network: Network,
  design: ExperimentDesign,
  definitions: Map<string, DeviceDefinition>,
): SchematicLayout {
  const endpointToNode = new Map<string, Id>()
  const nodeIndex = new Map<Id, number>()
  const nodes: SchematicNodeSummary[] = []
  network.nodes.forEach((node, index) => {
    nodeIndex.set(node.id, index + 1)
    for (const endpoint of node.endpoints) {
      endpointToNode.set(endpointKey(endpoint), node.id)
    }
    const primary = node.endpoints[0]
    nodes.push({
      id: node.id,
      index: index + 1,
      endpoints: [...node.endpoints],
      label:
        primary === undefined
          ? `N${index + 1}`
          : `N${index + 1} · ${modelEndpointLabel(primary)}${node.endpoints.length > 1 ? ` 等 ${node.endpoints.length} 端` : ''}`,
    })
  })

  const parts = resolveDeviceParts(design, definitions)
  const branchByPart = new Map<string, Id>()
  for (const branch of network.branches) {
    branchByPart.set(`${branch.device.deviceId}\u0000${branch.device.partPath.join('\u0000')}`, branch.id)
  }

  const drafts: ComponentDraft[] = []
  for (const part of parts) {
    const branchId = branchByPart.get(`${part.deviceId}\u0000${part.partPath.join('\u0000')}`) ?? null
    const draft = draftComponent(part, branchId, design.depth)
    if (draft !== null) drafts.push(draft)
  }
  drafts.sort((a, b) => a.key.localeCompare(b.key))

  const columns = drafts.length > 1 ? 2 : 1
  const columnWidth = 336
  const rowGap = 120
  const margin = 40
  const labelReserve = 64
  const rows: Array<{ items: ComponentDraft[]; top: number; height: number }> = []
  let cursorY = margin
  for (let index = 0; index < drafts.length; index += columns) {
    const items = drafts.slice(index, index + columns)
    const height = Math.max(...items.map((item) => item.height))
    rows.push({ items, top: cursorY, height })
    cursorY += height + rowGap
  }
  const contentBottom =
    rows.length === 0 ? margin : rows[rows.length - 1]!.top + rows[rows.length - 1]!.height
  const layoutHeight = Math.max(280, contentBottom + labelReserve + margin)
  const layoutWidth = Math.max(460, margin * 2 + columnWidth * columns)

  const components: SchematicComponent[] = []
  const pinsByNode = new Map<Id, SchematicPin[]>()
  for (const row of rows) {
    row.items.forEach((draft, columnIndex) => {
      const body = {
        x: margin + columnIndex * columnWidth + (columnWidth - draft.width) / 2,
        y: row.top + (row.height - draft.height) / 2,
        width: draft.width,
        height: draft.height,
      }
      const pins = assignPinSides(draft, body, endpointToNode, nodeIndex)
      for (const pin of pins) {
        if (pin.nodeId === null) continue
        const list = pinsByNode.get(pin.nodeId) ?? []
        list.push(pin)
        pinsByNode.set(pin.nodeId, list)
      }
      components.push({
        key: draft.key,
        target: draft.target,
        branchId: draft.branchId,
        label: draft.label,
        description: draft.description,
        kind: draft.kind,
        symbolText: draft.symbolText,
        body,
        pins,
        parameters: draft.parametersList,
        annotation: draft.description,
      })
    })
  }

  const wires: SchematicWire[] = []
  for (const node of nodes) {
    const pins = pinsByNode.get(node.id) ?? []
    if (pins.length < 2) continue
    const hubPoint =
      pins.length === 2
        ? {
            x: (pins[0]!.x + pins[1]!.x) / 2,
            y: (pins[0]!.y + pins[1]!.y) / 2,
          }
        : {
            x: pins.reduce((sum, pin) => sum + pin.x, 0) / pins.length,
            y: pins.reduce((sum, pin) => sum + pin.y, 0) / pins.length,
          }
    const hub = roundPoint(hubPoint)
    const segments: Array<[Point, Point]> = []
    pins.forEach((pin, index) => routePinToHub(pin, hub, index, segments))
    wires.push({
      nodeId: node.id,
      nodeIndex: node.index,
      d: pathFromSegments(segments),
      hub,
      pinCount: pins.length,
    })
  }

  return {
    width: layoutWidth,
    height: layoutHeight,
    components,
    wires,
    nodes,
  }
}

export function componentPrimaryValue(component: SchematicComponent): string {
  const preferredKeys = [
    'resistanceOhm', 'capacitanceF', 'inductanceH', 'frequencyHz', 'setVoltageV',
    'nominalVoltageV', 'forwardVoltageV', 'ratedVoltageV', 'gate', 'currentGain',
    'openLoopGain', 'initialQ', 'ioVoltageV', 'closed', 'resistance', 'voltage',
  ]
  for (const key of preferredKeys) {
    const entry = component.parameters.find(parameter => parameter.key === key)
    if (entry) return entry.value
  }
  return ''
}
