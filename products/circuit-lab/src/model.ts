import type {
  AssetRef,
  Depth,
  DeviceDefinition,
  DeviceInstance,
  DigitalChipKind,
  LogicGateType,
  Endpoint,
  ExperimentDesign,
  Id,
  ParametersMap,
  PartOverride,
  Pose,
  PortSpec,
  Target,
  Vec3,
} from '@edu/contracts'
import { endpointKey } from './channels'

export type ElectricalKind =
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'voltage-source'
  | 'current-source'
  | 'led'
  | 'diode'
  | 'npn'
  | 'opamp'
  | DigitalChipKind
  | 'dc-motor'
  | 'potentiometer'
  | 'switch'
  | 'board'
  | 'breadboard'
  | 'ground'
  | 'voltmeter'
  | 'ammeter'

const MODEL_ALIASES: Readonly<Record<string, ElectricalKind>> = {
  resistor: 'resistor',
  capacitor: 'capacitor',
  inductor: 'inductor',
  'voltage-source': 'voltage-source',
  'dc-voltage-source': 'voltage-source',
  vsource: 'voltage-source',
  'signal-generator': 'voltage-source',
  'bench-supply': 'voltage-source',
  'battery-pack': 'voltage-source',
  'current-source': 'current-source',
  isource: 'current-source',
  led: 'led',
  diode: 'diode',
  npn: 'npn',
  opamp: 'opamp',
  'logic-gate': 'logic-gate',
  'd-flip-flop': 'd-flip-flop',
  'counter-2bit': 'counter-2bit',
  'decoder-2to4': 'decoder-2to4',
  'dc-motor': 'dc-motor',
  motor: 'dc-motor',
  potentiometer: 'potentiometer',
  pot: 'potentiometer',
  switch: 'switch',
  board: 'board',
  esp32: 'board',
  microcontroller: 'board',
  breadboard: 'breadboard',
  ground: 'ground',
  gnd: 'ground',
  voltmeter: 'voltmeter',
  ammeter: 'ammeter',
}

const UNMODELED_FAMILIES: ReadonlySet<string> = new Set([
  'tcrt5000',
  'tb6612',
  'color-sensor',
  'servo-sg90',
  'robot-arm',
])

export interface ResolvedPartInfo {
  deviceId: Id
  device: DeviceInstance
  partPath: string[]
  definition: DeviceDefinition
  parameters: ParametersMap
  local: Pose
  world: Pose
}

export interface ElectricalPortInfo {
  key: string
  target: RequiredEndpoint
  spec: PortSpec
  local: Pose
  world: Pose
  part: ResolvedPartInfo
}

export interface RequiredEndpoint {
  deviceId: Id
  partPath: string[]
  portId: string
}

export function definitionKey(ref: AssetRef): string {
  return `${ref.assetId}\u0000${ref.version}`
}

export function buildDefinitionIndex(
  definitions: readonly DeviceDefinition[],
): Map<string, DeviceDefinition> {
  const index = new Map<string, DeviceDefinition>()
  for (const definition of definitions) {
    index.set(definitionKey(definition.ref), definition)
  }
  return index
}

export function modelFamilyOf(assetId: string): string {
  const normalized = assetId.trim().toLowerCase()
  const match =
    /^electrical-(.+)-(?:basic|standard|advanced)$/.exec(normalized) ??
    /^electrical-(.+)$/.exec(normalized)
  return match === null ? normalized : match[1] ?? normalized
}

export function electricalKindOfAsset(assetId: string): ElectricalKind | 'unmodeled' | undefined {
  const family = modelFamilyOf(assetId)
  if (Object.prototype.hasOwnProperty.call(MODEL_ALIASES, family)) {
    return MODEL_ALIASES[family]
  }
  if (UNMODELED_FAMILIES.has(family)) return 'unmodeled'
  return undefined
}

export function electricalKindOf(
  definition: DeviceDefinition,
  depth: Depth,
): ElectricalKind | 'unmodeled' | undefined {
  const ref = definition.models[depth]?.electrical
  if (ref === undefined) return undefined
  return electricalKindOfAsset(ref.assetId)
}

function modelRefFamilyOf(ref: AssetRef | undefined): string | undefined {
  if (ref === undefined) return undefined
  const normalized = ref.assetId.trim().toLowerCase()
  const match =
    /^(?:behavior|electrical|mechanical)-(.+)-(?:basic|standard|advanced)$/.exec(normalized) ??
    /^(?:behavior|electrical|mechanical)-(.+)$/.exec(normalized)
  return match?.[1] ?? normalized
}

