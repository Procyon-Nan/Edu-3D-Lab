import type { DeviceDefinition, PartSpec, PortSpec } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, visualRef } from '../src/refs'
import {
  anchorAtPort,
  fixedJoint,
  getPort,
  jointConnection,
  mech,
  param,
  planeMount,
  pointMount,
} from '../src/device'
import { ROT_180_Y, composePose, pose } from '../src/pose'
import { esp32DevkitV1 } from './esp32'
import { batteryPack4aa } from './passives'
import { motorDriverTb6612, trackingSensorTcrt5000 } from './sensors'
import { robotDriveModule } from './motors'

interface RobotPartSpec {
  key: string
  definition: DeviceDefinition
  local: ReturnType<typeof pose>
  mountPortId: string
  access: PartSpec['access']
}

function firstPartMount(
  key: string,
  definition: DeviceDefinition,
  local: RobotPartSpec['local'],
  access: PartSpec['access'],
): RobotPartSpec {
  return { key, definition, local, mountPortId: 'mount', access }
}

const robotParts: RobotPartSpec[] = [
  firstPartMount('drive-left', robotDriveModule, pose([-0.064, 0.0325, 0.02], ROT_180_Y), 'assembly'),
  firstPartMount('drive-right', robotDriveModule, pose([0.064, 0.0325, 0.02]), 'assembly'),
  firstPartMount('controller', esp32DevkitV1, pose([0, 0.0556, -0.015]), 'replaceable'),
  firstPartMount('driver', motorDriverTb6612, pose([0, 0.0556, 0.038]), 'replaceable'),
  firstPartMount('battery', batteryPack4aa, pose([0, 0.017, -0.015]), 'replaceable'),
  firstPartMount('sensor-left', trackingSensorTcrt5000, pose([-0.025, 0.014, 0.06]), 'replaceable'),
  firstPartMount('sensor-right', trackingSensorTcrt5000, pose([0.025, 0.014, 0.06]), 'replaceable'),
]

const robotRootPorts: PortSpec[] = []
const robotAssemblyConnections: NonNullable<DeviceDefinition['assemblyConnections']> = []

for (const part of robotParts) {
  const childPort = getPort(part.definition, part.mountPortId)
  const rootPortId = `mount-${part.key}`
  const rootPortLocal = composePose(part.local as DeviceDefinition['parts'][number]['local'], childPort.local)
  const mount =
    childPort.kind === 'mechanical' && childPort.mount && childPort.mount.shape === 'plane'
      ? planeMount(childPort.mount.width, childPort.mount.height, fixedJoint())
      : pointMount(fixedJoint())
  robotRootPorts.push(mech(rootPortId, rootPortLocal, mount))
  robotAssemblyConnections.push(
    jointConnection(
      `joint-${part.key}`,
      anchorAtPort([], rootPortId, rootPortLocal),
      anchorAtPort([part.key], part.mountPortId, childPort.local),
      fixedJoint(),
    ),
  )
}

export const trackingRobot2wd: DeviceDefinition = {
  ref: deviceRef('tracking-robot-2wd'),
  ports: robotRootPorts,
  parts: robotParts.map((part) => ({
    key: part.key,
    definition: part.definition.ref,
    local: part.local,
    access: part.access,
  })),
  assemblyConnections: robotAssemblyConnections,
  visuals: [visualRef('tracking-robot-2wd')],
  parameters: {
    wheelTrackM: param(0.116, 'm'),
    wheelRadiusM: param(0.0325, 'm'),
    sensorBaselineM: param(0.05, 'm'),
    chassisLengthM: param(0.15, 'm'),
    chassisWidthM: param(0.086, 'm'),
    totalMassKg: param(0.38, 'kg'),
    groundFriction: param(0.8),
  },
  models: buildDepthModels({
    behavior: 'tracking-robot',
    mechanical: 'tracking-robot',
  }),
  annotations: [
    { partPath: ['controller'], text: 'ESP32 开发板安装于底盘上方，可整板替换（replaceable）；板内模组、USB 桥与稳压器随整板封装。' },
    { partPath: ['drive-left'], text: '左驱动模块（assembly）：可进入后分别更换左侧电机与车轮；模块在底盘上镜像安装，轮心位于 x=-0.058 m。' },
    { partPath: ['drive-right'], text: '右驱动模块（assembly）：可进入后分别更换右侧电机与车轮；轮心位于 x=+0.058 m，两轮轮距 0.116 m。' },
    { partPath: ['driver'], text: 'TB6612FNG 电机驱动模块安装于底盘中央前部，通过 PWMA/AIN1/AIN2 与 PWMB/BIN1/BIN2 控制左右电机。' },
    { partPath: ['battery'], text: '4×AA 6 V 电池盒位于底盘下方，为电机 VM 供电并与控制电路共地。' },
    { partPath: ['sensor-left'], text: '左 TCRT5000 反射传感器安装于底盘前部下方，发射面朝下距地约 7.5 mm，基线距中心 0.025 m。' },
    { partPath: ['sensor-right'], text: '右 TCRT5000 反射传感器安装于底盘前部下方，与左探头横向间距 0.05 m，用于左右巡线偏差检测。' },
    { partPath: [], text: '2WD 差速循迹机器人：两驱动轮独立控制，后部万向球支撑；停止后可在开放层级拆换控制板、传感器、驱动模块内电机与车轮。' },
  ],
}
