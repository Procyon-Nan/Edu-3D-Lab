import type {
  AssetRef,
  Connection,
  DeviceDefinition,
  ExperimentDesign,
  ParametersMap,
  Pose,
  ProjectWrite,
  Sample,
} from './project'
import type {
  AssignmentRelease,
  Criterion,
  ExperimentTemplate,
  ProjectRecord,
} from './teaching'

function at(x = 0, y = 0, z = 0): Pose {
  return { position: [x, y, z], rotation: [0, 0, 0, 1] }
}

const esp32Ref: AssetRef = { assetId: 'esp32', version: 'v1' }
const resistorRef: AssetRef = { assetId: 'resistor', version: 'v1' }
const ledRef: AssetRef = { assetId: 'led', version: 'v1' }
const micropythonLibRef: AssetRef = { assetId: 'micropython-lib', version: 'v1' }

const esp32Definition: DeviceDefinition = {
  ref: esp32Ref,
  ports: [
    { id: 'gpio2', local: at(0.01, 0.01), direction: 'out', unit: 'V', kind: 'electrical' },
    { id: 'gpio4', local: at(0.015, 0.01), direction: 'out', unit: 'V', kind: 'electrical' },
    { id: '3v3', local: at(-0.01, 0.01), direction: 'out', unit: 'V', kind: 'electrical' },
    { id: 'gnd', local: at(-0.015, 0.01), direction: 'passive', unit: 'V', kind: 'electrical' },
  ],
  parts: [],
  visuals: [{ assetId: 'esp32-visual', version: 'v1' }],
  parameters: {
    supplyVoltage: { value: 3.3, unit: 'V', min: 3, max: 3.6 },
  },
  models: {
    standard: {
      behavior: { assetId: 'esp32-behavior', version: 'v1' },
      electrical: { assetId: 'esp32-electrical', version: 'v1' },
      libraries: [micropythonLibRef],
    },
  },
  annotations: [{ partPath: [], text: 'ESP32 开发板' }],
}

const resistorDefinition: DeviceDefinition = {
  ref: resistorRef,
  ports: [
    { id: 'a', local: at(-0.008), direction: 'passive', unit: 'V', kind: 'electrical' },
    { id: 'b', local: at(0.008), direction: 'passive', unit: 'V', kind: 'electrical' },
  ],
  parts: [],
  visuals: [{ assetId: 'resistor-visual', version: 'v1' }],
  parameters: {
    resistance: { value: 220, unit: 'Ω', min: 1, max: 1000000 },
  },
  models: {
    standard: {
      electrical: { assetId: 'resistor-electrical', version: 'v1' },
      libraries: [],
    },
  },
  annotations: [{ partPath: [], text: '限流电阻' }],
}

const ledDefinition: DeviceDefinition = {
  ref: ledRef,
  ports: [
    { id: 'anode', local: at(-0.005), direction: 'in', unit: 'V', kind: 'electrical' },
    { id: 'cathode', local: at(0.005), direction: 'out', unit: 'V', kind: 'electrical' },
  ],
  parts: [],
  visuals: [{ assetId: 'led-visual', version: 'v1' }],
  parameters: {
    forwardVoltage: { value: 2, unit: 'V', min: 1.8, max: 2.2 },
    forwardCurrent: { value: 0.01, unit: 'A', min: 0.001, max: 0.02 },
  },
  models: {
    standard: {
      behavior: { assetId: 'led-behavior', version: 'v1' },
      electrical: { assetId: 'led-electrical', version: 'v1' },
      libraries: [],
    },
  },
  annotations: [{ partPath: [], text: '发光二极管' }],
}

