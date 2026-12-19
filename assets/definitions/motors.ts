import type { DeviceDefinition } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, visualRef } from '../src/refs'
import {
  anchorAtPort,
  elec,
  fixedJoint,
  jointConnection,
  mech,
  param,
  planeMount,
  pointMount,
} from '../src/device'
import { ROT_X_NEG_90, ROT_Y_POS_90, pose } from '../src/pose'

export const dcMotorTt: DeviceDefinition = {
  ref: deviceRef('dc-motor-tt-6v'),
  ports: [
    elec('M+', pose([0.004, 0.008, -0.057]), 'both'),
    elec('M-', pose([-0.004, 0.008, -0.057]), 'both'),
    mech('mount', pose([0, 0, 0]), pointMount(fixedJoint())),
    mech('shaft', pose([0, 0, 0.014]), pointMount(fixedJoint())),
  ],
  parts: [],
  visuals: [visualRef('dc-motor-tt-6v')],
  parameters: {
    ratedVoltageV: param(6, 'V'),
    noLoadSpeedRpm: param(200, 'rpm'),
    noLoadCurrentA: param(0.15, 'A'),
    stallTorqueNm: param(0.078, 'N·m'),
    stallCurrentA: param(0.422, 'A'),
    windingResistanceOhm: param(14.209, 'Ω'),
    backEmfConstantVsPerRad: param(0.1847, 'V·s/rad'),
    torqueConstantNmPerA: param(0.1847, 'N·m/A'),
    windingInductanceH: param(0.0005, 'H'),
    rotorInertiaKgm2: param(1.5e-6, 'kg·m²'),
    gearRatio: param(48, 'ratio'),
    gearboxWidthM: param(0.046, 'm'),
    gearboxHeightM: param(0.036, 'm'),
    overallLengthM: param(0.071, 'm'),
    shaftDiameterM: param(0.0055, 'm'),
    massKg: param(0.055, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'dc-motor',
    electrical: 'dc-motor',
    mechanical: 'dc-motor-tt',
  }),
  annotations: [
    { partPath: [], text: 'TT-130 塑料齿轮减速直流电机：额定 6 V，减速比 1:48，空载约 200 rpm / 0.15 A，堵转转矩约 0.078 N·m。' },
    { partPath: [], text: 'M+ 与 M- 为电机焊片端子，正电压 M+ 相对 M- 产生绕局部 +Z 轴的正转矩；轴端 shaft 用于固定车轮。' },
    { partPath: [], text: '进阶档绑定绕组电流、轴转矩、反电动势与机械轴角速度，满足 D94 双向机电联动。' },
  ],
}

export const dcMotorN20: DeviceDefinition = {
  ref: deviceRef('dc-motor-n20-6v'),
  ports: [
    elec('M+', pose([0.0025, 0.002, -0.035]), 'both'),
    elec('M-', pose([-0.0025, 0.002, -0.035]), 'both'),
    mech('mount', pose([0, 0, 0]), pointMount(fixedJoint())),
    mech('shaft', pose([0, 0, 0.012]), pointMount(fixedJoint())),
  ],
  parts: [],
  visuals: [visualRef('dc-motor-n20-6v')],
  parameters: {
    ratedVoltageV: param(6, 'V'),
    noLoadSpeedRpm: param(300, 'rpm'),
    noLoadCurrentA: param(0.08, 'A'),
    stallTorqueNm: param(0.04, 'N·m'),
    stallCurrentA: param(0.289, 'A'),
    windingResistanceOhm: param(20.73, 'Ω'),
    backEmfConstantVsPerRad: param(0.1382, 'V·s/rad'),
    torqueConstantNmPerA: param(0.1382, 'N·m/A'),
    windingInductanceH: param(0.00025, 'H'),
    rotorInertiaKgm2: param(2.2e-7, 'kg·m²'),
    gearRatio: param(30, 'ratio'),
    gearboxWidthM: param(0.012, 'm'),
    gearboxHeightM: param(0.01, 'm'),
    overallLengthM: param(0.047, 'm'),
    shaftDiameterM: param(0.003, 'm'),
    massKg: param(0.012, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'dc-motor',
    electrical: 'dc-motor',
    mechanical: 'dc-motor-n20',
  }),
  annotations: [
    { partPath: [], text: 'N20 金属齿轮减速直流电机：额定 6 V，减速比 1:30，空载约 300 rpm / 0.08 A，堵转转矩约 0.04 N·m。' },
    { partPath: [], text: '与 TT-130 共用同一版 dc-motor 行为与电气模型，仅额定参数与外观尺寸不同，用于 D98 制作流程对比。' },
  ],
}

