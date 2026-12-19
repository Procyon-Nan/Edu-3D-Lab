import type { DeviceDefinition, JointSpec } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, libraryRef, visualRef } from '../src/refs'
import {
  anchorAtPort,
  elec,
  fixedJoint,
  jointConnection,
  localPose,
  mech,
  param,
  planeMount,
  pointMount,
  revoluteJoint,
} from '../src/device'
import { ROT_X_NEG_90, ROT_Y_POS_90, pose } from '../src/pose'

const deg = (value: number) => (value * Math.PI) / 180

const baseJointLimits: JointSpec = revoluteJoint({ min: deg(-90), max: deg(90) })
const shoulderJointLimits: JointSpec = revoluteJoint({ min: deg(-20), max: deg(80) })
const elbowJointLimits: JointSpec = revoluteJoint({ min: 0, max: deg(135) })

export const servoSetSg90: DeviceDefinition = {
  ref: deviceRef('servo-sg90'),
  ports: [
    elec('5v', pose([-0.016, 0.006, -0.01]), 'in'),
    elec('gnd', pose([-0.016, 0.006, -0.004]), 'passive'),
    elec('pwm', pose([-0.016, 0.006, 0.002]), 'in'),
    mech('mount', localPose([0, 0.015, 0], ROT_X_NEG_90), planeMount(0.032, 0.0122, fixedJoint())),
    mech('horn', localPose([0, 0.029, 0], ROT_X_NEG_90), pointMount(revoluteJoint({ min: deg(-90), max: deg(90) }))),
  ],
  parts: [],
  visuals: [visualRef('servo-sg90')],
  parameters: {
    operatingMinV: param(4.8, 'V'),
    operatingMaxV: param(6.0, 'V'),
    pwmFrequencyHz: param(50, 'Hz'),
    pulseMinUs: param(500, 'µs'),
    pulseMaxUs: param(2400, 'µs'),
    angleMinDeg: param(-90, '°'),
    angleMaxDeg: param(90, '°'),
    stallTorqueNm: param(0.176, 'N·m'),
    speedSecPer60Deg: param(0.1, 's'),
    stallCurrentA: param(0.65, 'A'),
    runningCurrentA: param(0.12, 'A'),
    idleCurrentMa: param(5, 'mA'),
    bodySizeM: param('22.8×12.2×22.5', 'mm'),
    massKg: param(0.009, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'servo-sg90',
    electrical: 'servo-sg90',
    mechanical: 'servo-sg90',
    libraries: [libraryRef('servo')],
  }),
  annotations: [
    { partPath: [], text: 'SG90 9 g 微型舵机：4.8–6.0 V 供电，50 Hz PWM，500–2400 µs 对应 -90°～+90°，堵转转矩约 0.176 N·m，0.1 s/60°。' },
    { partPath: [], text: '棕/红/橙三线依次为 gnd、5v、pwm；输出花键轴 horn 绕局部 +Y 转动，可用于机械臂关节与夹爪。' },
  ],
}

const turntableMountLocal = pose([0, 0.04, 0], ROT_X_NEG_90)
const baseMountLocal = pose([0, 0, 0], ROT_X_NEG_90)
const turntablePartLocal = pose([0, 0.04, 0])