const ledDesign: ExperimentDesign = {
  schemaVersion: 1,
  depth: 'standard',
  products: ['circuit-lab', 'esp32-lab'],
  devices: [
    {
      id: 'board',
      definition: esp32Ref,
      transform: at(),
      parameters: {},
    },
    {
      id: 'resistor',
      definition: resistorRef,
      transform: at(0.03),
      parameters: { resistance: 220 },
    },
    {
      id: 'led',
      definition: ledRef,
      transform: at(0.06),
      parameters: {},
    },
  ],
  connections: [
    {
      id: 'wire-gpio2-resistor',
      kind: 'wire',
      parameters: {},
      a: { deviceId: 'board', partPath: [], portId: 'gpio2' },
      b: { deviceId: 'resistor', partPath: [], portId: 'a' },
    },
    {
      id: 'wire-resistor-led',
      kind: 'wire',
      parameters: {},
      a: { deviceId: 'resistor', partPath: [], portId: 'b' },
      b: { deviceId: 'led', partPath: [], portId: 'anode' },
    },
    {
      id: 'wire-led-gnd',
      kind: 'wire',
      parameters: {},
      a: { deviceId: 'led', partPath: [], portId: 'cathode' },
      b: { deviceId: 'board', partPath: [], portId: 'gnd' },
    },
  ],
  programs: [
    {
      boardId: 'board',
      activeLanguage: 'micropython',
      sources: {
        micropython: {
          entry: 'main.py',
          files: {
            'main.py':
              'from machine import Pin\n\nled = Pin(2, Pin.OUT)\nled.value(1)\n',
          },
        },
      },
    },
  ],
  initial: { environment: {}, deviceState: {} },
  assets: [esp32Ref, resistorRef, ledRef, micropythonLibRef],
}

export interface FixtureBundle {
  design: ExperimentDesign
  definitions: DeviceDefinition[]
}

export const ledFixture: FixtureBundle = {
  design: ledDesign,
  definitions: [esp32Definition, resistorDefinition, ledDefinition],
}

const chassisRef: AssetRef = { assetId: 'line-follower-chassis', version: 'v1' }
const driveModuleRef: AssetRef = { assetId: 'drive-module', version: 'v1' }
const motorRef: AssetRef = { assetId: 'dc-motor', version: 'v1' }
const wheelRef: AssetRef = { assetId: 'wheel', version: 'v1' }
const irSensorV1Ref: AssetRef = { assetId: 'ir-sensor', version: 'v1' }
const irSensorV2Ref: AssetRef = { assetId: 'ir-sensor', version: 'v2' }
const buzzerRef: AssetRef = { assetId: 'buzzer', version: 'v1' }
const ballCasterRef: AssetRef = { assetId: 'ball-caster', version: 'v1' }

const chassisDefinition: DeviceDefinition = {
  ref: chassisRef,
  ports: [
    {
      id: 'casterMount',
      local: at(0, 0.02, 0.08),
      direction: 'passive',
      kind: 'mechanical',
      mount: { shape: 'point', joint: { kind: 'fixed' } },
    },
  ],
  parts: [
    {
      key: 'drive',
      definition: driveModuleRef,
      local: at(0, 0.03),
      access: 'assembly',
    },
    {
      key: 'sensor',
      definition: irSensorV1Ref,
      local: at(0, 0.015, -0.07),
      access: 'replaceable',
    },
    {
      key: 'board',
      definition: esp32Ref,
      local: at(0, 0.045),
      access: 'replaceable',
    },
    {
      key: 'buzzer',
      definition: buzzerRef,
      local: at(0, 0.02, 0.02),
      access: 'sealed',
    },
  ],
  visuals: [{ assetId: 'chassis-visual', version: 'v1' }],
  parameters: {
    wheelBase: { value: 0.11, unit: 'm', min: 0.05, max: 0.2 },
  },
  models: {
    standard: {
      behavior: { assetId: 'chassis-behavior', version: 'v1' },
      mechanical: { assetId: 'chassis-mechanical', version: 'v1' },
      libraries: [],
    },
  },
  annotations: [
    { partPath: ['drive', 'motor'], text: '驱动电机' },
    { partPath: ['sensor'], text: '红外反射传感器' },
  ],
}

const driveModuleDefinition: DeviceDefinition = {
  ref: driveModuleRef,
  ports: [],
  parts: [
    {
      key: 'motor',
      definition: motorRef,
      local: at(0.02),
      access: 'replaceable',
    },
    {
      key: 'wheel',
      definition: wheelRef,
      local: at(0.035),
      access: 'replaceable',
    },
  ],
  visuals: [{ assetId: 'drive-module-visual', version: 'v1' }],
  parameters: {
    reductionRatio: { value: 48, min: 1, max: 200 },
  },
  models: {
    standard: {
      behavior: { assetId: 'drive-behavior', version: 'v1' },
      mechanical: { assetId: 'drive-mechanical', version: 'v1' },
      libraries: [],
    },
  },
  annotations: [],
}

