import type { DeviceDefinition } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, visualRef } from '../src/refs'
import {
  elec,
  fixedJoint,
  localPose,
  mech,
  param,
  planeMount,
  pointMount,
  revoluteJoint,
} from '../src/device'
import { ROT_X_NEG_90, pose } from '../src/pose'

function resistorDefinition(
  id: 'resistor-1k-1pct' | 'resistor-220-1pct',
  resistanceOhm: number,
  colourCode: string,
  colourName: string,
): DeviceDefinition {
  return {
    ref: deviceRef(id),
    ports: [
      elec('node1', pose([-0.00508, 0, 0]), 'passive'),
      elec('node2', pose([0.00508, 0, 0]), 'passive'),
    ],
    parts: [],
    visuals: [visualRef(id)],
    parameters: {
      resistanceOhm: param(resistanceOhm, 'Ω'),
      tolerancePercent: param(1, '%'),
      powerW: param(0.25, 'W'),
      tempCoeffPpmPerK: param(100, 'ppm/K'),
      maxVoltageV: param(250, 'V'),
      bodyLengthM: param(0.0063, 'm'),
      bodyDiameterM: param(0.0023, 'm'),
      leadPitchM: param(0.01016, 'm'),
      massKg: param(0.00025, 'kg'),
    },
    models: buildDepthModels({
      behavior: 'resistor',
      electrical: 'resistor',
    }),
    annotations: [
      { partPath: [], text: `${colourName}金属膜电阻，阻值 ${resistanceOhm === 1000 ? '1 kΩ' : '220 Ω'} ±1%，1/4 W，色环 ${colourCode}。` },
      { partPath: [], text: '轴向引脚间距 10.16 mm（4 个 2.54 mm 面包板孔距），body 6.3 × 2.3 mm。' },
    ],
  }
}

export const resistor1k: DeviceDefinition = resistorDefinition(
  'resistor-1k-1pct',
  1000,
  '棕-黑-黑-棕-棕',
  '1 kΩ',
)

export const resistor220: DeviceDefinition = resistorDefinition(
  'resistor-220-1pct',
  220,
  '红-红-黑-黑-棕',
  '220 Ω',
)

export const capacitor100uf: DeviceDefinition = {
  ref: deviceRef('capacitor-100uf'),
  ports: [
    elec('node1', pose([-0.00508, 0, 0]), 'passive'),
    elec('node2', pose([0.00508, 0, 0]), 'passive'),
  ],
  parts: [],
  visuals: [visualRef('capacitor-100uf')],
  parameters: {
    capacitanceF: param(0.0001, 'F', 0.000000001, 0.1),
    initialVoltageV: param(0, 'V'),
    tolerancePercent: param(5, '%'),
    ratedVoltageV: param(63, 'V'),
    bodyLengthM: param(0.008, 'm'),
    bodyWidthM: param(0.0056, 'm'),
    bodyHeightM: param(0.0048, 'm'),
    leadPitchM: param(0.01016, 'm'),
    massKg: param(0.003, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'capacitor',
    electrical: 'capacitor',
    mechanical: 'capacitor',
  }),
  annotations: [
    { partPath: [], text: '无极性 100 µF 蓝色薄膜盒式电容：node1、node2 两端电气对称，无正负极；容量范围 1 nF～0.1 F，默认 100 µF。' },
    { partPath: [], text: 'initialVoltageV 默认 0 V，可正可负，用于设置电容充电或放电的初始条件；顶部与侧面丝印 100 µF / 63 V。' },
    { partPath: [], text: '轴向引脚间距 10.16 mm（4 个 2.54 mm 面包板孔距），box 8 × 5.6 × 4.8 mm。' },
  ],
}

export const inductor10mh: DeviceDefinition = {
  ref: deviceRef('inductor-10mh'),
  ports: [
    elec('node1', pose([-0.00508, 0, 0]), 'passive'),
    elec('node2', pose([0.00508, 0, 0]), 'passive'),
  ],
  parts: [],
  visuals: [visualRef('inductor-10mh')],
  parameters: {
    inductanceH: param(0.01, 'H'),
    initialCurrentA: param(0, 'A'),
    bodyLengthM: param(0.0066, 'm'),
    bodyDiameterM: param(0.00414, 'm'),
    wireDiameterM: param(0.00044, 'm'),
    leadPitchM: param(0.01016, 'm'),
    massKg: param(0.002, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'inductor',
    electrical: 'inductor',
    mechanical: 'inductor',
  }),
  annotations: [
    { partPath: [], text: '10 mH 轴向线圈电感：铜漆包线绕制在铁氧体磁芯上，node1、node2 为两端引线，默认电感量 0.01 H。' },
    { partPath: [], text: 'initialCurrentA 默认 0 A，设置电感初始电流；轴向引脚间距 10.16 mm（4 个 2.54 mm 面包板孔距）。' },
  ],
}

