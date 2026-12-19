import type { DeviceDefinition } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, visualRef } from '../src/refs'
import {
  anchorAtPort,
  fixedJoint,
  jointConnection,
  localPose,
  mech,
  param,
  planeMount,
  pointMount,
} from '../src/device'
import { ROT_X_NEG_90 } from '../src/pose'
import { dcMotorTt } from './motors'

const motorLocal = localPose([-0.45, 0.065, -0.164], [0, 0, 0, 1])
const sensorMountLocal = localPose([0.28, 0.174, 0], ROT_X_NEG_90)

export const conveyorBelt1000: DeviceDefinition = {
  ref: deviceRef('conveyor-belt-1000'),
  ports: [
    mech('base-mount', localPose([0, 0, 0], ROT_X_NEG_90), planeMount(1.0, 0.3, fixedJoint())),
    mech('sensor-mount', sensorMountLocal, planeMount(0.08, 0.04, fixedJoint())),
    mech('motor-mount', motorLocal, pointMount(fixedJoint())),
  ],
  parts: [
    {
      key: 'drive-motor',
      definition: dcMotorTt.ref,
      local: motorLocal,
      access: 'replaceable',
    },
  ],
  assemblyConnections: [
    jointConnection(
      'joint-drive-motor',
      anchorAtPort([], 'motor-mount', motorLocal),
      anchorAtPort(['drive-motor'], 'mount', localPose([0, 0, 0], [0, 0, 0, 1])),
      fixedJoint(),
    ),
  ],
  visuals: [visualRef('conveyor-belt-1000')],
  parameters: {
    beltLengthM: param(1.0, 'm'),
    beltWidthM: param(0.3, 'm'),
    beltTopLocalY: param(0.12, 'm'),
    frameHeightM: param(0.135, 'm'),
    drumRadiusM: param(0.02, 'm'),
    maxSpeedMps: param(0.3, 'm/s', 0, 0.3),
    detectionZoneX: param(0.28, 'm'),
    detectionZoneWidthM: param(0.12, 'm'),
    loadCapacityKg: param(2.0, 'kg'),
    massKg: param(12, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'conveyor',
    mechanical: 'conveyor',
  }),
  annotations: [
    { partPath: ['drive-motor'], text: '输送带驱动电机可整体替换为同接口直流电机；M+/M- 端子外露，由 TB6612FNG 的 A 路驱动。' },
    { partPath: [], text: '1000 mm 皮带输送段：带宽 300 mm，皮带上表面距底座 120 mm，沿局部 +X 方向输送，线速度由驱动电机经 20 mm 半径滚筒换算。' },
    { partPath: [], text: '检测安装面 sensor-mount 位于输送带 x=0.28 m 上方 174 mm，用于固定 TCS34725 颜色传感器；底面 base-mount 吸附在工作台安装面上。' },
  ],
}