const dcMotorDefinition: DeviceDefinition = {
  ref: motorRef,
  ports: [
    {
      id: 'terminalPos',
      local: at(0, 0.005),
      direction: 'passive',
      unit: 'V',
      kind: 'electrical',
    },
    {
      id: 'terminalNeg',
      local: at(0, -0.005),
      direction: 'passive',
      unit: 'V',
      kind: 'electrical',
    },
    {
      id: 'shaft',
      local: at(0.02),
      direction: 'out',
      kind: 'mechanical',
    },
  ],
  parts: [],
  visuals: [{ assetId: 'dc-motor-visual', version: 'v1' }],
  parameters: {
    ratedVoltage: { value: 6, unit: 'V', min: 3, max: 9 },
    noLoadSpeed: { value: 200, unit: 'rad/s', min: 0, max: 300 },
  },
  models: {
    standard: {
      behavior: { assetId: 'motor-behavior', version: 'v1' },
      electrical: { assetId: 'motor-electrical', version: 'v1' },
      mechanical: { assetId: 'motor-mechanical', version: 'v1' },
      libraries: [],
    },
  },
  annotations: [],
}

const wheelDefinition: DeviceDefinition = {
  ref: wheelRef,
  ports: [
    {
      id: 'hub',
      local: at(),
      direction: 'passive',
      kind: 'mechanical',
      mount: { shape: 'point', joint: { kind: 'fixed' } },
    },
  ],
  parts: [],
  visuals: [{ assetId: 'wheel-visual', version: 'v1' }],
  parameters: {
    radius: { value: 0.022, unit: 'm', min: 0.01, max: 0.05 },
  },
  models: {
    standard: {
      mechanical: { assetId: 'wheel-mechanical', version: 'v1' },
      libraries: [],
    },
  },
  annotations: [],
}

function createIrSensorDefinition(ref: AssetRef, visualVersion: string): DeviceDefinition {
  return {
    ref,
    ports: [
      {
        id: 'vcc',
        local: at(-0.01, 0.005),
        direction: 'in',
        unit: 'V',
        kind: 'electrical',
      },
      {
        id: 'gnd',
        local: at(0, 0.005),
        direction: 'passive',
        unit: 'V',
        kind: 'electrical',
      },
      {
        id: 'out',
        local: at(0.01, 0.005),
        direction: 'out',
        unit: 'V',
        kind: 'electrical',
      },
    ],
    parts: [],
    visuals: [{ assetId: 'ir-sensor-visual', version: visualVersion }],
    parameters: {
      detectionDistance: { value: 0.015, unit: 'm', min: 0.002, max: 0.05 },
    },
    models: {
      standard: {
        behavior: { assetId: 'ir-sensor-behavior', version: 'v1' },
        electrical: { assetId: 'ir-sensor-electrical', version: 'v1' },
        libraries: [],
      },
    },
    annotations: [{ partPath: [], text: '红外反射传感器' }],
  }
}

const irSensorV1Definition = createIrSensorDefinition(irSensorV1Ref, 'v1')
const irSensorV2Definition = createIrSensorDefinition(irSensorV2Ref, 'v2')

const buzzerDefinition: DeviceDefinition = {
  ref: buzzerRef,
  ports: [
    {
      id: 'signal',
      local: at(0.005),
      direction: 'in',
      unit: 'V',
      kind: 'electrical',
    },
    {
      id: 'gnd',
      local: at(-0.005),
      direction: 'passive',
      unit: 'V',
      kind: 'electrical',
    },
  ],
  parts: [],
  visuals: [{ assetId: 'buzzer-visual', version: 'v1' }],
  parameters: {
    frequency: { value: 2400, unit: 'Hz', min: 200, max: 4000 },
  },
  models: {
    standard: {
      behavior: { assetId: 'buzzer-behavior', version: 'v1' },
      libraries: [],
    },
  },
  annotations: [],
}

