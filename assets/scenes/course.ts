import type { CourseEdition, CourseStep, ExperimentDesign } from '@edu/contracts'
import { definitionById } from '../definitions/index'
import { expandDeviceAssembly, sceneJoint } from '../src/assembly'
import { fixedJoint, portPose } from '../src/device'
import { lookAtPose, pose } from '../src/pose'
import { createScene } from './helpers'
import { lineFollower, analogControl, sorting } from './lessons'

const tableDef = definitionById['industrial-workbench-1200']
const armDef = definitionById['robot-arm-4dof']

export const courseScene: ExperimentDesign = createScene({
  depth: 'basic',
  products: ['course', 'robot-lab', 'industrial-lab'],
  devices: [
    { id: 'table', definition: tableDef.ref, transform: pose([0, 0, 0]), parameters: {} },
    { id: 'arm', definition: armDef.ref, transform: pose([0.3, 0.75, 0.2]), parameters: {} },
  ],
  connections: [
    ...expandDeviceAssembly('arm', armDef, definitionById),
    sceneJoint(
      'joint-table-arm',
      { deviceId: 'table', portId: 'mount-arm', local: portPose(tableDef, 'mount-arm') },
      { deviceId: 'arm', portId: 'base-mount', local: portPose(armDef, 'base-mount') },
      fixedJoint(),
    ),
  ],
  environment: {
    ambientLightLux: 500,
    temperatureC: 25,
    gravity: 9.81,
  },
  deviceState: {
    arm: {
      'joint-base': -0.65,
      'joint-shoulder': -0.32,
      'joint-elbow': 0.5,
      gripperOpeningM: 0.02,
    },
  },
})

const steps: CourseStep[] = [
  {
    id: 'step-overview',
    text: '观察整机：4 自由度桌面机械臂由底座、回转台、大臂、小臂和夹爪组成，底座固定在 0.75 m 高的实验台安装面上。',
    target: { deviceId: 'arm', partPath: [] },
    camera: lookAtPose([0.62, 1.12, 0.76], [0.2, 0.85, 0.32]),
  },
  {
    id: 'step-turntable',
    text: '定位回转台：底座内舵机通过 joint-base 绕竖直轴驱动回转台，范围 -90°～+90°，对应控制端 pwm-base。',
    target: { deviceId: 'arm', partPath: ['turntable'] },
    camera: lookAtPose([0.53, 0.98, 0.5], [0.28, 0.82, 0.23]),
  },
  {
    id: 'step-upper-arm',
    text: '拆下大臂：沿 +Y 方向抬起并移出肩关节，露出回转台顶部的肩轴孔与 160 mm 大臂连杆。',
    target: { deviceId: 'arm', partPath: ['turntable', 'upper-arm'] },
    camera: lookAtPose([0.78, 1.22, 0.81], [0.23, 0.94, 0.32]),
    offsets: [
      { deviceId: 'arm', partPath: ['turntable', 'upper-arm'], offset: [0, 0.14, 0.02] },
    ],
  },
  {
    id: 'step-forearm',
    text: '拆下小臂：将 140 mm 小臂从大臂末端的肘关节移出，观察肘轴与限位 0°～+135°。',
    target: { deviceId: 'arm', partPath: ['turntable', 'upper-arm', 'forearm'] },
    camera: lookAtPose([0.85, 1.23, 0.93], [0.24, 0.98, 0.36]),
    offsets: [
      { deviceId: 'arm', partPath: ['turntable', 'upper-arm'], offset: [0, 0.14, 0.02] },
      { deviceId: 'arm', partPath: ['turntable', 'upper-arm', 'forearm'], offset: [0.04, 0.06, 0.07] },
    ],
  },
  {
    id: 'step-gripper',
    text: '拆下夹爪：从腕部固定座取下两指夹爪，夹爪开口行程 0～40 mm，可夹持 40 mm 立方物料。',
    target: { deviceId: 'arm', partPath: ['turntable', 'upper-arm', 'forearm', 'gripper'] },
    camera: lookAtPose([0.91, 1.26, 1.04], [0.26, 0.98, 0.4]),
    offsets: [
      { deviceId: 'arm', partPath: ['turntable', 'upper-arm'], offset: [0, 0.14, 0.02] },
      { deviceId: 'arm', partPath: ['turntable', 'upper-arm', 'forearm'], offset: [0.04, 0.06, 0.07] },
      { deviceId: 'arm', partPath: ['turntable', 'upper-arm', 'forearm', 'gripper'], offset: [0.07, 0.02, 0.1] },
    ],
  },
  {
    id: 'step-restore',
    text: '复原整机：按相反顺序装回夹爪、小臂和大臂，检查各部件回到原位且关节与预装连接保持一致。',
    target: { deviceId: 'arm', partPath: [] },
    camera: lookAtPose([0.62, 1.12, 0.76], [0.2, 0.85, 0.32]),
  },
]

export const courseEdition: CourseEdition = {
  courseId: 'course-robot-arm-structure',
  version: '1.0.0',
  title: '4 自由度机械臂拆解与结构认知',
  chapters: [
    {
      id: 'chapter-1',
      title: '第一章 机械臂结构与拆解顺序',
      design: courseScene,
      steps,
    },
  ],
}

export const courseEditions: CourseEdition[] = [lineFollower, analogControl, sorting, courseEdition]