export const robotArm4dof: DeviceDefinition = {
  ref: deviceRef('robot-arm-4dof'),
  ports: [
    elec('pwm-base', pose([-0.03, 0.018, -0.05]), 'in'),
    elec('pwm-shoulder', pose([-0.018, 0.018, -0.05]), 'in'),
    elec('pwm-elbow', pose([-0.006, 0.018, -0.05]), 'in'),
    elec('pwm-gripper', pose([0.006, 0.018, -0.05]), 'in'),
    elec('5v', pose([0.018, 0.018, -0.05]), 'in'),
    elec('gnd', pose([0.03, 0.018, -0.05]), 'passive'),
    mech('base-mount', baseMountLocal, planeMount(0.17, 0.17, fixedJoint())),
    mech('turntable-mount', turntableMountLocal, pointMount(baseJointLimits)),
  ],
  parts: [
    {
      key: 'turntable',
      definition: deviceRef('arm-turntable'),
      local: turntablePartLocal,
      access: 'assembly',
    },
  ],
  assemblyConnections: [
    jointConnection(
      'joint-base',
      anchorAtPort([], 'turntable-mount', turntableMountLocal),
      anchorAtPort(['turntable'], 'mount-base', pose([0, 0, 0], ROT_X_NEG_90)),
      baseJointLimits,
    ),
  ],
  visuals: [visualRef('robot-arm-4dof')],
  parameters: {
    dof: param(4, 'count'),
    reachM: param(0.42, 'm'),
    payloadKg: param(0.2, 'kg'),
    servoCount: param(4, 'count'),
    pwmFrequencyHz: param(50, 'Hz'),
    baseYawMinDeg: param(-90, '°'),
    baseYawMaxDeg: param(90, '°'),
    shoulderMinDeg: param(-20, '°'),
    shoulderMaxDeg: param(80, '°'),
    elbowMinDeg: param(0, '°'),
    elbowMaxDeg: param(135, '°'),
    gripperStrokeM: param(0.04, 'm', 0, 0.04),
    basePlateDiameterM: param(0.17, 'm'),
    massKg: param(0.32, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'robot-arm',
    electrical: 'robot-arm',
    mechanical: 'robot-arm',
  }),
  annotations: [
    { partPath: ['turntable'], text: '回转台（assembly）：底座旋转关节 joint-base 绕竖直 +Y 轴转动，范围 -90°～+90°，由 pwm-base 通道驱动。' },
    { partPath: ['turntable', 'upper-arm'], text: '大臂（assembly）：肩关节 joint-shoulder 绕局部 X 轴俯仰，范围 -20°～+80°，长 160 mm，由 pwm-shoulder 驱动。' },
    { partPath: ['turntable', 'upper-arm', 'forearm'], text: '小臂（assembly）：肘关节 joint-elbow 绕局部 X 轴俯仰，范围 0°～+135°，长 140 mm，由 pwm-elbow 驱动。' },
    { partPath: ['turntable', 'upper-arm', 'forearm', 'gripper'], text: '夹爪（assembly）：腕部固定于小臂末端，开口行程 0～40 mm，由 pwm-gripper 驱动；内腔可夹持 40 mm 物料块。' },
    { partPath: [], text: '4 自由度桌面机械臂：底座回转 + 肩俯仰 + 肘俯仰 + 夹爪开合，最大臂展 0.42 m，额定负载 0.2 kg；底座 170 mm 安装面固定于实验台。' },
    { partPath: [], text: '控制接口位于底座后侧：pwm-base、pwm-shoulder、pwm-elbow、pwm-gripper、5v、gnd，对应四路 50 Hz SG90 舵机信号与 5 V 供电。' },
  ],
}

export const armTurntable: DeviceDefinition = {
  ref: deviceRef('arm-turntable'),
  ports: [
    mech('mount-base', pose([0, 0, 0], ROT_X_NEG_90), pointMount(baseJointLimits)),
    mech('shoulder-mount', pose([0, 0.07, 0], ROT_Y_POS_90), pointMount(shoulderJointLimits)),
  ],
  parts: [
    {
      key: 'upper-arm',
      definition: deviceRef('arm-upper-link'),
      local: pose([0, 0.07, 0]),
      access: 'assembly',
    },
  ],
  assemblyConnections: [
    jointConnection(
      'joint-shoulder',
      anchorAtPort([], 'shoulder-mount', pose([0, 0.07, 0], ROT_Y_POS_90)),
      anchorAtPort(['upper-arm'], 'mount-base', pose([0, 0, 0], ROT_Y_POS_90)),
      shoulderJointLimits,
    ),
  ],
  visuals: [visualRef('arm-turntable')],
  parameters: {
    massKg: param(0.12, 'kg'),
    shoulderHeightM: param(0.07, 'm'),
    discDiameterM: param(0.09, 'm'),
  },
  models: buildDepthModels({
    behavior: 'arm-link',
    mechanical: 'arm-turntable',
  }),
  annotations: [
    { partPath: ['upper-arm'], text: '大臂通过肩关节安装于回转台顶部 70 mm 处，可整体拆下。' },
  ],
}

