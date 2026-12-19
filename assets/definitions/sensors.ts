import type { DeviceDefinition, PortSpec } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, visualRef } from '../src/refs'
import { elec, fixedJoint, localPose, mech, param, planeMount } from '../src/device'
import { ROT_X_NEG_90, pose } from '../src/pose'

export const trackingSensorTcrt5000: DeviceDefinition = {
  ref: deviceRef('tracking-sensor-tcrt5000'),
  ports: [
    elec('vcc', pose([-0.00381, 0.009, -0.013]), 'in'),
    elec('gnd', pose([-0.00127, 0.009, -0.013]), 'passive'),
    elec('do', pose([0.00127, 0.009, -0.013]), 'out'),
    elec('ao', pose([0.00381, 0.009, -0.013]), 'out'),
    mech('mount', localPose([0, 0, 0], ROT_X_NEG_90), planeMount(0.009, 0.028, fixedJoint())),
  ],
  parts: [],
  visuals: [visualRef('tracking-sensor-tcrt5000')],
  parameters: {
    supplyMinV: param(3.3, 'V'),
    supplyMaxV: param(5, 'V'),
    emitterPeakWavelengthNm: param(950, 'nm'),
    sensingDistanceM: param(0.008, 'm'),
    beamWidthM: param(0.004, 'm'),
    darkReflectance: param(0.08),
    lightReflectance: param(0.85),
    darkOutputV: param(0.35, 'V'),
    lightOutputV: param(2.95, 'V'),
    thresholdReflectance: param(0.45),
    boardLengthM: param(0.032, 'm'),
    boardWidthM: param(0.0102, 'm'),
    massKg: param(0.004, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'tcrt5000',
    electrical: 'tcrt5000',
    mechanical: 'tcrt5000',
  }),
  annotations: [
    { partPath: [], text: 'TCRT5000 反射式红外传感器模块（蓝色 PCB 32 × 10.2 mm）：发射管 950 nm，最佳检测距离约 8 mm，发射面沿局部 -Y。' },
    { partPath: [], text: 'ao 输出随反射率线性变化的模拟电压（黑色约 0.35 V，白色约 2.95 V），do 为 LM393 比较器数字输出，蓝色电位器调节阈值。' },
    { partPath: [], text: '引脚自左至右：VCC、GND、DO、AO，4 针 2.54 mm 排针位于模块尾部。' },
  ],
}

const tbLeftPins: Array<[string, PortSpec['direction']]> = [
  ['PWMA', 'in'],
  ['AIN2', 'in'],
  ['AIN1', 'in'],
  ['STBY', 'in'],
  ['BIN1', 'in'],
  ['BIN2', 'in'],
  ['PWMB', 'in'],
  ['GND-3', 'passive'],
]

const tbRightPins: Array<[string, PortSpec['direction']]> = [
  ['VM', 'in'],
  ['VCC', 'in'],
  ['GND-1', 'passive'],
  ['AO1', 'out'],
  ['AO2', 'out'],
  ['BO2', 'out'],
  ['BO1', 'out'],
  ['GND-2', 'passive'],
]

const tbPorts: PortSpec[] = []
for (let index = 0; index < 8; index += 1) {
  const z = (index - 3.5) * 0.00254
  const [leftId, leftDir] = tbLeftPins[index]
  const [rightId, rightDir] = tbRightPins[index]
  tbPorts.push(elec(leftId, pose([-0.00889, 0.009, z]), leftDir))
  tbPorts.push(elec(rightId, pose([0.00889, 0.009, z]), rightDir))
}

export const motorDriverTb6612: DeviceDefinition = {
  ref: deviceRef('motor-driver-tb6612fng'),
  ports: [
    ...tbPorts,
    mech('mount', localPose([0, 0, 0], ROT_X_NEG_90), planeMount(0.018, 0.018, fixedJoint())),
  ],
  parts: [],
  visuals: [visualRef('motor-driver-tb6612fng')],
  parameters: {
    vmMinV: param(2.5, 'V'),
    vmMaxV: param(13.5, 'V'),
    vccMinV: param(2.7, 'V'),
    vccMaxV: param(5.5, 'V'),
    continuousCurrentA: param(1.2, 'A'),
    peakCurrentA: param(3.2, 'A'),
    pwmMaxHz: param(100000, 'Hz'),
    rdsOnOhm: param(0.5, 'Ω'),
    boardWidthM: param(0.02032, 'm'),
    boardHeightM: param(0.02032, 'm'),
    massKg: param(0.005, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'tb6612',
    electrical: 'tb6612',
    mechanical: 'tb6612',
  }),
  annotations: [
    { partPath: [], text: 'TB6612FNG 双路 H 桥电机驱动模块（20.3 × 20.3 mm 红色 PCB）：VM 电机电源 2.5–13.5 V，VCC 逻辑电源 2.7–5.5 V，每路持续 1.2 A / 峰值 3.2 A。' },
    { partPath: [], text: 'A 路：PWMA 调速、AIN1/AIN2 方向、AO1/AO2 输出；B 路：PWMB、BIN1/BIN2、BO1/BO2；STBY 高电平使能。' },
    { partPath: [], text: '方向真值表（STBY=1）：IN1=1,IN2=0 正转；IN1=0,IN2=1 反转；IN1=0,IN2=0 滑行停止；IN1=1,IN2=1 短接制动。' },
  ],
}
