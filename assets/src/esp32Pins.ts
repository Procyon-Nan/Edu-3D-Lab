import type { Vec3 } from '@edu/contracts'
import type { PinCapability } from './types'
import { quatMul, rotationX, rotationY, type Quat } from './pose'

export interface Esp32PinDefinition {
  id: string
  label: string
  kind: PinCapability['kind']
  side: 'left' | 'right'
  index: number
  capabilities: PinCapability
}

const LEFT_PINS: Array<[string, string, PinCapability['kind']]> = [
  ['3V3', '3V3', 'power'],
  ['EN', 'EN', 'enable'],
  ['IO36', 'VP', 'gpio'],
  ['IO39', 'VN', 'gpio'],
  ['IO34', '34', 'gpio'],
  ['IO35', '35', 'gpio'],
  ['IO32', '32', 'gpio'],
  ['IO33', '33', 'gpio'],
  ['IO25', '25', 'gpio'],
  ['IO26', '26', 'gpio'],
  ['IO27', '27', 'gpio'],
  ['IO14', '14', 'gpio'],
  ['IO12', '12', 'gpio'],
  ['GND-1', 'GND', 'ground'],
  ['IO13', '13', 'gpio'],
  ['IO9', 'SD2', 'reserved'],
  ['IO10', 'SD3', 'reserved'],
  ['IO11', 'CMD', 'reserved'],
  ['5V', '5V', 'power'],
]

const RIGHT_PINS: Array<[string, string, PinCapability['kind']]> = [
  ['GND-2', 'GND', 'ground'],
  ['IO23', '23', 'gpio'],
  ['IO22', '22', 'gpio'],
  ['IO1', 'TX', 'gpio'],
  ['IO3', 'RX', 'gpio'],
  ['IO21', '21', 'gpio'],
  ['GND-3', 'GND', 'ground'],
  ['IO19', '19', 'gpio'],
  ['IO18', '18', 'gpio'],
  ['IO5', '5', 'gpio'],
  ['IO17', '17', 'gpio'],
  ['IO16', '16', 'gpio'],
  ['IO4', '4', 'gpio'],
  ['IO0', '0', 'gpio'],
  ['IO2', '2', 'gpio'],
  ['IO15', '15', 'gpio'],
  ['IO8', 'SD1', 'reserved'],
  ['IO7', 'SD0', 'reserved'],
  ['IO6', 'CLK', 'reserved'],
]

function capability(id: string, kind: PinCapability['kind']): PinCapability {
  const inputOnly = id === 'IO36' || id === 'IO39' || id === 'IO34' || id === 'IO35'
  const result: PinCapability = {
    kind,
    input: kind === 'gpio' || kind === 'enable' || kind === 'reserved',
    output: kind === 'gpio' && !inputOnly,
    pwm: kind === 'gpio' && !inputOnly,
    inputOnly,
    strapping: ['IO0', 'IO2', 'IO5', 'IO12', 'IO15'].includes(id),
  }
  const adc1: Record<string, number> = { IO36: 0, IO39: 3, IO32: 4, IO33: 5, IO34: 6, IO35: 7 }
  const adc2: Record<string, number> = {
    IO4: 0,
    IO0: 1,
    IO2: 2,
    IO15: 3,
    IO13: 4,
    IO12: 5,
    IO14: 6,
    IO27: 7,
    IO25: 8,
    IO26: 9,
  }
  if (adc1[id] !== undefined) {
    result.adc = { unit: 'ADC1', channel: adc1[id] }
  } else if (adc2[id] !== undefined) {
    result.adc = { unit: 'ADC2', channel: adc2[id] }
  }
  if (id === 'IO25') {
    result.dac = 1
  }
  if (id === 'IO26') {
    result.dac = 2
  }
  const touch: Record<string, number> = {
    IO4: 0,
    IO0: 1,
    IO2: 2,
    IO15: 3,
    IO13: 4,
    IO12: 5,
    IO14: 6,
    IO27: 7,
    IO33: 8,
    IO32: 9,
  }
  if (touch[id] !== undefined) {
    result.touch = touch[id]
  }
  if (id === 'IO21') {
    result.i2c = ['SDA']
  }
  if (id === 'IO22') {
    result.i2c = ['SCL']
  }
  if (id === 'IO23') {
    result.spi = ['MOSI']
  }
  if (id === 'IO19') {
    result.spi = ['MISO']
  }
  if (id === 'IO18') {
    result.spi = ['SCK']
  }
  if (id === 'IO5') {
    result.spi = ['CS']
  }
  if (id === 'IO1') {
    result.uart = [{ controller: 0, role: 'TX' }]
  }
  if (id === 'IO3') {
    result.uart = [{ controller: 0, role: 'RX' }]
  }
  if (id === 'IO17') {
    result.uart = [{ controller: 2, role: 'TX' }]
  }
  if (id === 'IO16') {
    result.uart = [{ controller: 2, role: 'RX' }]
  }
  if (kind === 'reserved') {
    result.note = 'WROOM-32 模组内部 SPI Flash 占用引脚，不作为通用 GPIO。'
  }
  if (inputOnly) {
    result.note = '仅输入引脚，无内部上拉/下拉，支持 ADC1。'
  }
  return result
}

export const ESP32_PIN_DEFINITIONS: Esp32PinDefinition[] = [
  ...LEFT_PINS.map(([id, label, kind], index) => ({
    id,
    label,
    kind,
    side: 'left' as const,
    index,
    capabilities: capability(id, kind),
  })),
  ...RIGHT_PINS.map(([id, label, kind], index) => ({
    id,
    label,
    kind,
    side: 'right' as const,
    index,
    capabilities: capability(id, kind),
  })),
]

export function esp32PinPosition(side: 'left' | 'right', index: number): Vec3 {
  return [side === 'left' ? -0.0127 : 0.0127, 0.0095, -0.02286 + index * 0.00254]
}

export function topTextRotation(): Quat {
  return rotationX(-Math.PI / 2)
}

export function sideTextRotation(): Quat {
  return quatMul(rotationX(-Math.PI / 2), rotationY(Math.PI / 2))
}
