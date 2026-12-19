import type {
  Depth,
  DeviceDefinition,
  ExperimentDesign,
  Id,
  Interaction,
  Language,
  ParametersMap,
  Pose,
  Vec3,
} from '@edu/contracts'
import {
  behaviorAssetIds,
  classifyDefinition,
} from '../catalog'
import {
  clonePose,
  composePose,
  resolveAssembly,
  rotationY,
  yawFromQuat,
  type ResolvedAssemblyDevice,
  type ResolvedAssemblyPart,
} from '../assembly'

export interface ExperimentProgramSummary {
  boardId: Id
  language: Language
  entry: string
  files: string[]
}

export interface RobotExperimentContext {
  robot: ResolvedAssemblyDevice | null
  track: ResolvedAssemblyDevice | null
  trackParameters: ParametersMap | null
  trackStartPose: Pose | null
  robotStartPose: Pose | null
  alignedWithTrack: boolean | null
  program: ExperimentProgramSummary | null
  sensors: ResolvedAssemblyPart[]
  motors: ResolvedAssemblyPart[]
  wheels: ResolvedAssemblyPart[]
  controllers: ResolvedAssemblyPart[]
}

export interface ObservationItem {
  id: string
  title: string
  detail: string
}

export interface ObservationDepthGuide {
  depth: Depth
  label: string
  summary: string
  items: ObservationItem[]
}

export const OBSERVATION_DEPTH_GUIDES: Record<Depth, ObservationDepthGuide> = {
  basic: {
    depth: 'basic',
    label: '基础仿真',
    summary: '观察程序输出左右轮驱动后，小车产生的位移与转向。',
    items: [
      {
        id: 'motion',
        title: '运动响应',
        detail: '观察小车位置、航向以及左右轮轴的转动方向。',
      },
      {
        id: 'drive-direction',
        title: '轮轴方向',
        detail: '对照左右电机端子接线与车轮转向，确认驱动正反方向。',
      },
    ],
  },
  standard: {
    depth: 'standard',
    label: '标准仿真',
    summary: '在运动响应基础上观察碰撞、受阻与探头读数变化。',
    items: [
      {
        id: 'motion',
        title: '运动响应',
        detail: '观察小车位移、航向和轮轴状态。',
      },
      {
        id: 'sensor',
        title: '探头读数',
        detail: '左右反射式探头读数随赛道反射率、安装位置与朝向变化。',
      },
      {
        id: 'obstacle',
        title: '碰撞与受阻',
        detail: '观察小车遇到障碍物或受阻时的运动变化与控制台诊断。',
      },
      {
        id: 'run-input',
        title: '运行输入',
        detail: '运行中可移动场景中的独立对象，停止仿真后恢复设计起点。',
      },
    ],
  },
  advanced: {
    depth: 'advanced',
    label: '进阶仿真',
    summary: '在同一仿真时间轴上对照绕组电流、轴转矩与实际轴转速。',
    items: [
      {
        id: 'motor-coupling',
        title: '机电双向联动',
        detail: '绕组电流经转矩常数换算为轴转矩，实际轴转速经反电动势反馈至电路。',
      },
      {
        id: 'motor-compare',
        title: '电机曲线对照',
        detail: '在同一时间轴分别观察左右电机的电流（A）、转矩（N·m）与转速（rad/s）。',
      },
      {
        id: 'sensor',
        title: '探头与受阻',
        detail: '结合探头读数、障碍物位置与运行姿态判断循迹与受阻情况。',
      },
    ],
  },
}

export function observationGuide(depth: Depth): ObservationDepthGuide {
  return OBSERVATION_DEPTH_GUIDES[depth]
}

function hasParam(definition: DeviceDefinition, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(definition.parameters, key)
}

export function isTrackLikeDevice(device: ResolvedAssemblyDevice): boolean {
  const rootPart = device.parts[0]
  if (rootPart === undefined) return false
  if (classifyDefinition(rootPart.definition) === 'track') return true
  return (
    hasParam(rootPart.definition, 'startX') &&
    hasParam(rootPart.definition, 'startZ') &&
    hasParam(rootPart.definition, 'startHeadingRad')
  )
}

