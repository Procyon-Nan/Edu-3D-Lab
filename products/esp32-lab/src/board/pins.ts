import type { PortSpec } from '@edu/contracts'

export type PinKind = 'gpio' | 'power' | 'ground' | 'enable' | 'other'

export interface PinCapabilities {
  input: boolean
  output: boolean
  pwm: boolean
  inputOnly: boolean
  reserved: boolean
  strapping: boolean
  adc1: number | null
  adc2: number | null
  dac: number | null
  touch: number | null
}

export interface PinMeta {
  kind: PinKind
  number: number | null
  displayName: string
  alias: string | null
  capabilities: PinCapabilities
  roles: string[]
  note: string
}

export interface BoardPin {
  id: string
  port: PortSpec
  meta: PinMeta
}

const GPIO_PORT_PATTERN = /^(?:io|gpio|g)(\d+)$/i

const PIN_ALIASES: Readonly<Record<number, string>> = {
  36: 'VP',
  39: 'VN',
  1: 'TX',
  3: 'RX',
  9: 'SD2',
  10: 'SD3',
  11: 'CMD',
  8: 'SD1',
  7: 'SD0',
  6: 'CLK',
}

const INPUT_ONLY = new Set([34, 35, 36, 39])
const FLASH_RESERVED = new Set([6, 7, 8, 9, 10, 11])
const STRAPPING = new Set([0, 2, 5, 12, 15])

const ADC1_CHANNELS: Readonly<Record<number, number>> = {
  36: 0,
  37: 1,
  38: 2,
  39: 3,
  32: 4,
  33: 5,
  34: 6,
  35: 7,
}

const ADC2_CHANNELS: Readonly<Record<number, number>> = {
  4: 0,
  0: 1,
  2: 2,
  15: 3,
  13: 4,
  12: 5,
  14: 6,
  27: 7,
  25: 8,
  26: 9,
}

const DAC_CHANNELS: Readonly<Record<number, number>> = {
  25: 1,
  26: 2,
}

const TOUCH_CHANNELS: Readonly<Record<number, number>> = {
  4: 0,
  0: 1,
  2: 2,
  15: 3,
  13: 4,
  12: 5,
  14: 6,
  27: 7,
  33: 8,
  32: 9,
}

const PIN_ROLES: Readonly<Record<number, readonly string[]>> = {
  21: ['I2C SDA'],
  22: ['I2C SCL'],
  23: ['SPI MOSI'],
  19: ['SPI MISO'],
  18: ['SPI SCK'],
  5: ['SPI CS'],
  1: ['UART0 TX'],
  3: ['UART0 RX'],
  17: ['UART2 TX'],
  16: ['UART2 RX'],
}

export function gpioNumberOfPort(portId: string): number | null {
  const match = GPIO_PORT_PATTERN.exec(portId)
  if (match === null) return null
  const value = Number(match[1])
  return Number.isInteger(value) ? value : null
}

export function describePin(port: PortSpec): PinMeta {
  const number = gpioNumberOfPort(port.id)
  if (number !== null) {
    const caps: PinCapabilities = {
      input: true,
      output: !INPUT_ONLY.has(number) && !FLASH_RESERVED.has(number),
      pwm: !INPUT_ONLY.has(number) && !FLASH_RESERVED.has(number),
      inputOnly: INPUT_ONLY.has(number),
      reserved: FLASH_RESERVED.has(number),
      strapping: STRAPPING.has(number),
      adc1: ADC1_CHANNELS[number] ?? null,
      adc2: ADC2_CHANNELS[number] ?? null,
      dac: DAC_CHANNELS[number] ?? null,
      touch: TOUCH_CHANNELS[number] ?? null,
    }
    const roles = [...(PIN_ROLES[number] ?? [])]
    const alias = PIN_ALIASES[number] ?? null
    let note = '通用输入输出引脚。'
    if (caps.reserved) {
      note = 'WROOM-32 模组内部 SPI Flash 占用引脚，不作为通用 GPIO。'
    } else if (caps.inputOnly) {
      note = '仅输入引脚，无内部上拉/下拉，支持 ADC1。'
    } else if (caps.strapping) {
      note = '启动配置（strapping）引脚，复位时的电平影响启动模式。'
    }
    return {
      kind: 'gpio',
      number,
      displayName: `IO${number}`,
      alias,
      capabilities: caps,
      roles,
      note,
    }
  }

  const upper = port.id.toUpperCase()
  if (/^GND(?:\b|[-_0-9])/.test(upper)) {
    return {
      kind: 'ground',
      number: null,
      displayName: port.id,
      alias: null,
      capabilities: emptyCapabilities(),
      roles: [],
      note: '接地引脚。',
    }
  }
  if (/^(?:3V3|3\.3V|VCC|5V|VBUS|VIN)\b/.test(upper)) {
    const voltage = upper.startsWith('5V') || upper.includes('5V') ? '5 V' : '3.3 V'
    return {
      kind: 'power',
      number: null,
      displayName: port.id,
      alias: null,
      capabilities: emptyCapabilities(),
      roles: [],
      note: `${voltage} 电源引脚。`,
    }
  }
  if (upper === 'EN') {
    return {
      kind: 'enable',
      number: null,
      displayName: port.id,
      alias: null,
      capabilities: emptyCapabilities(),
      roles: [],
      note: '芯片复位使能输入。',
    }
  }
  return {
    kind: 'other',
    number: null,
    displayName: port.id,
    alias: null,
    capabilities: emptyCapabilities(),
    roles: [],
    note: '设备端口。',
  }
}

