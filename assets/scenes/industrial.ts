import type { Connection, DeviceInstance, ExperimentDesign } from '@edu/contracts'
import { definitionById } from '../definitions/index'
import { endpoint, expandDeviceAssembly, sceneJoint, sceneWire } from '../src/assembly'
import { portPose, fixedJoint } from '../src/device'
import { composePose, invertPose, pose, ROT_Y_NEG_90 } from '../src/pose'
import { createScene } from './helpers'

const industrialProgram = `from machine import Pin, PWM, I2C
import time

# 输送段 A 路：PWMA=IO25, AIN1=IO26, AIN2=IO27, STBY=IO14
pwma = PWM(Pin(25), freq=1000, duty_u16=0)
ain1 = Pin(26, Pin.OUT)
ain2 = Pin(27, Pin.OUT)
stby = Pin(14, Pin.OUT)
ain1.value(1)
ain2.value(0)
stby.value(1)

# 机械臂四路 SG90：base/shoulder/elbow/gripper = IO16/17/18/19
servos = [PWM(Pin(p), freq=50) for p in (16, 17, 18, 19)]

def servo(channel, angle_deg):
    angle_deg = max(-90, min(90, angle_deg))
    pulse_us = int(500 + (angle_deg + 90) / 180 * 1900)
    servos[channel].duty_u16(int(pulse_us / 20000 * 65535))

# 机械臂姿态：底座 0° 对准输送检测位；肩 -18°、肘 24° 使夹爪位于物料中心
HOME_BASE = 85
HOME_SHOULDER = -20
HOME_ELBOW = 20
PICK_BASE = 0
PICK_SHOULDER = -18
PICK_ELBOW = 24
PLACE_RED = -44
PLACE_BLUE = 44
GRIPPER_OPEN = 90
GRIPPER_CLOSE = -20
BELT_DUTY = 23468  # 约 0.15 m/s

# 上电先张开夹爪并回到安全位
servo(3, GRIPPER_OPEN)
servo(0, HOME_BASE)
servo(1, HOME_SHOULDER)
servo(2, HOME_ELBOW)

# TCS34725 颜色传感器：I2C0 SDA=IO21, SCL=IO22, 地址 0x29
i2c = I2C(0, sda=Pin(21), scl=Pin(22), freq=100000)
TCS34725 = 0x29
CMD = 0x80
AUTO_INC = 0x20
REG_ENABLE = 0x00
REG_ATIME = 0x01
REG_CONTROL = 0x0F
REG_ID = 0x12
REG_CDATA = 0x14

def write_reg(reg, value):
    i2c.writeto_mem(TCS34725, CMD | reg, bytes([value]))

def read_reg(reg, count=1):
    return i2c.readfrom_mem(TCS34725, CMD | reg, count)

def init_sensor():
    part_id = read_reg(REG_ID)[0]
    if part_id != 0x44:
        print('TCS34725 id=0x%02x' % part_id)
    write_reg(REG_ENABLE, 0x01)      # PON 上电
    time.sleep_ms(3)
    write_reg(REG_ATIME, 0xEB)       # 50.4 ms 积分时间
    write_reg(REG_CONTROL, 0x02)     # 16x 增益
    write_reg(REG_ENABLE, 0x03)      # PON | AEN 使能 RGBC 转换
    time.sleep_ms(80)

def read_rgbc():
    raw = i2c.readfrom_mem(TCS34725, CMD | AUTO_INC | REG_CDATA, 8)
    clear = (raw[1] << 8) | raw[0]
    red = (raw[3] << 8) | raw[2]
    green = (raw[5] << 8) | raw[4]
    blue = (raw[7] << 8) | raw[6]
    return red, green, blue, clear

def classify(r, g, b):
    if r > b * 2 and r > 1200:
        return 'red'
    if b > r * 2 and b > 1200:
        return 'blue'
    return None

def place_piece(color):
    # 移动到检测位抓取姿态（夹爪保持张开）
    servo(0, PICK_BASE)
    servo(1, PICK_SHOULDER)
    servo(2, PICK_ELBOW)
    servo(3, GRIPPER_OPEN)
    time.sleep_ms(700)
    # 先张开对准后合拢夹持物料
    servo(3, GRIPPER_CLOSE)
    time.sleep_ms(450)
    # 保持夹持，转到底座对应颜色料盒方向
    servo(0, PLACE_RED if color == 'red' else PLACE_BLUE)
    time.sleep_ms(900)
    # 张开夹爪，物料在重力作用下落入料箱
    servo(3, GRIPPER_OPEN)
    time.sleep_ms(400)
    # 回到安全位
    servo(0, HOME_BASE)
    servo(1, HOME_SHOULDER)
    servo(2, HOME_ELBOW)
    servo(3, GRIPPER_OPEN)
    time.sleep_ms(600)

init_sensor()
while True:
    pwma.duty_u16(BELT_DUTY)
    while True:
        r, g, b, clear = read_rgbc()
        color = classify(r, g, b)
        if color is not None:
            break
        time.sleep_ms(10)
    pwma.duty_u16(0)
    time.sleep_ms(250)
    place_piece(color)
`

