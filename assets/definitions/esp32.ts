import type { DeviceDefinition } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, libraryRef, visualRef } from '../src/refs'
import { elec, mech, param, planeMount, fixedJoint, localPose } from '../src/device'
import { ESP32_PIN_DEFINITIONS, esp32PinPosition } from '../src/esp32Pins'
import { ROT_X_NEG_90, pose } from '../src/pose'

function pinDirection(pin: typeof ESP32_PIN_DEFINITIONS[number]) {
  if (pin.kind === 'power') return 'out'
  if (pin.kind === 'ground') return 'passive'
  if (!pin.capabilities.output) return 'in'
  return 'both'
}

const pins = ESP32_PIN_DEFINITIONS.map(pin => {
  const position = esp32PinPosition(pin.side, pin.index)
  return elec(pin.id, pose(position), pinDirection(pin))
})

const mountLocal = localPose([0, -0.0016, 0], ROT_X_NEG_90)
const mountPort = mech(
  'mount',
  mountLocal,
  planeMount(0.026, 0.05, fixedJoint()),
)

export const esp32DevkitV1: DeviceDefinition = {
  ref: deviceRef('esp32-devkit-v1'),
  ports: [...pins, mountPort],
  parts: [],
  visuals: [visualRef('esp32-devkit-v1')],
  parameters: {
    ioVoltageV: param(3.3, 'V'),
    usbInputVoltageV: param(5, 'V', 4.75, 5.5),
    flashSizeMB: param(4, 'MB'),
    crystalMHz: param(40, 'MHz'),
    cpuMHz: param(240, 'MHz'),
    adcBits: param(12, 'bit'),
    pwmBits: param(16, 'bit'),
    gpioCount: param(ESP32_PIN_DEFINITIONS.filter(pin => pin.kind === 'gpio').length, 'count'),
    massKg: param(0.01, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'esp32',
    electrical: 'esp32',
    mechanical: 'esp32',
    libraries: [libraryRef('micropython'), libraryRef('arduino'), libraryRef('servo')],
  }),
  annotations: [
    { partPath: [], text: 'ESP32-DevKitC V4：28.0 × 54.4 mm 绿色 PCB，板载 ESP32-WROOM-32 模组、CP2102N USB 转串口、AMS1117 3.3 V 稳压器与 2×19 排母（2.54 mm 间距）。' },
    { partPath: [], text: '引脚丝印按真实排布：3V3、EN、VP/36、VN/39、34、35、32、33、25、26、27、14、12、GND、13、SD2/9、SD3/10、CMD/11、5V 与另一侧 GND、23、22、TX/1、RX/3、21、GND、19、18、5、17、16、4、0、2、15、SD1/8、SD0/7、CLK/6。' },
    { partPath: [], text: 'GPIO34、35、36、39 为仅输入 ADC1 引脚；GPIO25/26 支持 DAC；GPIO21/22 默认 I²C SDA/SCL；GPIO23/19/18/5 组成 VSPI；板载蓝色 LED 接 GPIO2。' },
    { partPath: [], text: '开发板在组合设备中整板替换，板内模组、USB 桥与稳压器随整板封装。' },
  ],
}