const ballCasterDefinition: DeviceDefinition = {
  ref: ballCasterRef,
  ports: [
    {
      id: 'mount',
      local: at(),
      direction: 'passive',
      kind: 'mechanical',
      mount: { shape: 'point', joint: { kind: 'fixed' } },
    },
  ],
  parts: [],
  visuals: [{ assetId: 'ball-caster-visual', version: 'v1' }],
  parameters: {
    radius: { value: 0.008, unit: 'm', min: 0.004, max: 0.02 },
  },
  models: {
    standard: {
      mechanical: { assetId: 'ball-caster-mechanical', version: 'v1' },
      libraries: [],
    },
  },
  annotations: [],
}

const lineFollowerConnections: Connection[] = [
  {
    id: 'wire-sensor-out',
    kind: 'wire',
    parameters: {},
    a: { deviceId: 'robot', partPath: ['board'], portId: 'gpio2' },
    b: { deviceId: 'robot', partPath: ['sensor'], portId: 'out' },
  },
  {
    id: 'wire-sensor-power',
    kind: 'wire',
    parameters: {},
    a: { deviceId: 'robot', partPath: ['board'], portId: '3v3' },
    b: { deviceId: 'robot', partPath: ['sensor'], portId: 'vcc' },
  },
  {
    id: 'wire-sensor-ground',
    kind: 'wire',
    parameters: {},
    a: { deviceId: 'robot', partPath: ['board'], portId: 'gnd' },
    b: { deviceId: 'robot', partPath: ['sensor'], portId: 'gnd' },
  },
  {
    id: 'wire-motor-drive',
    kind: 'wire',
    parameters: {},
    a: { deviceId: 'robot', partPath: ['board'], portId: 'gpio4' },
    b: { deviceId: 'robot', partPath: ['drive', 'motor'], portId: 'terminalPos' },
  },
  {
    id: 'wire-motor-ground',
    kind: 'wire',
    parameters: {},
    a: { deviceId: 'robot', partPath: ['board'], portId: 'gnd' },
    b: { deviceId: 'robot', partPath: ['drive', 'motor'], portId: 'terminalNeg' },
  },
  {
    id: 'joint-caster',
    kind: 'joint',
    parameters: {},
    a: {
      deviceId: 'robot',
      partPath: [],
      portId: 'casterMount',
      local: at(0, 0.02, 0.08),
    },
    b: {
      deviceId: 'caster',
      partPath: [],
      portId: 'mount',
      local: at(),
    },
    joint: { kind: 'fixed' },
  },
]

const lineFollowerState: Record<string, ParametersMap> = {
  robot: { power: 1 },
}

const lineFollowerDesign: ExperimentDesign = {
  schemaVersion: 1,
  depth: 'standard',
  products: ['robot-lab', 'esp32-lab'],
  devices: [
    {
      id: 'robot',
      definition: chassisRef,
      transform: at(),
      parameters: {},
      partOverrides: [
        {
          partPath: ['sensor'],
          part: {
            definition: irSensorV2Ref,
            local: at(0, 0.015, -0.07),
            parameters: { detectionDistance: 0.02 },
          },
        },
        {
          partPath: ['drive', 'wheel'],
          part: {
            definition: wheelRef,
            local: at(0.035),
            parameters: { radius: 0.024 },
          },
        },
      ],
    },
    {
      id: 'caster',
      definition: ballCasterRef,
      transform: at(0, 0.015, 0.08),
      parameters: {},
    },
  ],
  connections: lineFollowerConnections,
  programs: [
    {
      boardId: 'robot',
      activeLanguage: 'micropython',
      sources: {
        micropython: {
          entry: 'main.py',
          files: {
            'main.py':
              'from machine import Pin, PWM\n\nsensor = Pin(2, Pin.IN)\ndrive = PWM(Pin(4), freq=1000)\nwhile True:\n    drive.duty_u16(40000 if sensor.value() else 12000)\n',
          },
        },
      },
    },
  ],
  initial: { environment: {}, deviceState: lineFollowerState },
  assets: [
    chassisRef,
    driveModuleRef,
    motorRef,
    wheelRef,
    irSensorV1Ref,
    irSensorV2Ref,
    esp32Ref,
    buzzerRef,
    ballCasterRef,
    micropythonLibRef,
  ],
}

export const lineFollowerFixture: FixtureBundle = {
  design: lineFollowerDesign,
  definitions: [
    chassisDefinition,
    driveModuleDefinition,
    dcMotorDefinition,
    wheelDefinition,
    irSensorV1Definition,
    irSensorV2Definition,
    esp32Definition,
    buzzerDefinition,
    ballCasterDefinition,
  ],
}

