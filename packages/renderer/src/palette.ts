import type { DeviceDefinition } from '@edu/contracts'
import type { DetailLevel } from './types'

export interface DetailTier {
  rank: number
  shadows: boolean
  maxTextureSize: number
  pixelRatioCap: number
  radialSegments: number
  shadowMapSize: number
}

export const DETAIL_TIERS: Record<DetailLevel, DetailTier> = {
  low: {
    rank: 0,
    shadows: false,
    maxTextureSize: 512,
    pixelRatioCap: 1,
    radialSegments: 12,
    shadowMapSize: 512,
  },
  medium: {
    rank: 1,
    shadows: true,
    maxTextureSize: 1024,
    pixelRatioCap: 1.5,
    radialSegments: 20,
    shadowMapSize: 1024,
  },
  high: {
    rank: 2,
    shadows: true,
    maxTextureSize: 2048,
    pixelRatioCap: 2,
    radialSegments: 32,
    shadowMapSize: 2048,
  },
}

export function detailRank(detail: DetailLevel | undefined): number {
  if (detail === undefined) return 0
  return DETAIL_TIERS[detail].rank
}

export function visibleAtDetail(detail: DetailLevel, minDetail: DetailLevel | undefined): boolean {
  return detailRank(minDetail) <= DETAIL_TIERS[detail].rank
}

export interface MaterialSpec {
  color: string
  metalness: number
  roughness: number
  opacity?: number
  clearcoat?: number
  clearcoatRoughness?: number
  emissive?: string
  emissiveIntensity?: number
}

const material = (
  color: string,
  metalness: number,
  roughness: number,
  extra: Partial<MaterialSpec> = {},
): MaterialSpec => ({ color, metalness, roughness, ...extra })

