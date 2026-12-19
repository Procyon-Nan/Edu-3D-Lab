import type { Connection, DeviceInstance, ExperimentDesign } from '@edu/contracts'
import { definitionById } from '../definitions/index'
import { sceneWire, endpoint } from '../src/assembly'
import { ROT_Y_POS_90, pose } from '../src/pose'
import { createScene, preinstalled } from './helpers'
import { robotBlocksProgram } from './robot-blocks'

const robotProgram = `from machine import Pin, ADC, PWM
import time

# 左电机：AO1 -> M-，AO2 -> M+（左侧驱动模块镜像安装，接线反向）
pwm_l = PWM(Pin(25), freq=1000, duty_u16=0)
ain1 = Pin(26, Pin.OUT)
ain2 = Pin(27, Pin.OUT)

# 右电机：BO1 -> M+，BO2 -> M-
pwm_r = PWM(Pin(32), freq=1000, duty_u16=0)
bin1 = Pin(33, Pin.OUT)
bin2 = Pin(14, Pin.OUT)

# 左右 TCRT5000 模拟输出：IO34 / IO35（ADC1）
left = ADC(Pin(34))
right = ADC(Pin(35))
left.atten(ADC.ATTN_11DB)
right.atten(ADC.ATTN_11DB)

BASE_DUTY = 25624  # 对应 MicroBlocks 中的 400 / 1023
KP = 2

def drive(left_duty, right_duty):
    left_duty = max(-65535, min(65535, int(left_duty)))
    right_duty = max(-65535, min(65535, int(right_duty)))
    if left_duty >= 0:
        ain1.value(1); ain2.value(0); pwm_l.duty_u16(left_duty)
    else:
        ain1.value(0); ain2.value(1); pwm_l.duty_u16(-left_duty)
    if right_duty >= 0:
        bin1.value(1); bin2.value(0); pwm_r.duty_u16(right_duty)
    else:
        bin1.value(0); bin2.value(1); pwm_r.duty_u16(-right_duty)

while True:
    l = left.read_u16()   # 黑色引导线反射率低 -> 电压低
    r = right.read_u16()
    err = l - r
    correction = int(err * KP)
    drive(BASE_DUTY + correction, BASE_DUTY - correction)
    time.sleep_ms(10)
`

const devices: DeviceInstance[] = [
  {
    id: 'track',
    definition: definitionById['line-track-mat'].ref,
    transform: pose([0, 0, 0]),
    parameters: {},
  },
  {
    id: 'robot',
    definition: definitionById['tracking-robot-2wd'].ref,
    transform: pose([-0.4, 0, 0.28], ROT_Y_POS_90),
    parameters: {},
  },
]

function w(
  id: string,
  aDevice: string,
  aPart: string[],
  aPort: string,
  bDevice: string,
  bPart: string[],
  bPort: string,
  parameters: Record<string, string | number | boolean> = {},
): Connection {
  return sceneWire(
    id,
    endpoint(aDevice, aPort, aPart),
    endpoint(bDevice, bPort, bPart),
    parameters,
  )
}

