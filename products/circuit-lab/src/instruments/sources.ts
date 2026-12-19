import type {
  Depth,
  DeviceDefinition,
  Endpoint,
  ExperimentDesign,
  Id,
  Network,
  Target,
} from '@edu/contracts'
import { digitalSignalPortIds, isDigitalChipKind, supportsBranchCurrent } from '@edu/contracts'
import {
  adcChannel,
  branchCurrentChannel,
  digitalChannel,
  endpointKey,
  ledBrightnessChannel,
  nodeVoltageChannel,
  pwmChannel,
} from '../channels'
import {
  electricalKindOf,
  electricalPortsOfPart,
  isBreadboardDefinition,
  partLabel,
  resolveDeviceParts,
  samePartTarget,
  targetLabel,
  type ElectricalKind,
} from '../model'

export type AnalogSourceKind = 'voltage' | 'current' | 'pwm' | 'adc' | 'brightness'

export interface AnalogSource {
  channelId: Id
  label: string
  unit: string
  kind: AnalogSourceKind
  nodeId?: Id
  branchId?: Id
  target?: Target
}

export interface DigitalSource {
  channelId: Id
  label: string
  target: Target
  boardLabel: string
  portId: string
}

export interface NodeOption {
  id: Id
  index: number
  endpoints: Endpoint[]
  label: string
  primaryEndpoint: Endpoint
}

export interface BranchOption {
  id: Id
  index: number
  target: Target
  label: string
  kind: ElectricalKind | 'unmodeled' | 'generic'
  nodes: Id[]
  supportsCurrent: boolean
  portIds: string[]
}

export interface SourceCatalog {
  analog: AnalogSource[]
  digital: DigitalSource[]
  nodes: NodeOption[]
  branches: BranchOption[]
  endpointToNode: Map<string, Id>
  nodeById: Map<Id, NodeOption>
  branchById: Map<Id, BranchOption>
}

function definitionOfPart(
  part: ReturnType<typeof resolveDeviceParts>[number],
): DeviceDefinition {
  return part.definition
}

function branchPortIds(
  branch: Network['branches'][number],
  part: ReturnType<typeof resolveDeviceParts>[number],
  endpointToNode: ReadonlyMap<string, Id>,
): string[] {
  const portIds: string[] = []
  for (const port of electricalPortsOfPart(part)) {
    const nodeId = endpointToNode.get(port.key)
    if (nodeId !== undefined && branch.nodes.includes(nodeId)) {
      portIds.push(port.target.portId)
    }
  }
  return portIds
}

function branchCurrentLabel(kind: ElectricalKind | undefined, label: string): string {
  switch (kind) {
    case 'diode':
      return `支路电流 ${label}（正向）`
    case 'npn':
      return `支路电流 ${label}（集电极流入）`
    case 'opamp':
      return `支路电流 ${label}（输出流出）`
    default:
      return `支路电流 ${label}`
  }
}

export function buildSourceCatalog(
  network: Network | null,
  design: ExperimentDesign,
  definitions: Map<string, DeviceDefinition>,
): SourceCatalog {
  const analog: AnalogSource[] = []
  const digital: DigitalSource[] = []
  const nodes: NodeOption[] = []
  const branches: BranchOption[] = []
  const endpointToNode = new Map<string, Id>()
  const nodeById = new Map<Id, NodeOption>()
  const branchById = new Map<Id, BranchOption>()
  if (network === null) {
    return {
      analog,
      digital,
      nodes,
      branches,
      endpointToNode,
      nodeById,
      branchById,
    }
  }

  const parts = resolveDeviceParts(design, definitions)
  const depth: Depth = design.depth
  const breadboardPortKeys = new Set<string>()
  for (const part of parts) {
    if (!isBreadboardDefinition(part.definition, depth)) continue
    for (const port of electricalPortsOfPart(part)) breadboardPortKeys.add(port.key)
  }

  network.nodes.forEach((node, index) => {
    const endpoints = node.endpoints
    for (const endpoint of endpoints) endpointToNode.set(endpointKey(endpoint), node.id)
    const primary = endpoints.find((endpoint) => !breadboardPortKeys.has(endpointKey(endpoint))) ?? endpoints[0]
    if (primary === undefined) return
    const label = `N${index + 1} · ${targetLabel(primary)}${endpoints.length > 1 ? ` 等 ${endpoints.length} 端` : ''}`
    const option: NodeOption = {
      id: node.id,
      index: index + 1,
      endpoints: [...endpoints],
      label,
      primaryEndpoint: { ...primary, partPath: [...primary.partPath] },
    }
    nodes.push(option)
    nodeById.set(node.id, option)
    analog.push({
      channelId: nodeVoltageChannel(node.id),
      label: `N${index + 1} ${targetLabel(primary)} 电压`,
      unit: 'V',
      kind: 'voltage',
      nodeId: node.id,
    })
  })

  network.branches.forEach((branch, index) => {
    const part = parts.find((candidate) => samePartTarget(candidate, branch.device))
    if (part === undefined) return
    const definition = definitionOfPart(part)
    const kind = electricalKindOf(definition, depth)
    const portIds = branchPortIds(branch, part, endpointToNode)
    const supportsCurrent = kind !== undefined && kind !== 'unmodeled' && supportsBranchCurrent(kind)
    const option: BranchOption = {
      id: branch.id,
      index: index + 1,
      target: { ...branch.device, partPath: [...branch.device.partPath] },
      label: partLabel(branch.device),
      kind: kind ?? 'generic',
      nodes: [...branch.nodes],
      supportsCurrent,
      portIds,
    }
    branches.push(option)
    branchById.set(branch.id, option)

    if (supportsCurrent) {
      analog.push({
        channelId: branchCurrentChannel(branch.id),
        label: branchCurrentLabel(kind, partLabel(branch.device)),
        unit: 'A',
        kind: 'current',
        branchId: branch.id,
        target: option.target,
      })
    }

    if (kind === 'led') {
      analog.push({
        channelId: ledBrightnessChannel(branch.device),
        label: `LED 亮度 ${partLabel(branch.device)}`,
        unit: '1',
        kind: 'brightness',
        target: option.target,
      })
    }

    const boardLabel = partLabel(branch.device)
    function addDigital(portId: Id) {
      const target = { ...branch.device, portId }
      digital.push({
        channelId: digitalChannel(target),
        label: `${boardLabel}.${portId}`,
        target,
        boardLabel,
        portId,
      })
    }
    if (branch.boardPins) {
      for (const portId of branch.boardPins.digital) addDigital(portId)
      for (const portId of branch.boardPins.pwm) {
        const target = { ...branch.device, portId }
        analog.push({
          channelId: pwmChannel(target),
          label: `PWM 占空比 ${boardLabel}.${portId}`,
          unit: '1',
          kind: 'pwm',
          target,
        })
      }
      for (const portId of branch.boardPins.adc) {
        const target = { ...branch.device, portId }
        analog.push({
          channelId: adcChannel(target),
          label: `ADC 电压 ${boardLabel}.${portId}`,
          unit: 'V',
          kind: 'adc',
          target,
        })
      }
    }
    if (kind && isDigitalChipKind(kind)) {
      for (const portId of digitalSignalPortIds(kind, portIds, part.parameters)) addDigital(portId)
    }
  })

  return {
    analog,
    digital,
    nodes,
    branches,
    endpointToNode,
    nodeById,
    branchById,
  }
}

export function endpointNodeId(
  catalog: SourceCatalog,
  endpoint: Endpoint,
): Id | undefined {
  return catalog.endpointToNode.get(endpointKey(endpoint))
}