export function isSignalGeneratorDefinition(
  definition: DeviceDefinition,
  depth: Depth,
): boolean {
  const model = definition.models[depth]
  if (model === undefined) return false
  return (
    modelRefFamilyOf(model.electrical) === 'signal-generator' ||
    modelRefFamilyOf(model.behavior) === 'signal-generator'
  )
}

export function logicGateTypeOf(parameters: ParametersMap): LogicGateType {
  return parameters.gate as LogicGateType
}

export function isBreadboardDefinition(definition: DeviceDefinition, depth: Depth): boolean {
  if (electricalKindOf(definition, depth) === 'breadboard') return true
  const ids = new Set(definition.ports.filter((port) => port.kind === 'electrical').map((port) => port.id))
  return ids.has('a1') && ids.has('j63') && ids.has('rail-top-pos-1')
}

export function cloneTarget(target: Target): Target {
  const copy: Target = { deviceId: target.deviceId, partPath: [...target.partPath] }
  if (target.portId !== undefined) copy.portId = target.portId
  return copy
}

export function cloneEndpoint(endpoint: Endpoint): Endpoint {
  return {
    deviceId: endpoint.deviceId,
    partPath: [...endpoint.partPath],
    portId: endpoint.portId,
  }
}

export function targetOfEndpoint(endpoint: Endpoint): Target {
  return {
    deviceId: endpoint.deviceId,
    partPath: [...endpoint.partPath],
    portId: endpoint.portId,
  }
}

export function endpointOfTarget(target: Target): Endpoint | null {
  if (target.portId === undefined) return null
  return {
    deviceId: target.deviceId,
    partPath: [...target.partPath],
    portId: target.portId,
  }
}

export function sameTarget(a: Target | null, b: Target | null): boolean {
  if (a === b) return true
  if (a === null || b === null) return false
  if (a.deviceId !== b.deviceId || a.portId !== b.portId) return false
  if (a.partPath.length !== b.partPath.length) return false
  return a.partPath.every((segment, index) => segment === b.partPath[index])
}

export function samePartTarget(a: Pick<Target, 'deviceId' | 'partPath'>, b: Pick<Target, 'deviceId' | 'partPath'>): boolean {
  if (a.deviceId !== b.deviceId) return false
  if (a.partPath.length !== b.partPath.length) return false
  return a.partPath.every((segment, index) => segment === b.partPath[index])
}

export function targetLabel(target: Target): string {
  const device = target.partPath.length > 0 ? `${target.deviceId}.${target.partPath.join('.')}` : target.deviceId
  return target.portId === undefined ? device : `${device}.${target.portId}`
}

export function partLabel(target: Pick<Target, 'deviceId' | 'partPath'>): string {
  return target.partPath.length > 0 ? `${target.deviceId}.${target.partPath.join('.')}` : target.deviceId
}

export function endpointLabel(endpoint: Endpoint): string {
  return targetLabel(targetOfEndpoint(endpoint))
}

export function defaultParameters(definition: DeviceDefinition): ParametersMap {
  const parameters: ParametersMap = {}
  for (const [key, declaration] of Object.entries(definition.parameters)) {
    parameters[key] = declaration.value
  }
  return parameters
}

export function isElectricalPort(port: PortSpec): port is Extract<PortSpec, { kind: 'electrical' }> {
  return port.kind === 'electrical'
}

interface Quat {
  x: number
  y: number
  z: number
  w: number
}

function quatOf(rotation: [number, number, number, number]): Quat {
  return { x: rotation[0], y: rotation[1], z: rotation[2], w: rotation[3] }
}

function rotateVec(q: Quat, v: Vec3): Vec3 {
  const ix = q.w * v[0] + q.y * v[2] - q.z * v[1]
  const iy = q.w * v[1] + q.z * v[0] - q.x * v[2]
  const iz = q.w * v[2] + q.x * v[1] - q.y * v[0]
  const iw = -q.x * v[0] - q.y * v[1] - q.z * v[2]
  return [
    ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  ]
}

function quatMultiply(a: Quat, b: Quat): [number, number, number, number] {
  return [
    a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  ]
}

export function composePose(parent: Pose, child: Pose): Pose {
  const rotated = rotateVec(quatOf(parent.rotation), child.position)
  return {
    position: [
      parent.position[0] + rotated[0],
      parent.position[1] + rotated[1],
      parent.position[2] + rotated[2],
    ],
    rotation: quatMultiply(quatOf(parent.rotation), quatOf(child.rotation)),
  }
}

function buildOverrideIndex(overrides: readonly PartOverride[] | undefined): Map<string, PartOverride> {
  const index = new Map<string, PartOverride>()
  for (const override of overrides ?? []) {
    index.set(JSON.stringify(override.partPath), override)
  }
  return index
}