function emptyCapabilities(): PinCapabilities {
  return {
    input: false,
    output: false,
    pwm: false,
    inputOnly: false,
    reserved: false,
    strapping: false,
    adc1: null,
    adc2: null,
    dac: null,
    touch: null,
  }
}

function roleShortLabel(role: string): string {
  if (role === 'I2C SDA') return 'SDA'
  if (role === 'I2C SCL') return 'SCL'
  if (role === 'SPI MOSI') return 'MOSI'
  if (role === 'SPI MISO') return 'MISO'
  if (role === 'SPI SCK') return 'SCK'
  if (role === 'SPI CS') return 'CS'
  if (role === 'UART0 TX') return 'TX0'
  if (role === 'UART0 RX') return 'RX0'
  if (role === 'UART2 TX') return 'TX2'
  if (role === 'UART2 RX') return 'RX2'
  return role
}

export function pinShortTags(meta: PinMeta): string[] {
  const tags: string[] = []
  for (const role of meta.roles) tags.push(roleShortLabel(role))
  if (meta.capabilities.reserved) tags.push('Flash')
  if (meta.capabilities.inputOnly) tags.push('仅输入')
  if (meta.capabilities.adc1 !== null) tags.push('ADC1')
  else if (meta.capabilities.adc2 !== null) tags.push('ADC2')
  if (meta.capabilities.dac !== null) tags.push(`DAC${meta.capabilities.dac}`)
  if (meta.capabilities.pwm) tags.push('PWM')
  if (meta.capabilities.strapping) tags.push('STRAP')
  if (tags.length === 0 && meta.kind === 'enable') tags.push('EN')
  return tags
}

export function pinFullTags(meta: PinMeta): string[] {
  const tags: string[] = [...meta.roles]
  const caps = meta.capabilities
  if (caps.reserved) tags.push('Flash 保留')
  if (caps.inputOnly) tags.push('仅输入')
  if (caps.adc1 !== null) tags.push(`ADC1 通道 ${caps.adc1}`)
  else if (caps.adc2 !== null) tags.push(`ADC2 通道 ${caps.adc2}`)
  if (caps.dac !== null) tags.push(`DAC ${caps.dac}`)
  if (caps.touch !== null) tags.push(`TOUCH ${caps.touch}`)
  if (caps.pwm) tags.push('PWM')
  if (caps.strapping) tags.push('启动配置')
  if (tags.length === 0 && caps.input && caps.output) tags.push('GPIO')
  return tags
}

export interface BoardBusPin {
  role: string
  pin: BoardPin
}

export interface BoardBusGroup {
  id: string
  name: string
  pins: BoardBusPin[]
}

const BUS_SPECS: ReadonlyArray<{
  id: string
  name: string
  pins: ReadonlyArray<readonly [string, number]>
}> = [
  { id: 'i2c', name: 'I2C', pins: [['SDA', 21], ['SCL', 22]] },
  { id: 'spi', name: 'SPI', pins: [['MOSI', 23], ['MISO', 19], ['SCK', 18], ['CS', 5]] },
  { id: 'uart0', name: 'UART0', pins: [['TX', 1], ['RX', 3]] },
  { id: 'uart2', name: 'UART2', pins: [['TX', 17], ['RX', 16]] },
]

export function boardBusGroups(pins: readonly BoardPin[]): BoardBusGroup[] {
  const byNumber = new Map<number, BoardPin>()
  for (const pin of pins) {
    if (pin.meta.number !== null) byNumber.set(pin.meta.number, pin)
  }
  const groups: BoardBusGroup[] = []
  for (const spec of BUS_SPECS) {
    const entries: BoardBusPin[] = []
    for (const [role, number] of spec.pins) {
      const pin = byNumber.get(number)
      if (pin) entries.push({ role, pin })
    }
    if (entries.length > 0) groups.push({ id: spec.id, name: spec.name, pins: entries })
  }
  return groups
}