const tableDef = definitionById['industrial-workbench-1200']
const conveyorDef = definitionById['conveyor-belt-1000']
const sensorDef = definitionById['color-sensor-tcs34725']
const armDef = definitionById['robot-arm-4dof']
const binRedDef = definitionById['sorting-bin-red']
const binBlueDef = definitionById['sorting-bin-blue']

const conveyorTransform = pose([-0.1, 0.75, 0])
const sensorAnchorLocal = portPose(conveyorDef, 'sensor-mount')
const sensorTransform = composePose(
  composePose(conveyorTransform, sensorAnchorLocal),
  invertPose(portPose(sensorDef, 'mount')),
)
const armTransform = pose([0.5, 0.75, 0], ROT_Y_NEG_90)
const binRedTransform = pose([0.26, 0.75, -0.235])
const binBlueTransform = pose([0.26, 0.75, 0.235])

const devices: DeviceInstance[] = [
  { id: 'table', definition: tableDef.ref, transform: pose([0, 0, 0]), parameters: {} },
  {
    id: 'conveyor',
    definition: conveyorDef.ref,
    transform: conveyorTransform,
    parameters: {},
  },
  { id: 'sensor', definition: sensorDef.ref, transform: sensorTransform, parameters: {} },
  { id: 'arm', definition: armDef.ref, transform: armTransform, parameters: {} },
  { id: 'bin-red', definition: binRedDef.ref, transform: binRedTransform, parameters: {} },
  { id: 'bin-blue', definition: binBlueDef.ref, transform: binBlueTransform, parameters: {} },
  {
    id: 'workpiece-red',
    definition: definitionById['workpiece-red-40mm'].ref,
    transform: pose([-0.28, 0.87, 0]),
    parameters: {},
  },
  {
    id: 'workpiece-blue',
    definition: definitionById['workpiece-blue-40mm'].ref,
    transform: pose([-0.52, 0.87, 0]),
    parameters: {},
  },
  {
    id: 'controller',
    definition: definitionById['esp32-devkit-v1'].ref,
    transform: pose([-0.35, 0.7516, 0.24]),
    parameters: {},
  },
  {
    id: 'driver',
    definition: definitionById['motor-driver-tb6612fng'].ref,
    transform: pose([-0.25, 0.7516, 0.24]),
    parameters: {},
  },
  {
    id: 'psu-5v',
    definition: definitionById['bench-power-supply-30v-3a'].ref,
    transform: pose([-0.405, 0.255, 0.085]),
    parameters: {},
  },
  {
    id: 'psu-6v',
    definition: definitionById['bench-power-supply-30v-3a'].ref,
    transform: pose([-0.155, 0.255, 0.085]),
    parameters: {},
  },
]

function w(
  id: string,
  aDevice: string,
  aPort: string,
  bDevice: string,
  bPort: string,
  aPart: string[] = [],
  bPart: string[] = [],
  parameters: Record<string, string | number | boolean> = {},
): Connection {
  return sceneWire(
    id,
    endpoint(aDevice, aPort, aPart),
    endpoint(bDevice, bPort, bPart),
    parameters,
  )
}

const armAnchorWorld = composePose(armTransform, portPose(armDef, 'base-mount'))
const binRedAnchorWorld = composePose(binRedTransform, portPose(binRedDef, 'base-mount'))
const binBlueAnchorWorld = composePose(binBlueTransform, portPose(binBlueDef, 'base-mount'))