function requireDefinition(
  definitions: Map<string, DeviceDefinition>,
  ref: AssetRef,
): DeviceDefinition {
  const definition = definitions.get(definitionKey(ref))
  if (definition === undefined) {
    throw new Error(`未提供设备定义 ${ref.assetId}@${ref.version}`)
  }
  return definition
}

function appendPartTree(
  device: DeviceInstance,
  definition: DeviceDefinition,
  partPath: string[],
  parameters: ParametersMap,
  local: Pose,
  parentWorld: Pose,
  overrides: Map<string, PartOverride>,
  definitions: Map<string, DeviceDefinition>,
  output: ResolvedPartInfo[],
): void {
  const world = composePose(parentWorld, local)
  const part: ResolvedPartInfo = {
    deviceId: device.id,
    device,
    partPath: [...partPath],
    definition,
    parameters,
    local,
    world,
  }
  output.push(part)

  for (const child of definition.parts) {
    const childPath = [...partPath, child.key]
    const override = overrides.get(JSON.stringify(childPath))
    if (override !== undefined && override.part === null) continue
    const childRef = override?.part?.definition ?? child.definition
    const childDefinition = requireDefinition(definitions, childRef)
    const childLocal = override?.part?.local ?? child.local
    const childParameters: ParametersMap = {
      ...defaultParameters(childDefinition),
      ...(override?.part?.parameters ?? {}),
    }
    appendPartTree(
      device,
      childDefinition,
      childPath,
      childParameters,
      childLocal,
      world,
      overrides,
      definitions,
      output,
    )
  }
}

export function resolveDeviceParts(
  design: ExperimentDesign,
  definitions: Map<string, DeviceDefinition>,
): ResolvedPartInfo[] {
  const result: ResolvedPartInfo[] = []
  const identity: Pose = { position: [0, 0, 0], rotation: [0, 0, 0, 1] }
  for (const device of design.devices) {
    const rootDefinition = requireDefinition(definitions, device.definition)
    const rootParameters: ParametersMap = {
      ...defaultParameters(rootDefinition),
      ...device.parameters,
    }
    const overrides = buildOverrideIndex(device.partOverrides)
    appendPartTree(
      device,
      rootDefinition,
      [],
      rootParameters,
      device.transform,
      identity,
      overrides,
      definitions,
      result,
    )
  }
  return result
}

export function resolveDevicePart(
  design: ExperimentDesign,
  definitions: Map<string, DeviceDefinition>,
  target: Pick<Target, 'deviceId' | 'partPath'>,
): ResolvedPartInfo | null {
  const parts = resolveDeviceParts(design, definitions)
  return parts.find((part) => samePartTarget(part, target)) ?? null
}

export function electricalPortsOfPart(part: ResolvedPartInfo): ElectricalPortInfo[] {
  const ports: ElectricalPortInfo[] = []
  for (const spec of part.definition.ports) {
    if (!isElectricalPort(spec)) continue
    const endpoint: RequiredEndpoint = {
      deviceId: part.deviceId,
      partPath: [...part.partPath],
      portId: spec.id,
    }
    ports.push({
      key: endpointKey(endpoint),
      target: endpoint,
      spec,
      local: spec.local,
      world: composePose(part.world, spec.local),
      part,
    })
  }
  return ports
}

export function resolveElectricalPorts(
  design: ExperimentDesign,
  definitions: Map<string, DeviceDefinition>,
): ElectricalPortInfo[] {
  const ports: ElectricalPortInfo[] = []
  for (const part of resolveDeviceParts(design, definitions)) {
    ports.push(...electricalPortsOfPart(part))
  }
  return ports
}

export function nearestElectricalPort(
  ports: readonly ElectricalPortInfo[],
  point: Vec3,
  maxDistance: number,
): ElectricalPortInfo | null {
  let best: ElectricalPortInfo | null = null
  let bestDistance = maxDistance
  for (const port of ports) {
    const dx = port.world.position[0] - point[0]
    const dy = port.world.position[1] - point[1]
    const dz = port.world.position[2] - point[2]
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (distance <= bestDistance) {
      best = port
      bestDistance = distance
    }
  }
  return best
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function safeFilePart(value: string): string {
  const cleaned = value.replace(/[\\/:*?"<>|]/g, '_').trim()
  return cleaned.length > 0 ? cleaned : 'circuit-lab'
}

export function formatParameterValue(value: string | number | boolean, unit?: string): string {
  if (typeof value === 'number') {
    const text = Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(6)))
    return unit === undefined || unit.length === 0 ? text : `${text} ${unit}`
  }
  if (typeof value !== 'boolean') return value
  return value ? '开' : '关'
}