export const armUpperLink: DeviceDefinition = {
  ref: deviceRef('arm-upper-link'),
  ports: [
    mech('mount-base', pose([0, 0, 0], ROT_Y_POS_90), pointMount(shoulderJointLimits)),
    mech('elbow-mount', pose([0, 0, 0.16], ROT_Y_POS_90), pointMount(elbowJointLimits)),
  ],
  parts: [
    {
      key: 'forearm',
      definition: deviceRef('arm-forearm-link'),
      local: pose([0, 0, 0.16]),
      access: 'assembly',
    },
  ],
  assemblyConnections: [
    jointConnection(
      'joint-elbow',
      anchorAtPort([], 'elbow-mount', pose([0, 0, 0.16], ROT_Y_POS_90)),
      anchorAtPort(['forearm'], 'mount-base', pose([0, 0, 0], ROT_Y_POS_90)),
      elbowJointLimits,
    ),
  ],
  visuals: [visualRef('arm-upper-link')],
  parameters: {
    massKg: param(0.08, 'kg'),
    lengthM: param(0.16, 'm'),
    beamWidthM: param(0.022, 'm'),
    beamHeightM: param(0.014, 'm'),
  },
  models: buildDepthModels({
    behavior: 'arm-link',
    mechanical: 'arm-upper-link',
  }),
  annotations: [
    { partPath: ['forearm'], text: '小臂铰接于大臂末端肘关节（z=160 mm），可整体拆下。' },
  ],
}

export const armForearmLink: DeviceDefinition = {
  ref: deviceRef('arm-forearm-link'),
  ports: [
    mech('mount-base', pose([0, 0, 0], ROT_Y_POS_90), pointMount(elbowJointLimits)),
    mech('gripper-mount', pose([0, 0, 0.14]), pointMount(fixedJoint())),
  ],
  parts: [
    {
      key: 'gripper',
      definition: deviceRef('arm-gripper'),
      local: pose([0, 0, 0.14]),
      access: 'assembly',
    },
  ],
  assemblyConnections: [
    jointConnection(
      'joint-wrist',
      anchorAtPort([], 'gripper-mount', pose([0, 0, 0.14])),
      anchorAtPort(['gripper'], 'mount-base', pose([0, 0, 0])),
      fixedJoint(),
    ),
  ],
  visuals: [visualRef('arm-forearm-link')],
  parameters: {
    massKg: param(0.05, 'kg'),
    lengthM: param(0.14, 'm'),
    beamWidthM: param(0.018, 'm'),
    beamHeightM: param(0.012, 'm'),
  },
  models: buildDepthModels({
    behavior: 'arm-link',
    mechanical: 'arm-forearm-link',
  }),
  annotations: [
    { partPath: ['gripper'], text: '夹爪固定在小臂末端腕部（z=140 mm），可整体拆下并更换。' },
  ],
}

export const armGripper: DeviceDefinition = {
  ref: deviceRef('arm-gripper'),
  ports: [
    mech('mount-base', pose([0, 0, 0]), pointMount(fixedJoint())),
  ],
  parts: [],
  visuals: [visualRef('arm-gripper')],
  parameters: {
    massKg: param(0.035, 'kg'),
    lengthM: param(0.06, 'm'),
    openingMinM: param(0, 'm'),
    openingMaxM: param(0.04, 'm'),
    gripZoneLengthM: param(0.04, 'm'),
  },
  models: buildDepthModels({
    behavior: 'arm-link',
    mechanical: 'arm-gripper',
  }),
  annotations: [
    { partPath: [], text: '两指平行夹爪：腕部固定座 34 × 22 mm，指尖开口 0–40 mm，可夹持 40 mm 立方体物料。' },
  ],
}