export const BUILTIN_MATERIALS: Record<string, MaterialSpec> = {
  'fr4-green': material('#0c7a43', 0.05, 0.46, { clearcoat: 0.28, clearcoatRoughness: 0.34 }),
  'fr4-dark': material('#172832', 0.08, 0.44, { clearcoat: 0.2, clearcoatRoughness: 0.38 }),
  'pcb-blue': material('#155cae', 0.05, 0.44, { clearcoat: 0.22, clearcoatRoughness: 0.36 }),
  'pcb-red': material('#a62a22', 0.05, 0.46, { clearcoat: 0.22, clearcoatRoughness: 0.36 }),
  'pcb-driver-blue': material('#125fc9', 0.06, 0.42, { clearcoat: 0.28, clearcoatRoughness: 0.32 }),
  'pad-gold': material('#d9b23c', 1, 0.26),
  'copper-bare': material('#b87333', 1, 0.32),
  'aluminum-brushed': material('#bcc2c8', 0.95, 0.33),
  'anodized-blue': material('#1d4f9e', 0.72, 0.34, { clearcoat: 0.22, clearcoatRoughness: 0.36 }),
  'steel-zinc': material('#8d97a1', 0.9, 0.4),
  'steel-dark': material('#3b4147', 0.85, 0.48),
  'brass-gold': material('#c9a13b', 1, 0.3),
  'solder-silver': material('#c9cfd5', 0.95, 0.24),
  'silkscreen-white': material('#f4f6f2', 0, 0.75),
  'plastic-black': material('#1b1e22', 0, 0.52, { clearcoat: 0.08, clearcoatRoughness: 0.5 }),
  'plastic-grey': material('#8e949a', 0, 0.56),
  'plastic-white': material('#eaeae4', 0, 0.5),
  'plastic-breadboard': material('#f0eee6', 0, 0.62),
  'plastic-yellow': material('#edb40e', 0, 0.46, { clearcoat: 0.14, clearcoatRoughness: 0.4 }),
  'chassis-yellow': material('#f5b406', 0.04, 0.42, { clearcoat: 0.24, clearcoatRoughness: 0.32 }),
  'chassis-blue': material('#1a63d8', 0.06, 0.4, { clearcoat: 0.3, clearcoatRoughness: 0.3 }),
  'plastic-red': material('#c8322c', 0, 0.5),
  'plastic-blue': material('#245fc0', 0, 0.48, { clearcoat: 0.12, clearcoatRoughness: 0.4 }),
  'plastic-orange': material('#e07c22', 0, 0.5),
  'plastic-green': material('#3b8f4c', 0, 0.5),
  'rubber-black': material('#141619', 0, 0.88),
  'rubber-grey': material('#565b60', 0, 0.84),
  'rubber-track-light': material('#cdd0cc', 0, 0.8),
  'acrylic-clear': material('#e8f2f2', 0, 0.18, {
    opacity: 0.35,
    clearcoat: 0.8,
    clearcoatRoughness: 0.12,
  }),
  'acrylic-smoke': material('#30363b', 0, 0.24, {
    opacity: 0.82,
    clearcoat: 0.7,
    clearcoatRoughness: 0.16,
  }),
  'ceramic-tan': material('#d4b47a', 0, 0.42, { clearcoat: 0.35, clearcoatRoughness: 0.28 }),
  'band-brown': material('#6b3e1d', 0, 0.45),
  'band-orange': material('#d76a1f', 0, 0.45),
  'band-yellow': material('#e6c42d', 0, 0.45),
  'band-green': material('#2f7d47', 0, 0.45),
  'epoxy-black': material('#17191c', 0, 0.4, { clearcoat: 0.18, clearcoatRoughness: 0.32 }),
  'led-red': material('#d8241a', 0, 0.12, {
    opacity: 0.9,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    emissive: '#ff2a1a',
    emissiveIntensity: 0.15,
  }),
  'emissive-red': material('#ff3b30', 0, 0.2, { emissive: '#ff2a1a', emissiveIntensity: 1.8 }),
  'emissive-green': material('#34d36b', 0, 0.2, { emissive: '#19d15a', emissiveIntensity: 1.6 }),
  'emissive-blue': material('#4d8cff', 0, 0.2, { emissive: '#1c5fff', emissiveIntensity: 1.5 }),
  'lcd-dark': material('#142326', 0.05, 0.2, { clearcoat: 0.9, clearcoatRoughness: 0.08 }),
  'display-text': material('#7de0d0', 0, 0.4, { emissive: '#58c8bb', emissiveIntensity: 1.1 }),
  'table-laminate': material('#d6d2c8', 0, 0.64),
  'power-red': material('#c62e27', 0, 0.44),
  'power-black': material('#1f2226', 0, 0.48),
  'power-green': material('#2f8a4a', 0, 0.48),
  'wire-red': material('#e0352b', 0, 0.44, { clearcoat: 0.16, clearcoatRoughness: 0.38 }),
  'wire-black': material('#20252d', 0, 0.46, { clearcoat: 0.14, clearcoatRoughness: 0.4 }),
  'wire-yellow': material('#f2c21a', 0, 0.44, { clearcoat: 0.16, clearcoatRoughness: 0.38 }),
  'wire-blue': material('#2267e8', 0, 0.44, { clearcoat: 0.16, clearcoatRoughness: 0.38 }),
  'wire-green': material('#1c9f56', 0, 0.44, { clearcoat: 0.16, clearcoatRoughness: 0.38 }),
  'wire-orange': material('#f07918', 0, 0.44, { clearcoat: 0.16, clearcoatRoughness: 0.38 }),
  'wire-white': material('#f2f4f5', 0, 0.44, { clearcoat: 0.16, clearcoatRoughness: 0.38 }),
  'wire-purple': material('#7c4bd8', 0, 0.44, { clearcoat: 0.16, clearcoatRoughness: 0.38 }),
  'wire-brown': material('#8b5a2b', 0, 0.44, { clearcoat: 0.16, clearcoatRoughness: 0.38 }),
  'wire-grey': material('#808a96', 0, 0.44, { clearcoat: 0.16, clearcoatRoughness: 0.38 }),
}

const WIRE_COLOR_MAP: Record<string, string> = {
  red: 'wire-red',
  black: 'wire-black',
  yellow: 'wire-yellow',
  blue: 'wire-blue',
  green: 'wire-green',
  orange: 'wire-orange',
  white: 'wire-white',
  purple: 'wire-purple',
  brown: 'wire-brown',
  grey: 'wire-grey',
  gray: 'wire-grey',
}

export function wireMaterialId(color: unknown): string {
  if (typeof color === 'string') {
    const mapped = WIRE_COLOR_MAP[color.toLowerCase()]
    if (mapped !== undefined) return mapped
    if (color.startsWith('#')) return 'wire-grey'
  }
  return 'wire-black'
}

