import type { AssetEntry, ColliderSpec, Depth, DeviceDefinition, Pose, Vec3 } from '@edu/contracts'

export type DetailLevel = 'low' | 'medium' | 'high'
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }

export interface AssetManifestEntry extends AssetEntry {
  source: string
  models?: DeviceDefinition['models']
}

export interface ModelAsset<TSpec> {
  assetId: string
  depth: Depth
  family: string
  kind: 'behavior' | 'electrical' | 'mechanical'
  payload: TSpec
  source: string
}

export interface TerminalSpec {
  portId: string
  role:
    | 'power-positive'
    | 'power-negative'
    | 'ground'
    | 'signal'
    | 'analog'
    | 'pwm'
    | 'enable'
    | 'motor-positive'
    | 'motor-negative'
    | 'passive'
  polarity?: 'positive' | 'negative' | 'bidirectional'
  nominalVoltageV?: number
  description?: string
}

export interface PinCapability {
  kind: 'gpio' | 'power' | 'ground' | 'enable' | 'reserved'
  input: boolean
  output: boolean
  pwm: boolean
  inputOnly: boolean
  strapping: boolean
  adc?: { unit: 'ADC1' | 'ADC2'; channel: number }
  dac?: number
  touch?: number
  i2c?: ('SDA' | 'SCL')[]
  spi?: ('MOSI' | 'MISO' | 'SCK' | 'CS')[]
  uart?: { controller: number; role: 'TX' | 'RX' }[]
  note?: string
}

export interface BreadboardNetSpec {
  id: string
  kind: 'terminal-column' | 'power-rail'
  ports: string[]
}

export type ElectricalModelSpec = {
  assetId: string
  depth: Depth
  name: string
  model: string
  kind:
    | 'board'
    | 'breadboard'
    | 'resistor'
    | 'capacitor'
    | 'inductor'
    | 'switch'
    | 'potentiometer'
    | 'led'
    | 'dc-source'
    | 'signal-generator'
    | 'battery'
    | 'dc-motor'
    | 'sensor-module'
    | 'motor-driver'
    | 'servo'
    | 'arm-controller'
    | 'diode'
    | 'npn'
    | 'opamp'
    | 'logic-gate'
    | 'd-flip-flop'
    | 'counter-2bit'
    | 'decoder-2to4'
  terminals: TerminalSpec[]
  parameters: Record<string, unknown>
  data: Record<string, unknown>
}

export type BehaviorModelSpec = {
  assetId: string
  depth: Depth
  name: string
  model: string
  kind:
    | 'board'
    | 'breadboard'
    | 'passive'
    | 'capacitor'
    | 'inductor'
    | 'switch'
    | 'potentiometer'
    | 'led-indicator'
    | 'power-supply'
    | 'signal-generator'
    | 'battery'
    | 'dc-motor'
    | 'wheel'
    | 'drive-module'
    | 'reflectance-sensor'
    | 'motor-driver'
    | 'chassis'
    | 'track'
    | 'conveyor'
    | 'color-sensor'
    | 'robot-arm'
    | 'arm-link'
    | 'servo'
    | 'workpiece'
    | 'sorting-bin'
    | 'work-surface'
    | 'diode'
    | 'npn'
    | 'opamp'
    | 'logic-gate'
    | 'd-flip-flop'
    | 'counter-2bit'
    | 'decoder-2to4'
  inputs: string[]
  outputs: string[]
  data: Record<string, unknown>
}

export type { ColliderSpec } from '@edu/contracts'

export interface MechanicalJointSpec {
  id: string
  kind: 'fixed' | 'revolute' | 'prismatic'
  bodyA: string
  bodyB: string
  axis: Vec3
  anchor: Vec3
  portA?: string
  portB?: string
  limits?: { min: number; max: number }
  maxEffortN?: number
  damping?: number
}

export interface MechanicalModelSpec {
  assetId: string
  depth: Depth
  name: string
  model: string
  kind:
    | 'rigid-body'
    | 'static-body'
    | 'motor'
    | 'jointed-link'
    | 'arm-base'
    | 'wheel'
    | 'drive-module'
    | 'sensor'
    | 'board'
    | 'conveyor'
    | 'track'
    | 'container'
    | 'servo'
  massKg: number
  static: boolean
  centerOfMass: Vec3
  inertiaKgm2?: Vec3
  materialProperties: {
    friction: number
    restitution: number
  }
  colliders: ColliderSpec[]
  joints: MechanicalJointSpec[]
  data: Record<string, unknown>
}

export interface MaterialSpec {
  id: string
  name: string
  surface: 'metal' | 'plastic' | 'rubber' | 'glass' | 'pcb' | 'paper' | 'acrylic' | 'lacquer'
  baseColor: string
  metalness: number
  roughness: number
  opacity: number
  clearcoat: number
  clearcoatRoughness: number
  emissive: string
  emissiveIntensity: number
  texture: 'solid' | 'matte' | 'brushed' | 'grid' | 'carbon' | 'tread'
}

export interface PrimitiveShape {
  kind: 'box' | 'cylinder' | 'sphere' | 'ring'
  size?: Vec3
  radius?: number
  height?: number
  axis?: 'x' | 'y' | 'z'
  innerRadius?: number
  outerRadius?: number
  startAngle?: number
  endAngle?: number
}

export interface VisualPrimitive {
  id: string
  shape: PrimitiveShape
  local: Pose
  materialId: string
  minDetail?: DetailLevel
}

export interface VisualLabel {
  id: string
  text: string
  position: Vec3
  rotation: [number, number, number, number]
  heightM: number
  materialId?: string
  minDetail?: DetailLevel
}

export interface VisualIndicator {
  id: string
  position: Vec3
  shape: 'box' | 'sphere'
  size: Vec3
  color: string
  binding: string
  minDetail?: DetailLevel
}

export interface VisualModelSpec {
  assetId: string
  deviceId: string
  name: string
  units: 'm'
  bounds: { min: Vec3; max: Vec3 }
  portPresentation: 'pins' | 'sockets' | 'holes' | 'terminals' | 'binding-posts' | 'none'
  primitives: VisualPrimitive[]
  labels: VisualLabel[]
  indicators: VisualIndicator[]
}

export interface DisplayTierSpec {
  id: DetailLevel
  detail: DetailLevel
  shadows: boolean
  maxTextureSize: number
  pixelRatioCap: number
  labelDensity: 'essential' | 'standard' | 'all'
  maxLodTriangles: number
  description: string
}

export interface LibrarySpec {
  assetId: string
  name: string
  runtime: 'micropython' | 'arduino' | 'blocks'
  modules: string[]
  notes: string
}

export interface DeviceVisualScripts {
  visualAssetId: string
  modelAssetIds: string[]
}
