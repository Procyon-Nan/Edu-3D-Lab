import type { DeviceDefinition } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, visualRef } from '../src/refs'
import { elec, fixedJoint, localPose, mech, param, planeMount } from '../src/device'
import { ROT_X_NEG_90, pose } from '../src/pose'

export const colorSensorTcs34725: DeviceDefinition = {
  ref: deviceRef('color-sensor-tcs34725'),
  ports: [
    elec('vcc', pose([-0.00635, 0.009, -0.009]), 'in'),
    elec('gnd', pose([-0.00381, 0.009, -0.009]), 'passive'),
    elec('sda', pose([-0.00127, 0.009, -0.009]), 'both'),
    elec('scl', pose([0.00127, 0.009, -0.009]), 'in'),
    elec('int', pose([0.00381, 0.009, -0.009]), 'out'),
    elec('led', pose([0.00635, 0.009, -0.009]), 'in'),
    mech('mount', localPose([0, 0, 0], ROT_X_NEG_90), planeMount(0.018, 0.018, fixedJoint())),
  ],
  parts: [],
  visuals: [visualRef('color-sensor-tcs34725')],
  parameters: {
    supplyMinV: param(3.3, 'V'),
    supplyMaxV: param(5, 'V'),
    logicVoltageV: param(3.3, 'V'),
    i2cAddress: param('0x29'),
    activeCurrentMa: param(0.33, 'mA'),
    ledDriveCurrentMa: param(15, 'mA'),
    detectionDistanceM: param(0.012, 'm'),
    fieldOfViewDeg: param(40, '°'),
    integrationTimeMsMin: param(2.4, 'ms'),
    integrationTimeMsMax: param(700, 'ms'),
    boardWidthM: param(0.02032, 'm'),
    massKg: param(0.003, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'color-sensor',
    electrical: 'color-sensor',
    mechanical: 'color-sensor',
  }),
  annotations: [
    { partPath: [], text: 'TCS34725 彩色光传感器模块（20.3 × 20.3 mm）：I²C 地址 0x29，3.3 V 逻辑，检测距离约 12 mm，视场角 40°，集成白光 LED。' },
    { partPath: [], text: '6 针接口：VIN、GND、SDA、SCL、INT、LED。基础档直接输出红/蓝/无料分类，标准档提供 RGBC 原始寄存器，进阶档含 IR 补偿与中断阈值。' },
  ],
}

function workpieceDefinition(
  id: 'workpiece-red-40mm' | 'workpiece-blue-40mm',
  opticalColor: 'red' | 'blue',
  colorName: string,
): DeviceDefinition {
  return {
    ref: deviceRef(id),
    ports: [],
    parts: [],
    visuals: [visualRef(id)],
    parameters: {
      sizeM: param(0.04, 'm'),
      massKg: param(0.06, 'kg'),
      friction: param(0.5),
      restitution: param(0.1),
      opticalColor: param(opticalColor),
      reflectance: param(0.6),
    },
    models: buildDepthModels({
      behavior: 'workpiece',
      mechanical: 'workpiece',
    }),
    annotations: [
      { partPath: [], text: `40 × 40 × 40 mm ${colorName}分拣物料立方体，质量 60 g，表面颜色 ${opticalColor}，用于颜色检测与机械臂抓放。` },
    ],
  }
}

export const workpieceRed: DeviceDefinition = workpieceDefinition('workpiece-red-40mm', 'red', '红色')
export const workpieceBlue: DeviceDefinition = workpieceDefinition('workpiece-blue-40mm', 'blue', '蓝色')

function sortingBinDefinition(
  id: 'sorting-bin-red' | 'sorting-bin-blue',
  acceptedColor: 'red' | 'blue',
  colorName: string,
): DeviceDefinition {
  return {
    ref: deviceRef(id),
    ports: [
      mech('base-mount', localPose([0, 0, 0], ROT_X_NEG_90), planeMount(0.18, 0.12, fixedJoint())),
    ],
    parts: [],
    visuals: [visualRef(id)],
    parameters: {
      outerLengthM: param(0.18, 'm'),
      outerWidthM: param(0.12, 'm'),
      wallHeightM: param(0.055, 'm'),
      interiorLengthM: param(0.174, 'm'),
      interiorWidthM: param(0.114, 'm'),
      acceptedColor: param(acceptedColor),
      capacity: param(5, 'count'),
      massKg: param(1.2, 'kg'),
    },
    models: buildDepthModels({
      behavior: 'sorting-bin',
      mechanical: 'sorting-bin',
    }),
    annotations: [
      { partPath: [], text: `${colorName}物料放置区料盒：外廓 180 × 120 × 55 mm，开口朝上，仅统计落入盒内且颜色为 ${acceptedColor} 的物料。` },
    ],
  }
}

export const sortingBinRed: DeviceDefinition = sortingBinDefinition('sorting-bin-red', 'red', '红色')
export const sortingBinBlue: DeviceDefinition = sortingBinDefinition('sorting-bin-blue', 'blue', '蓝色')

const tableMounts = [
  { id: 'mount-conveyor', position: [-0.1, 0.75, 0] as [number, number, number], width: 1.0, height: 0.35 },
  { id: 'mount-arm', position: [0.3, 0.75, 0.2] as [number, number, number], width: 0.18, height: 0.18 },
  { id: 'mount-bin-red', position: [0.5, 0.75, -0.12] as [number, number, number], width: 0.18, height: 0.12 },
  { id: 'mount-bin-blue', position: [0.5, 0.75, 0.08] as [number, number, number], width: 0.18, height: 0.12 },
]

export const industrialWorkbench1200: DeviceDefinition = {
  ref: deviceRef('industrial-workbench-1200'),
  ports: tableMounts.map((mount) =>
    mech(
      mount.id,
      localPose(mount.position, ROT_X_NEG_90),
      planeMount(mount.width, mount.height, fixedJoint()),
    ),
  ),
  parts: [],
  visuals: [visualRef('industrial-workbench-1200')],
  parameters: {
    lengthM: param(1.2, 'm'),
    widthM: param(0.6, 'm'),
    heightM: param(0.75, 'm'),
    topThicknessM: param(0.03, 'm'),
    loadCapacityKg: param(50, 'kg'),
    friction: param(0.6),
    massKg: param(28, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'table',
    mechanical: 'table',
  }),
  annotations: [
    { partPath: [], text: '1200 × 600 × 750 mm 工业实训工作台：台面高 0.75 m，耐磨浅灰台面，铝型材桌腿；预设输送段、机械臂与红/蓝料盒安装面。' },
    { partPath: [], text: '台面安装面：mount-conveyor（x=-0.10, z=0）、mount-arm（x=0.30, z=0.20）、mount-bin-red（x=0.50, z=-0.12）、mount-bin-blue（x=0.50, z=0.08）。' },
  ],
}