const connections: Connection[] = [
  ...preinstalled('robot', 'tracking-robot-2wd').map((connection) => ({
    ...connection,
    id: `robot:${connection.id}`,
  })),
  w('w-battery-vm', 'robot', ['battery'], '+', 'robot', ['driver'], 'VM', { color: 'red' }),
  w('w-battery-gnd-driver', 'robot', ['battery'], '-', 'robot', ['driver'], 'GND-1', { color: 'black' }),
  w('w-battery-gnd-driver2', 'robot', ['battery'], '-', 'robot', ['driver'], 'GND-2', { color: 'black' }),
  w('w-battery-gnd-controller', 'robot', ['battery'], '-', 'robot', ['controller'], 'GND-1', { color: 'black' }),
  w('w-controller-3v3-driver-vcc', 'robot', ['controller'], '3V3', 'robot', ['driver'], 'VCC', { color: 'red' }),
  w('w-controller-3v3-driver-stby', 'robot', ['controller'], '3V3', 'robot', ['driver'], 'STBY', { color: 'red' }),
  w('w-controller-gnd-driver', 'robot', ['controller'], 'GND-1', 'robot', ['driver'], 'GND-3', { color: 'black' }),
  w('w-controller-pwma', 'robot', ['controller'], 'IO25', 'robot', ['driver'], 'PWMA', { color: 'yellow' }),
  w('w-controller-ain1', 'robot', ['controller'], 'IO26', 'robot', ['driver'], 'AIN1', { color: 'blue' }),
  w('w-controller-ain2', 'robot', ['controller'], 'IO27', 'robot', ['driver'], 'AIN2', { color: 'green' }),
  w('w-controller-pwmb', 'robot', ['controller'], 'IO32', 'robot', ['driver'], 'PWMB', { color: 'yellow' }),
  w('w-controller-bin1', 'robot', ['controller'], 'IO33', 'robot', ['driver'], 'BIN1', { color: 'blue' }),
  w('w-controller-bin2', 'robot', ['controller'], 'IO14', 'robot', ['driver'], 'BIN2', { color: 'green' }),
  w('w-controller-3v3-sensor-left', 'robot', ['controller'], '3V3', 'robot', ['sensor-left'], 'vcc', { color: 'red' }),
  w('w-controller-gnd-sensor-left', 'robot', ['controller'], 'GND-2', 'robot', ['sensor-left'], 'gnd', { color: 'black' }),
  w('w-sensor-left-ao', 'robot', ['sensor-left'], 'ao', 'robot', ['controller'], 'IO34', { color: 'orange' }),
  w('w-controller-3v3-sensor-right', 'robot', ['controller'], '3V3', 'robot', ['sensor-right'], 'vcc', { color: 'red' }),
  w('w-controller-gnd-sensor-right', 'robot', ['controller'], 'GND-3', 'robot', ['sensor-right'], 'gnd', { color: 'black' }),
  w('w-sensor-right-ao', 'robot', ['sensor-right'], 'ao', 'robot', ['controller'], 'IO35', { color: 'orange' }),
  w('w-driver-ao1-left-motor-minus', 'robot', ['driver'], 'AO1', 'robot', ['drive-left', 'motor'], 'M-', { color: 'blue' }),
  w('w-driver-ao2-left-motor-plus', 'robot', ['driver'], 'AO2', 'robot', ['drive-left', 'motor'], 'M+', { color: 'blue' }),
  w('w-driver-bo1-right-motor-plus', 'robot', ['driver'], 'BO1', 'robot', ['drive-right', 'motor'], 'M+', { color: 'green' }),
  w('w-driver-bo2-right-motor-minus', 'robot', ['driver'], 'BO2', 'robot', ['drive-right', 'motor'], 'M-', { color: 'green' }),
]

export const robotScene: ExperimentDesign = createScene({
  depth: 'advanced',
  products: ['robot-lab', 'esp32-lab', 'microblocks-lab'],
  devices,
  connections,
  programs: [
    {
      boardId: 'robot',
      activeLanguage: 'blocks',
      sources: {
        blocks: { ubp: robotBlocksProgram },
        micropython: {
          entry: 'main.py',
          files: { 'main.py': robotProgram },
        },
      },
    },
  ],
  environment: {
    surfaceReflectance: 0.85,
    lineReflectance: 0.08,
    ambientLightLux: 500,
    temperatureC: 25,
    gravity: 9.81,
  },
  deviceState: {
    robot: {
      leftWheelAngleRad: 0,
      rightWheelAngleRad: 0,
      leftMotorCurrentA: 0,
      rightMotorCurrentA: 0,
    },
    track: { surfaceReflectance: 0.85, lineReflectance: 0.08 },
  },
})