export const toggleSwitch: DeviceDefinition = {
  ref: deviceRef('toggle-switch'),
  ports: [
    elec('node1', pose([-0.00508, 0, 0]), 'passive'),
    elec('node2', pose([0.00508, 0, 0]), 'passive'),
  ],
  parts: [],
  visuals: [visualRef('toggle-switch')],
  parameters: {
    closed: param(false),
    onResistanceOhm: param(0.01, 'Ω'),
    bodyLengthM: param(0.008, 'm'),
    bodyWidthM: param(0.0056, 'm'),
    bodyHeightM: param(0.0044, 'm'),
    leadPitchM: param(0.01016, 'm'),
    massKg: param(0.002, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'switch',
    electrical: 'switch',
    mechanical: 'switch',
  }),
  annotations: [
    { partPath: [], text: '两脚单刀单掷（SPST）拨动开关：node1、node2 两端在闭合时以 onResistanceOhm（默认 0.01 Ω）导通，断开时开路。' },
    { partPath: [], text: 'closed 默认 false（OFF）；true 为 ON。顶盖下方手柄绕局部 Z 轴在 OFF（+π/8）与 ON（−π/8）之间独立转动。' },
    { partPath: [], text: '顶盖、手柄与 ON/OFF 标识沿用教学写实外观；轴向引脚间距 10.16 mm（4 个 2.54 mm 面包板孔距）。' },
  ],
}

export const potentiometer10k: DeviceDefinition = {
  ref: deviceRef('potentiometer-10k'),
  ports: [
    elec('end-a', pose([-0.0025, -0.009, -0.003]), 'passive'),
    elec('wiper', pose([0, -0.009, -0.003]), 'both'),
    elec('end-b', pose([0.0025, -0.009, -0.003]), 'passive'),
    mech(
      'knob',
      pose([0, 0, 0.003]),
      pointMount(revoluteJoint({ min: 0, max: (300 * Math.PI) / 180 })),
    ),
  ],
  parts: [],
  visuals: [visualRef('potentiometer-10k')],
  parameters: {
    resistanceOhm: param(10000, 'Ω'),
    tolerancePercent: param(20, '%'),
    powerW: param(0.05, 'W'),
    rotationDeg: param(300, '°', 0, 300),
    shaftDiameterM: param(0.006, 'm'),
    bodySizeM: param('9.5×12×6', 'mm'),
    massKg: param(0.02, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'potentiometer',
    electrical: 'potentiometer',
    mechanical: 'potentiometer',
  }),
  annotations: [
    { partPath: [], text: 'B10K 线性旋转电位器：端到端 10 kΩ ±20%，机械旋转范围 300°，旋钮轴沿局部 +Z，输出抽头为 wiper。' },
    { partPath: [], text: '端 a 接高电位、端 b 接低电位时，wiper 位置比例 0–1 对应输出电压线性变化；初始位置可由 initial.deviceState.position 指定。' },
  ],
}

export const led5mmRed: DeviceDefinition = {
  ref: deviceRef('led-5mm-red'),
  ports: [
    elec('anode', pose([-0.00127, -0.01, 0]), 'in'),
    elec('cathode', pose([0.00127, -0.01, 0]), 'out'),
  ],
  parts: [],
  visuals: [visualRef('led-5mm-red')],
  parameters: {
    forwardVoltageV: param(2.0, 'V'),
    maxForwardCurrentA: param(0.02, 'A'),
    peakWavelengthNm: param(625, 'nm'),
    luminousIntensityMcd: param(120, 'mcd'),
    viewingAngleDeg: param(60, '°'),
    diameterM: param(0.005, 'm'),
    massKg: param(0.0003, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'led',
    electrical: 'led',
  }),
  annotations: [
    { partPath: [], text: '5 mm 红色直插 LED：阳极（长脚）为 anode，阴极（短脚/壳体切口）为 cathode；正向压降约 2.0 V，最大连续电流 20 mA。' },
    { partPath: [], text: '必须串联限流电阻使用；亮度由正向电流决定，基础档显示亮灭，标准档按电流归一化亮度，进阶档使用肖克利二极管模型。' },
  ],
}

