import type { AssetRef } from '@edu/contracts'
import type { BoardInfo } from '../board/discover'
import type { BoardPin } from '../board/pins'
import type { TextLanguage } from './languages'

export interface ExamplePinOption {
  value: string
  label: string
}

export interface ResolvedExample {
  id: string
  title: string
  description: string
  pinLabel: string | null
  pinOptions: ExamplePinOption[]
  build(pinPortId: string | null): string | null
}

export function lockedLibraryFor(board: BoardInfo, language: TextLanguage): AssetRef | undefined {
  const token = language === 'micropython' ? 'micropython' : 'arduino'
  return board.libraries.find((ref) => ref.assetId.toLowerCase().includes(token))
}

function gpioPins(board: BoardInfo, predicate: (pin: BoardPin) => boolean): BoardPin[] {
  return board.pins.filter(
    (pin) => pin.meta.kind === 'gpio' && pin.meta.number !== null && predicate(pin),
  )
}

function pinOption(pin: BoardPin): ExamplePinOption {
  const alias = pin.meta.alias ? ` / ${pin.meta.alias}` : ''
  return { value: pin.id, label: `${pin.meta.displayName}${alias}` }
}

function outputPins(board: BoardInfo): BoardPin[] {
  return gpioPins(board, (pin) => pin.meta.capabilities.output)
}

function pwmPins(board: BoardInfo): BoardPin[] {
  return gpioPins(board, (pin) => pin.meta.capabilities.pwm)
}

function adcPins(board: BoardInfo): BoardPin[] {
  const all = gpioPins(
    board,
    (pin) => pin.meta.capabilities.adc1 !== null || pin.meta.capabilities.adc2 !== null,
  )
  return [
    ...all.filter((pin) => pin.meta.capabilities.inputOnly),
    ...all.filter((pin) => !pin.meta.capabilities.inputOnly),
  ]
}

function findGpio(board: BoardInfo, number: number): BoardPin | undefined {
  return board.pins.find((pin) => pin.meta.number === number)
}

function selectedPin(pins: readonly BoardPin[], portId: string | null): BoardPin | null {
  if (portId === null) return null
  return pins.find((pin) => pin.id === portId) ?? null
}

export function buildExamples(board: BoardInfo, language: TextLanguage): ResolvedExample[] {
  if (language === 'micropython') return micropythonExamples(board)
  return arduinoExamples(board)
}

function micropythonExamples(board: BoardInfo): ResolvedExample[] {
  const outputs = outputPins(board)
  const pwms = pwmPins(board)
  const adcs = adcPins(board)
  const sda = findGpio(board, 21)
  const scl = findGpio(board, 22)

  const examples: ResolvedExample[] = [
    {
      id: 'blink',
      title: 'GPIO 数字输出',
      description: '将选定 GPIO 配置为输出，每 500 ms 翻转一次电平。',
      pinLabel: '输出引脚',
      pinOptions: outputs.map(pinOption),
      build(portId) {
        const pin = selectedPin(outputs, portId)
        if (!pin || pin.meta.number === null) return null
        return [
          'from machine import Pin',
          'import time',
          '',
          `led = Pin(${pin.meta.number}, Pin.OUT)`,
          '',
          'while True:',
          '    led.value(1)',
          '    time.sleep_ms(500)',
          '    led.value(0)',
          '    time.sleep_ms(500)',
          '',
        ].join('\n')
      },
    },
    {
      id: 'pwm',
      title: 'PWM 调光输出',
      description: '以 1 kHz 输出 PWM，占空比在 0–65535 之间循环变化。',
      pinLabel: 'PWM 引脚',
      pinOptions: pwms.map(pinOption),
      build(portId) {
        const pin = selectedPin(pwms, portId)
        if (!pin || pin.meta.number === null) return null
        return [
          'from machine import Pin, PWM',
          'import time',
          '',
          `pwm = PWM(Pin(${pin.meta.number}), freq=1000, duty_u16=0)`,
          'level = 0',
          '',
          'while True:',
          '    level = (level + 4096) % 65536',
          '    pwm.duty_u16(level)',
          '    time.sleep_ms(20)',
          '',
        ].join('\n')
      },
    },
    {
      id: 'adc',
      title: 'ADC 采样',
      description: '读取选定 ADC 输入，并以 16 位数值打印采样结果。',
      pinLabel: 'ADC 输入引脚',
      pinOptions: adcs.map(pinOption),
      build(portId) {
        const pin = selectedPin(adcs, portId)
        if (!pin || pin.meta.number === null) return null
        return [
          'from machine import ADC, Pin',
          'import time',
          '',
          `adc = ADC(Pin(${pin.meta.number}))`,
          'adc.atten(ADC.ATTN_11DB)',
          'adc.width(ADC.WIDTH_12BIT)',
          '',
          'while True:',
          '    print(adc.read_u16())',
          '    time.sleep_ms(100)',
          '',
        ].join('\n')
      },
    },
  ]

  if (sda && scl && sda.meta.number !== null && scl.meta.number !== null) {
    const sdaNumber = sda.meta.number
    const sclNumber = scl.meta.number
    examples.push({
      id: 'i2c-scan',
      title: 'I2C 地址扫描',
      description: '使用默认 I2C 引脚扫描总线上的设备地址。',
      pinLabel: null,
      pinOptions: [],
      build() {
        return [
          'from machine import I2C, Pin',
          '',
          `i2c = I2C(0, scl=Pin(${sclNumber}), sda=Pin(${sdaNumber}), freq=100000)`,
          'print([hex(address) for address in i2c.scan()])',
          '',
        ].join('\n')
      },
    })
  }

  return examples
}