export function detectRobotDevice(
  devices: readonly ResolvedAssemblyDevice[],
): ResolvedAssemblyDevice | null {
  let best: ResolvedAssemblyDevice | null = null
  let bestScore = 0
  for (const device of devices) {
    const rootPart = device.parts[0]
    if (rootPart === undefined) continue
    if (isTrackLikeDevice(device)) continue
    const categories = new Set(
      device.parts.map((part) => classifyDefinition(part.definition)),
    )
    const behaviorText = behaviorAssetIds(rootPart.definition).join(' ')
    let score = 0
    if (hasParam(rootPart.definition, 'wheelTrackM') || /tracking-robot/i.test(behaviorText)) {
      score = 100
    } else if (categories.has('motor') && categories.has('sensor')) {
      score = 80
    } else if (categories.has('motor')) {
      score = 60
    } else if (categories.has('sensor')) {
      score = 40
    } else if (rootPart.definition.parts.length > 0) {
      score = 20
    }
    if (score > bestScore) {
      bestScore = score
      best = device
    }
  }
  return best
}

function readNumberParam(parameters: ParametersMap, key: string): number | null {
  const value = parameters[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function describeProgram(
  design: ExperimentDesign,
  robotId: Id | null,
): ExperimentProgramSummary | null {
  const candidates = robotId === null
    ? design.programs
    : design.programs.filter((program) => program.boardId === robotId)
  const program = candidates[0] ?? (robotId === null ? design.programs[0] : undefined)
  if (program === undefined) return null
  if (program.activeLanguage === 'blocks') {
    return {
      boardId: program.boardId,
      language: 'blocks',
      entry: 'blocks.ubp',
      files: program.sources.blocks === undefined ? [] : ['blocks.ubp'],
    }
  }
  const text =
    program.activeLanguage === 'micropython'
      ? program.sources.micropython
      : program.sources.arduino
  if (text === undefined) {
    return {
      boardId: program.boardId,
      language: program.activeLanguage,
      entry: '',
      files: [],
    }
  }
  return {
    boardId: program.boardId,
    language: program.activeLanguage,
    entry: text.entry,
    files: Object.keys(text.files),
  }
}

function normalizedAngleDiff(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))
}

function posesAligned(a: Pose, b: Pose): boolean {
  for (let index = 0; index < 3; index += 1) {
    if (Math.abs(a.position[index] - b.position[index]) > 0.002) return false
  }
  return normalizedAngleDiff(yawFromQuat(a.rotation), yawFromQuat(b.rotation)) < 0.01
}

export function findExperimentContext(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
): RobotExperimentContext {
  const devices = resolveAssembly(design, definitions)
  const robot = detectRobotDevice(devices)
  const track = devices.find(isTrackLikeDevice) ?? null

  let trackParameters: ParametersMap | null = null
  let trackStartPose: Pose | null = null
  if (track !== null) {
    const rootPart = track.parts[0]
    if (rootPart !== undefined) {
      trackParameters = { ...rootPart.parameters }
      const startX = readNumberParam(rootPart.parameters, 'startX')
      const startZ = readNumberParam(rootPart.parameters, 'startZ')
      const startHeading = readNumberParam(rootPart.parameters, 'startHeadingRad')
      if (startX !== null && startZ !== null && startHeading !== null) {
        const local: Pose = {
          position: [startX, 0, startZ],
          rotation: rotationY(startHeading),
        }
        trackStartPose = composePose(track.instance.transform, local)
      }
    }
  }

  const robotStartPose = robot === null ? null : clonePose(robot.instance.transform)
  const alignedWithTrack =
    robotStartPose === null || trackStartPose === null
      ? null
      : posesAligned(robotStartPose, trackStartPose)

  const parts = robot !== null
    ? robot.parts
    : devices.flatMap((device) => device.parts)

  const sensors: ResolvedAssemblyPart[] = []
  const motors: ResolvedAssemblyPart[] = []
  const wheels: ResolvedAssemblyPart[] = []
  const controllers: ResolvedAssemblyPart[] = []
  for (const part of parts) {
    const category = classifyDefinition(part.definition)
    if (category === 'sensor') sensors.push(part)
    else if (category === 'motor') motors.push(part)
    else if (category === 'wheel') wheels.push(part)
    else if (category === 'controller') controllers.push(part)
  }

  return {
    robot,
    track,
    trackParameters,
    trackStartPose,
    robotStartPose,
    alignedWithTrack,
    program: describeProgram(design, robot?.instance.id ?? null),
    sensors,
    motors,
    wheels,
    controllers,
  }
}

export const OBSTACLE_POSITION_INPUT = 'position'

export function buildObstaclePositionInteraction(
  deviceId: Id,
  position: Vec3,
): Interaction {
  return {
    target: { deviceId, partPath: [] },
    input: OBSTACLE_POSITION_INPUT,
    value: [position[0], position[1], position[2]],
  }
}

export function listObstacleCandidates(
  devices: readonly ResolvedAssemblyDevice[],
): ResolvedAssemblyDevice[] {
  return devices.filter((device) =>
    behaviorAssetIds(device.parts[0]!.definition).some((id) => id.startsWith('behavior-workpiece-')),
  )
}