export const benchPowerSupply: DeviceDefinition = {
  ref: deviceRef('bench-power-supply-30v-3a'),
  ports: [
    elec('+', pose([-0.078, 0.042, 0.158]), 'out'),
    elec('-', pose([-0.046, 0.042, 0.158]), 'passive'),
    elec('gnd', pose([-0.014, 0.042, 0.158]), 'passive'),
  ],
  parts: [],
  visuals: [visualRef('bench-power-supply-30v-3a')],
  parameters: {
    maxVoltageV: param(30, 'V', 0, 30),
    maxCurrentA: param(3, 'A', 0, 3),
    setVoltageV: param(6, 'V', 0, 30),
    setCurrentLimitA: param(0.5, 'A', 0, 3),
    internalResistanceOhm: param(0.05, 'Ω'),
    rippleMvRms: param(2, 'mV'),
    widthM: param(0.22, 'm'),
    heightM: param(0.15, 'm'),
    depthM: param(0.3, 'm'),
    massKg: param(3.2, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'bench-supply',
    electrical: 'bench-supply',
    mechanical: 'bench-supply',
  }),
  annotations: [
    { partPath: [], text: '0–30 V / 3 A 可调直流稳压电源：红色“+”正输出、黑色“-”负输出、绿色 gnd 保护地。基础档理想恒压，标准档恒压/限流切换，进阶档含负载调整率与纹波。' },
    { partPath: [], text: '场景通过 initial.deviceState 设定 setVoltageV、setCurrentLimitA 与 outputEnabled。' },
  ],
}

export const batteryPack4aa: DeviceDefinition = {
  ref: deviceRef('battery-pack-4aa-6v'),
  ports: [
    elec('+', pose([0.018, 0.016, 0.034]), 'out'),
    elec('-', pose([-0.018, 0.016, 0.034]), 'passive'),
    mech(
      'mount',
      localPose([0, 0.032, 0], ROT_X_NEG_90),
      planeMount(0.058, 0.052, fixedJoint()),
    ),
  ],
  parts: [],
  visuals: [visualRef('battery-pack-4aa-6v')],
  parameters: {
    nominalVoltageV: param(6, 'V'),
    cellCount: param(4, 'count'),
    cellChemistry: param('alkaline'),
    cellFormFactor: param('AA'),
    capacityMah: param(2000, 'mAh'),
    internalResistanceOhm: param(0.3, 'Ω'),
    maxDischargeA: param(2, 'A'),
    massKg: param(0.12, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'battery-pack',
    electrical: 'battery-pack',
    mechanical: 'battery-pack',
  }),
  annotations: [
    { partPath: [], text: '4×AA 电池盒：4 节 1.5 V 碱性电池串联，标称 6 V，容量约 2000 mAh，内阻约 0.3 Ω。' },
    { partPath: [], text: '红色正极引线为 +，黑色负极引线为 -；用于循迹机器人电机驱动供电。' },
  ],
}

export const signalGenerator: DeviceDefinition = {
  ref: deviceRef('signal-generator'),
  ports: [
    elec('OUT', pose([0.028, 0.024, 0.1035]), 'out'),
    elec('GND', pose([0.052, 0.024, 0.1035]), 'passive'),
  ],
  parts: [],
  visuals: [visualRef('signal-generator')],
  parameters: {
    waveform: {
      value: 'sine',
      options: [
        { value: 'sine', label: '正弦波' },
        { value: 'square', label: '方波' },
        { value: 'triangle', label: '三角波' },
      ],
    },
    frequencyHz: param(1000, 'Hz', 0.001, 10000),
    amplitudeV: param(1, 'V', 0, 30),
    offsetV: param(0, 'V', -30, 30),
    outputEnabled: param(true),
    widthM: param(0.16, 'm'),
    heightM: param(0.09, 'm'),
    depthM: param(0.19, 'm'),
    massKg: param(1.2, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'signal-generator',
    electrical: 'signal-generator',
    mechanical: 'signal-generator',
  }),
  annotations: [
    { partPath: [], text: '信号发生器。用红色 OUT 和黑色 GND 两个接线柱输出相对于地的正负电压。' },
    { partPath: [], text: '可选正弦波、方波、三角波。幅值表示相对直流偏置的峰值。关闭输出时电压为 0 V。' },
    { partPath: [], text: '频率 0.001～10,000 Hz，幅值 0～30 V，偏置 −30～30 V。初始输出为 1 kHz、1 V 峰值、零偏置的正弦波。' },
  ],
}