export const robotWheel65: DeviceDefinition = {
  ref: deviceRef('robot-wheel-65mm'),
  ports: [
    mech('hub', pose([0, 0, 0], ROT_Y_POS_90), pointMount(fixedJoint())),
  ],
  parts: [],
  visuals: [visualRef('robot-wheel-65mm')],
  parameters: {
    diameterM: param(0.065, 'm'),
    widthM: param(0.026, 'm'),
    massKg: param(0.032, 'kg'),
    friction: param(0.9),
    rollingResistance: param(0.015),
  },
  models: buildDepthModels({
    behavior: 'wheel',
    mechanical: 'wheel',
  }),
  annotations: [
    { partPath: [], text: '65 mm 橡胶轮胎驱动轮，宽 26 mm，轮毂接口 hub 与电机输出轴同轴固定；轮轴沿局部 X 轴。' },
  ],
}

const driveMotorLocal = pose([-0.02, 0, 0], ROT_Y_POS_90)
const driveWheelLocal = pose([-0.006, 0, 0])
const driveMountLocal = pose([-0.018, 0.021, 0], ROT_X_NEG_90)

export const robotDriveModule: DeviceDefinition = {
  ref: deviceRef('robot-drive-module'),
  ports: [
    mech('mount', driveMountLocal, planeMount(0.032, 0.042, fixedJoint())),
    mech('mount-motor', driveMotorLocal, pointMount(fixedJoint())),
  ],
  parts: [
    {
      key: 'motor',
      definition: deviceRef('dc-motor-tt-6v'),
      local: driveMotorLocal,
      access: 'replaceable',
    },
    {
      key: 'wheel',
      definition: deviceRef('robot-wheel-65mm'),
      local: driveWheelLocal,
      access: 'replaceable',
    },
  ],
  assemblyConnections: [
    jointConnection(
      'joint-motor',
      anchorAtPort([], 'mount-motor', driveMotorLocal),
      anchorAtPort(['motor'], 'mount', pose([0, 0, 0])),
      fixedJoint(),
    ),
    jointConnection(
      'joint-wheel',
      anchorAtPort(['motor'], 'shaft', pose([0, 0, 0.014])),
      anchorAtPort(['wheel'], 'hub', pose([0, 0, 0], ROT_Y_POS_90)),
      fixedJoint(),
    ),
  ],
  visuals: [visualRef('robot-drive-module')],
  parameters: {
    massKg: param(0.018, 'kg'),
    axleAxis: param('X'),
    wheelCenterLocalX: param(-0.006, 'm'),
  },
  models: buildDepthModels({
    behavior: 'drive-module',
    mechanical: 'drive-module',
  }),
  annotations: [
    { partPath: ['motor'], text: '驱动电机可整体更换为其他型号直流电机，保留 M+/M- 端子与输出轴接口。' },
    { partPath: ['wheel'], text: '车轮可独立拆换，通过固定关节固定在电机输出轴上，随转轴一起转动。' },
    { partPath: [], text: '驱动模块为可拆装层：学生可进入模块分别更换电机和车轮；外侧安装面 mount 吸附到底盘侧面。' },
  ],
}