const connections: Connection[] = [
  ...expandDeviceAssembly('conveyor', conveyorDef, definitionById),
  ...expandDeviceAssembly('arm', armDef, definitionById),
  sceneJoint(
    'joint-table-conveyor',
    { deviceId: 'table', portId: 'mount-conveyor', local: portPose(tableDef, 'mount-conveyor') },
    { deviceId: 'conveyor', portId: 'base-mount', local: portPose(conveyorDef, 'base-mount') },
    fixedJoint(),
  ),
  sceneJoint(
    'joint-conveyor-sensor',
    { deviceId: 'conveyor', portId: 'sensor-mount', local: sensorAnchorLocal },
    { deviceId: 'sensor', portId: 'mount', local: portPose(sensorDef, 'mount') },
    fixedJoint(),
  ),
  sceneJoint(
    'joint-table-arm',
    { deviceId: 'table', local: armAnchorWorld },
    { deviceId: 'arm', portId: 'base-mount', local: portPose(armDef, 'base-mount') },
    fixedJoint(),
  ),
  sceneJoint(
    'joint-table-bin-red',
    { deviceId: 'table', local: binRedAnchorWorld },
    { deviceId: 'bin-red', portId: 'base-mount', local: portPose(binRedDef, 'base-mount') },
    fixedJoint(),
  ),
  sceneJoint(
    'joint-table-bin-blue',
    { deviceId: 'table', local: binBlueAnchorWorld },
    { deviceId: 'bin-blue', portId: 'base-mount', local: portPose(binBlueDef, 'base-mount') },
    fixedJoint(),
  ),
  w('w-psu5v-controller-5v', 'psu-5v', '+', 'controller', '5V', [], [], { color: 'red' }),
  w('w-psu5v-driver-vcc', 'psu-5v', '+', 'driver', 'VCC', [], [], { color: 'red' }),
  w('w-psu5v-arm-5v', 'psu-5v', '+', 'arm', '5v', [], [], { color: 'red' }),
  w('w-psu5v-controller-gnd', 'psu-5v', '-', 'controller', 'GND-1', [], [], { color: 'black' }),
  w('w-psu5v-driver-gnd', 'psu-5v', '-', 'driver', 'GND-1', [], [], { color: 'black' }),
  w('w-psu5v-arm-gnd', 'psu-5v', '-', 'arm', 'gnd', [], [], { color: 'black' }),
  w('w-psu6v-driver-vm', 'psu-6v', '+', 'driver', 'VM', [], [], { color: 'red' }),
  w('w-psu6v-driver-gnd', 'psu-6v', '-', 'driver', 'GND-2', [], [], { color: 'black' }),
  w('w-psu6v-psu5v-common', 'psu-6v', '-', 'psu-5v', '-', [], [], { color: 'black' }),
  w('w-controller-pwma', 'controller', 'IO25', 'driver', 'PWMA', [], [], { color: 'yellow' }),
  w('w-controller-ain1', 'controller', 'IO26', 'driver', 'AIN1', [], [], { color: 'blue' }),
  w('w-controller-ain2', 'controller', 'IO27', 'driver', 'AIN2', [], [], { color: 'green' }),
  w('w-controller-stby', 'controller', 'IO14', 'driver', 'STBY', [], [], { color: 'yellow' }),
  w('w-driver-ao1-motor-plus', 'driver', 'AO1', 'conveyor', 'M+', [], ['drive-motor'], { color: 'blue' }),
  w('w-driver-ao2-motor-minus', 'driver', 'AO2', 'conveyor', 'M-', [], ['drive-motor'], { color: 'blue' }),
  w('w-controller-3v3-sensor', 'controller', '3V3', 'sensor', 'vcc', [], [], { color: 'red' }),
  w('w-controller-gnd-sensor', 'controller', 'GND-2', 'sensor', 'gnd', [], [], { color: 'black' }),
  w('w-controller-sda', 'controller', 'IO21', 'sensor', 'sda', [], [], { color: 'green' }),
  w('w-controller-scl', 'controller', 'IO22', 'sensor', 'scl', [], [], { color: 'yellow' }),
  w('w-controller-pwm-base', 'controller', 'IO16', 'arm', 'pwm-base', [], [], { color: 'orange' }),
  w('w-controller-pwm-shoulder', 'controller', 'IO17', 'arm', 'pwm-shoulder', [], [], { color: 'orange' }),
  w('w-controller-pwm-elbow', 'controller', 'IO18', 'arm', 'pwm-elbow', [], [], { color: 'orange' }),
  w('w-controller-pwm-gripper', 'controller', 'IO19', 'arm', 'pwm-gripper', [], [], { color: 'orange' }),
]

export const industrialScene: ExperimentDesign = createScene({
  depth: 'standard',
  products: ['industrial-lab', 'esp32-lab'],
  devices,
  connections,
  programs: [
    {
      boardId: 'controller',
      activeLanguage: 'micropython',
      sources: {
        micropython: {
          entry: 'main.py',
          files: { 'main.py': industrialProgram },
        },
      },
    },
  ],
  environment: {
    ambientLightLux: 500,
    temperatureC: 25,
    gravity: 9.81,
    beltFriction: 0.5,
  },
  deviceState: {
    'psu-5v': { setVoltageV: 5, setCurrentLimitA: 2, outputEnabled: true },
    'psu-6v': { setVoltageV: 6, setCurrentLimitA: 1.5, outputEnabled: true },
    conveyor: { beltPositionM: 0, beltSpeedMps: 0 },
    sensor: { gain: 16, integrationTimeMs: 50 },
    arm: {
      'joint-base': (85 * Math.PI) / 180,
      'joint-shoulder': (-20 * Math.PI) / 180,
      'joint-elbow': (20 * Math.PI) / 180,
      gripperOpeningM: 0.04,
    },
  },
})