function arduinoExamples(board: BoardInfo): ResolvedExample[] {
  const outputs = outputPins(board)
  const pwms = pwmPins(board)
  const adcs = adcPins(board)
  const sda = findGpio(board, 21)
  const scl = findGpio(board, 22)

  const examples: ResolvedExample[] = [
    {
      id: 'blink',
      title: 'GPIO 数字输出',
      description: '在 setup 配置输出引脚，在 loop 中每 500 ms 翻转电平。',
      pinLabel: '输出引脚',
      pinOptions: outputs.map(pinOption),
      build(portId) {
        const pin = selectedPin(outputs, portId)
        if (!pin || pin.meta.number === null) return null
        return [
          `const int LED_PIN = ${pin.meta.number};`,
          '',
          'void setup() {',
          '  pinMode(LED_PIN, OUTPUT);',
          '}',
          '',
          'void loop() {',
          '  digitalWrite(LED_PIN, HIGH);',
          '  delay(500);',
          '  digitalWrite(LED_PIN, LOW);',
          '  delay(500);',
          '}',
          '',
        ].join('\n')
      },
    },
    {
      id: 'pwm',
      title: 'PWM 调光输出',
      description: '使用 analogWrite 在 8 位占空比上往返变化。',
      pinLabel: 'PWM 引脚',
      pinOptions: pwms.map(pinOption),
      build(portId) {
        const pin = selectedPin(pwms, portId)
        if (!pin || pin.meta.number === null) return null
        return [
          `const int PWM_PIN = ${pin.meta.number};`,
          '',
          'void setup() {',
          '  pinMode(PWM_PIN, OUTPUT);',
          '}',
          '',
          'void loop() {',
          '  for (int level = 0; level <= 255; level += 5) {',
          '    analogWrite(PWM_PIN, level);',
          '    delay(20);',
          '  }',
          '}',
          '',
        ].join('\n')
      },
    },
    {
      id: 'adc',
      title: 'ADC 采样',
      description: '读取选定 ADC 输入，并经串口输出 12 位采样值。',
      pinLabel: 'ADC 输入引脚',
      pinOptions: adcs.map(pinOption),
      build(portId) {
        const pin = selectedPin(adcs, portId)
        if (!pin || pin.meta.number === null) return null
        return [
          `const int ADC_PIN = ${pin.meta.number};`,
          '',
          'void setup() {',
          '  Serial.begin(115200);',
          '}',
          '',
          'void loop() {',
          '  int raw = analogRead(ADC_PIN);',
          '  Serial.println(raw);',
          '  delay(100);',
          '}',
          '',
        ].join('\n')
      },
    },
  ]

  if (sda && scl && sda.meta.number !== null && scl.meta.number !== null) {
    const sdaNumber = sda.meta.number
    const sclNumber = scl.meta.number
    examples.push({
      id: 'i2c-scan',
      title: 'I2C 地址扫描',
      description: '使用 Wire 扫描总线上的设备地址并经串口输出。',
      pinLabel: null,
      pinOptions: [],
      build() {
        return [
          '#include <Wire.h>',
          '',
          'void setup() {',
          '  Serial.begin(115200);',
          `  Wire.begin(${sdaNumber}, ${sclNumber});`,
          '}',
          '',
          'void loop() {',
          '  for (byte address = 1; address < 127; address++) {',
          '    Wire.beginTransmission(address);',
          '    if (Wire.endTransmission() == 0) {',
          '      Serial.print("I2C 0x");',
          '      Serial.println(address, HEX);',
          '    }',
          '  }',
          '  delay(1000);',
          '}',
          '',
        ].join('\n')
      },
    })
  }

  return examples
}