const assignmentCriteria: Criterion[] = [
  {
    id: 'criterion-report',
    description: '记录实验现象并分析循迹控制过程',
    points: 40,
    kind: 'manual',
  },
  {
    id: 'criterion-sensor',
    description: '传感器输出端口已连接',
    points: 10,
    kind: 'design',
    measurement: {
      object: { deviceId: 'robot', partPath: ['sensor'], portId: 'out' },
      metricId: 'port-connected',
    },
    check: { operator: 'is', target: true },
  },
  {
    id: 'criterion-line-follow',
    description: '在规定时间内完成循迹',
    points: 50,
    kind: 'simulation',
    measurement: {
      object: { deviceId: 'robot', partPath: [] },
      metricId: 'lap-time',
    },
    scenario: { assetId: 'track-scenario', version: 'v1' },
    check: { operator: 'within', target: 30, tolerance: 2, unit: 's' },
  },
]

const assignmentContent: ExperimentTemplate = {
  title: '循迹小车实验',
  courseSource: {
    courseId: 'course-line-follower',
    version: 'v1',
    chapterId: 'chapter-1',
  },
  objectives: ['理解红外反射传感器的工作原理', '使用 PWM 控制驱动电机完成循迹'],
  steps: ['装配循迹小车并检查接线', '编写循迹程序并保存', '运行仿真并记录测量结果'],
  design: lineFollowerDesign,
  policy: {
    language: 'micropython',
    lockHardware: true,
    assistantMode: 'guide',
    requireReport: true,
    aiReview: true,
    assessmentSeconds: 60,
  },
  criteria: assignmentCriteria,
}

export const publishedAssignmentFixture: AssignmentRelease = {
  assignmentId: 'assignment-line-follower-2026',
  classId: 'class-robot-101',
  teacherId: 'teacher-001',
  publishedAt: '2026-12-18T08:00:00Z',
  content: assignmentContent,
}

export type SubmittedProjectFixture = Extract<ProjectRecord, { status: 'submitted' }>

export const submittedProjectFixture: SubmittedProjectFixture = {
  projectId: 'project-line-follower-student-001',
  title: '循迹机器人',
  revision: 3,
  status: 'submitted',
  assignmentId: publishedAssignmentFixture.assignmentId,
  design: lineFollowerDesign,
  report: { fileId: 'report-001', version: 'v1' },
  submittedAt: '2026-12-18T09:30:00Z',
  submissionRequestId: 'submit-req-001',
  assessment: {
    source: 'student-browser',
    assignmentId: publishedAssignmentFixture.assignmentId,
    designDigest: 'sha256:line-follower-fixture',
    measurements: [
      {
        criterionId: 'criterion-sensor',
        valid: true,
        value: true,
        unit: 'boolean',
      },
      {
        criterionId: 'criterion-line-follow',
        valid: false,
        diagnosticId: 'diagnostic-lap-time-1',
      },
    ],
  },
}

export const samplesFixture: Sample[] = [
  { time: 0.12, valid: true, value: 0 },
  { time: 0.13, valid: false, diagnosticId: 'network-17' },
]

export const projectWriteSampleFixture: ProjectWrite = {
  expectedRevision: 7,
  design: {
    schemaVersion: 1,
    depth: 'standard',
    products: ['esp32-lab'],
    devices: [
      {
        id: 'board',
        definition: { assetId: 'esp32', version: 'v1' },
        transform: at(),
        parameters: {},
      },
    ],
    connections: [],
    programs: [
      {
        boardId: 'board',
        activeLanguage: 'micropython',
        sources: {
          micropython: { entry: 'main.py', files: { 'main.py': 'print(1)' } },
        },
      },
    ],
    initial: { environment: {}, deviceState: {} },
    assets: [
      { assetId: 'esp32', version: 'v1' },
      { assetId: 'micropython-lib', version: 'v1' },
    ],
  },
}

export const fixtures = {
  led: ledFixture,
  lineFollower: lineFollowerFixture,
  publishedAssignment: publishedAssignmentFixture,
  submittedProject: submittedProjectFixture,
  samples: samplesFixture,
  projectWrite: projectWriteSampleFixture,
}
