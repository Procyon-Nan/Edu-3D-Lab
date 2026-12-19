import type { Connection, DeviceInstance, ExperimentDesign } from '@edu/contracts'
import { definitionById } from '../definitions/index'
import { sceneWire, endpoint } from '../src/assembly'
import { ROT_X_NEG_90, pose } from '../src/pose'
import { createScene } from './helpers'

const circuitProgram = `from machine import Pin, ADC, PWM
import time

# 旋钮电位器抽头接 ESP32 GPIO34（ADC1 通道 6）
knob = ADC(Pin(34))
knob.atten(ADC.ATTN_11DB)
knob.width(ADC.WIDTH_12BIT)

# 板载 LED 由 GPIO2 经 220 Ω 限流电阻驱动，使用 1 kHz PWM 调光
led = PWM(Pin(2), freq=1000, duty_u16=0)

while True:
    level = knob.read_u16()  # 0..65535 对应旋钮 0..100%
    led.duty_u16(level)
    time.sleep_ms(20)
`

const devices: DeviceInstance[] = [
  {
    id: 'breadboard',
    definition: definitionById['breadboard-830'].ref,
    transform: pose([0, 0, 0]),
    parameters: {},
  },
  {
    id: 'board',
    definition: definitionById['esp32-devkit-v1'].ref,
    transform: pose([0.125, 0.0016, 0]),
    parameters: {},
  },
  {
    id: 'psu',
    definition: definitionById['bench-power-supply-30v-3a'].ref,
    transform: pose([-0.21, 0, 0]),
    parameters: {},
  },
  {
    id: 'r1',
    definition: definitionById['resistor-1k-1pct'].ref,
    transform: pose([-0.0254, 0.0015, -0.01016]),
    parameters: {},
  },
  {
    id: 'r2',
    definition: definitionById['resistor-1k-1pct'].ref,
    transform: pose([-0.01524, 0.0015, -0.01016]),
    parameters: {},
  },
  {
    id: 'r-led',
    definition: definitionById['resistor-220-1pct'].ref,
    transform: pose([0.0508, 0.0015, -0.01016]),
    parameters: {},
  },
  {
    id: 'knob',
    definition: definitionById['potentiometer-10k'].ref,
    transform: pose([0.055, 0.006, 0.05], ROT_X_NEG_90),
    parameters: {},
  },
  {
    id: 'led',
    definition: definitionById['led-5mm-red'].ref,
    transform: pose([0.1, 0.012, 0.05]),
    parameters: {},
  },
]

function w(
  id: string,
  aDevice: string,
  aPort: string,
  bDevice: string,
  bPort: string,
  parameters: Record<string, string | number | boolean> = {},
): Connection {
  return sceneWire(id, endpoint(aDevice, aPort), endpoint(bDevice, bPort), parameters)
}

const connections: Connection[] = [
  w('w-psu-pos-col20', 'psu', '+', 'breadboard', 'a20', { color: 'red' }),
  w('w-psu-neg-col28', 'psu', '-', 'breadboard', 'a28', { color: 'black' }),
  w('w-board-gnd-col28', 'board', 'GND-1', 'breadboard', 'a28', { color: 'black' }),
  w('w-r1-lead1-col20', 'r1', 'node1', 'breadboard', 'c20', { lead: true }),
  w('w-r1-lead2-col24', 'r1', 'node2', 'breadboard', 'c24', { lead: true }),
  w('w-r2-lead1-col24', 'r2', 'node1', 'breadboard', 'c24', { lead: true }),
  w('w-r2-lead2-col28', 'r2', 'node2', 'breadboard', 'c28', { lead: true }),
  w('w-divider-mid-io35', 'breadboard', 'b24', 'board', 'IO35', { color: 'yellow' }),
  w('w-board-3v3-rail', 'board', '3V3', 'breadboard', 'rail-top-pos-1', { color: 'red' }),
  w('w-knob-a-rail', 'knob', 'end-a', 'breadboard', 'rail-top-pos-5', { color: 'red' }),
  w('w-knob-b-rail', 'knob', 'end-b', 'breadboard', 'rail-top-neg-5', { color: 'black' }),
  w('w-board-gnd-rail', 'board', 'GND-2', 'breadboard', 'rail-top-neg-1', { color: 'black' }),
  w('w-knob-wiper-col37', 'knob', 'wiper', 'breadboard', 'c37', { color: 'orange' }),
  w('w-io34-col37', 'board', 'IO34', 'breadboard', 'a37', { color: 'orange' }),
  w('w-io2-col50', 'board', 'IO2', 'breadboard', 'a50', { color: 'green' }),
  w('w-rled-lead1-col50', 'r-led', 'node1', 'breadboard', 'c50', { lead: true }),
  w('w-rled-lead2-col54', 'r-led', 'node2', 'breadboard', 'c54', { lead: true }),
  w('w-led-anode-col54', 'led', 'anode', 'breadboard', 'c54', { color: 'green' }),
  w('w-led-cathode-rail', 'led', 'cathode', 'breadboard', 'rail-top-neg-10', { color: 'black' }),
]

export const circuitScene: ExperimentDesign = createScene({
  depth: 'standard',
  products: ['circuit-lab', 'esp32-lab'],
  devices,
  connections,
  programs: [
    {
      boardId: 'board',
      activeLanguage: 'micropython',
      sources: {
        micropython: {
          entry: 'main.py',
          files: { 'main.py': circuitProgram },
        },
      },
    },
  ],
  environment: {
    ambientLightLux: 500,
    temperatureC: 25,
    gravity: 9.81,
  },
  deviceState: {
    psu: { setVoltageV: 6, setCurrentLimitA: 0.5, outputEnabled: true },
    knob: { position: 0.35 },
    led: { lit: false },
  },
})