export function wireColorHex(color: unknown): string {
  if (typeof color === 'string') {
    const key = color.toLowerCase()
    const hex: Record<string, string> = {
      red: '#e0352b',
      black: '#20252d',
      yellow: '#f2c21a',
      blue: '#2267e8',
      green: '#1c9f56',
      orange: '#f07918',
      white: '#f2f4f5',
      purple: '#7c4bd8',
      brown: '#8b5a2b',
      grey: '#808a96',
      gray: '#808a96',
    }
    if (hex[key] !== undefined) return hex[key]
    if (/^#[0-9a-f]{6}$/i.test(color)) return color
  }
  return '#20252d'
}

interface Esp32PinInfo {
  printed: string
  side: 'left' | 'right'
  index: number
  minDetail: DetailLevel
}

const LEFT_PINS: Array<[string, string]> = [
  ['3V3', '3V3'],
  ['EN', 'EN'],
  ['IO36', 'VP'],
  ['IO39', 'VN'],
  ['IO34', '34'],
  ['IO35', '35'],
  ['IO32', '32'],
  ['IO33', '33'],
  ['IO25', '25'],
  ['IO26', '26'],
  ['IO27', '27'],
  ['IO14', '14'],
  ['IO12', '12'],
  ['GND-1', 'GND'],
  ['IO13', '13'],
  ['IO9', 'SD2'],
  ['IO10', 'SD3'],
  ['IO11', 'CMD'],
  ['5V', '5V'],
]

const RIGHT_PINS: Array<[string, string]> = [
  ['GND-2', 'GND'],
  ['IO23', '23'],
  ['IO22', '22'],
  ['IO1', 'TX'],
  ['IO3', 'RX'],
  ['IO21', '21'],
  ['GND-3', 'GND'],
  ['IO19', '19'],
  ['IO18', '18'],
  ['IO5', '5'],
  ['IO17', '17'],
  ['IO16', '16'],
  ['IO4', '4'],
  ['IO0', '0'],
  ['IO2', '2'],
  ['IO15', '15'],
  ['IO8', 'SD1'],
  ['IO7', 'SD0'],
  ['IO6', 'CLK'],
]

const ESSENTIAL_PINS = new Set(['3V3', 'GND-1', '5V', 'EN', 'GND-2', 'GND-3'])

export const ESP32_PINS: ReadonlyArray<{ id: string } & Esp32PinInfo> = [
  ...LEFT_PINS.map(([id, printed], index) => ({
    id,
    printed,
    side: 'left' as const,
    index,
    minDetail: (ESSENTIAL_PINS.has(id) ? 'medium' : 'high') as DetailLevel,
  })),
  ...RIGHT_PINS.map(([id, printed], index) => ({
    id,
    printed,
    side: 'right' as const,
    index,
    minDetail: (ESSENTIAL_PINS.has(id) ? 'medium' : 'high') as DetailLevel,
  })),
]

const ESP32_PIN_MAP = new Map(ESP32_PINS.map((pin) => [pin.id, pin]))

export function portDisplayLabel(definition: DeviceDefinition, portId: string): string {
  if (definition.ref.assetId === 'esp32-devkit-v1') {
    const pin = ESP32_PIN_MAP.get(portId)
    if (pin !== undefined) {
      if (portId.startsWith('IO')) {
        return `GPIO${portId.slice(2)} · ${pin.printed}`
      }
      if (portId.startsWith('GND')) return 'GND'
      return pin.printed
    }
  }
  return portId
}

export function annotationText(
  definition: DeviceDefinition,
  partPath: readonly string[],
): string | null {
  for (const entry of definition.annotations) {
    if (entry.partPath.length !== partPath.length) continue
    if (entry.partPath.every((segment, index) => segment === partPath[index])) {
      return entry.text
    }
  }
  if (partPath.length === 0) {
    const rootAnnotation = definition.annotations.find((entry) => entry.partPath.length === 0)
    if (rootAnnotation !== undefined) return rootAnnotation.text
  }
  return null
}

type ParameterEntry = string | number | boolean | { value: string | number | boolean }
type ParameterSource = Record<string, ParameterEntry | undefined>

function readParameter(source: ParameterSource, key: string): string | number | boolean | undefined {
  const raw = source[key]
  if (raw === undefined) return undefined
  if (typeof raw === 'object') return raw.value
  return raw
}

export function numericParameter(
  parameters: ParameterSource,
  key: string,
  fallback: number,
): number {
  const value = readParameter(parameters, key)
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function firstNumericParameter(
  parameters: ParameterSource,
  keys: readonly string[],
  fallback: number,
): number {
  for (const key of keys) {
    const value = readParameter(parameters, key)
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return fallback
}
