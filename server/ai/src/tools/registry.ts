import { jsonSchema, tool, type JSONSchema7, type Tool } from 'ai'
import type {
  AssignmentPolicy,
  KnowledgeToolName,
  Language,
} from '@edu/contracts'
import { KNOWLEDGE_TOOL_NAMES, LANGUAGES, TOOL_NAMES } from '@edu/contracts'
import type { ToolCall } from '@edu/contracts'

export type BrowserToolName = ToolCall['tool']
export type PlatformToolName = BrowserToolName | KnowledgeToolName

export interface ToolRegistryContext {
  mode: 'guide' | 'operate'
  lockHardware: boolean
  language: Language | 'free'
  readOnly: boolean
  hasGuide: boolean
  hasCourseSource: boolean
}

export interface ToolRegistry {
  sdkTools: Record<string, Tool>
  allowed: Set<PlatformToolName>
  modelNameToPlatform: Map<string, PlatformToolName>
  platformToModelName: Map<PlatformToolName, string>
}

export function toModelToolName(name: PlatformToolName): string {
  return name.replaceAll('.', '_')
}

const ALL_MODEL_TOOL_NAMES = new Map<string, PlatformToolName>()
for (const name of [...TOOL_NAMES, ...KNOWLEDGE_TOOL_NAMES] as PlatformToolName[]) {
  ALL_MODEL_TOOL_NAMES.set(toModelToolName(name), name)
  ALL_MODEL_TOOL_NAMES.set(name, name)
}

export function resolveKnownPlatformToolName(modelName: string): PlatformToolName | undefined {
  return ALL_MODEL_TOOL_NAMES.get(modelName)
}

const TARGET_SCHEMA: JSONSchema7 = {
  type: 'object',
  description: '设备部件目标，partPath 为空数组时表示根部件',
  properties: {
    deviceId: { type: 'string' },
    partPath: { type: 'array', items: { type: 'string' } },
    portId: { type: 'string' },
  },
  required: ['deviceId', 'partPath'],
  additionalProperties: false,
}

const POSE_SCHEMA: JSONSchema7 = {
  type: 'object',
  description: '位姿：位置为 [x,y,z] 米，旋转四元数为 [x,y,z,w]',
  properties: {
    position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
    rotation: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 },
  },
  required: ['position', 'rotation'],
  additionalProperties: false,
}

const PARAMETERS_SCHEMA: JSONSchema7 = {
  type: 'object',
  additionalProperties: { type: ['string', 'number', 'boolean'] },
}

const EDIT_VALUE_SCHEMA: JSONSchema7 = {
  type: 'object',
  description:
    '结构化值，字段须符合项目契约：device 为 DeviceInstance；values 为参数表；change 为 PartOverride；connection 为 Connection；initial 为初始条件；pose 为位姿',
  additionalProperties: true,
}

function editVariant(kind: string, required: string[], properties: Record<string, unknown>) {
  return {
    type: 'object' as const,
    properties: {
      kind: { const: kind, type: 'string' as const },
      ...properties,
    },
    required: ['kind', ...required],
    additionalProperties: false,
  }
}

const DESIGN_EDIT_SCHEMA: JSONSchema7 = {
  oneOf: [
    editVariant('device.add', ['device'], { device: EDIT_VALUE_SCHEMA }),
    editVariant('device.remove', ['deviceId'], { deviceId: { type: 'string' } }),
    editVariant('device.move', ['deviceId', 'pose'], {
      deviceId: { type: 'string' },
      pose: POSE_SCHEMA,
    }),
    editVariant('device.parameters', ['deviceId', 'values'], {
      deviceId: { type: 'string' },
      values: PARAMETERS_SCHEMA,
    }),
    editVariant('part.set', ['deviceId', 'change'], {
      deviceId: { type: 'string' },
      change: EDIT_VALUE_SCHEMA,
    }),
    editVariant('connect', ['connection'], { connection: EDIT_VALUE_SCHEMA }),
    editVariant('disconnect', ['connectionId'], { connectionId: { type: 'string' } }),
    editVariant('initial.set', ['initial'], { initial: EDIT_VALUE_SCHEMA }),
  ],
}

const PROGRAM_EDIT_SCHEMA: JSONSchema7 = {
  oneOf: [
    editVariant('program.write', ['boardId', 'language', 'sources'], {
      boardId: { type: 'string' },
      language: { type: 'string', enum: [...LANGUAGES] },
      sources: {
        type: 'object',
        description:
          '按语言给出源码：blocks 为 {ubp}，micropython/arduino 为 {entry, files}',
        additionalProperties: true,
      },
    }),
    editVariant('program.select', ['boardId', 'language'], {
      boardId: { type: 'string' },
      language: { type: 'string', enum: [...LANGUAGES] },
    }),
  ],
}

export function buildToolRegistry(context: ToolRegistryContext): ToolRegistry {
  const allowed = new Set<PlatformToolName>()
  allowed.add('scene.inspect')
  allowed.add('run.inspect')
  allowed.add('signals.read')
  allowed.add('program.read')
  allowed.add('view.highlight')
  allowed.add('device.lookup')
  allowed.add('knowledge.search')
  if (context.hasGuide || context.hasCourseSource) {
    allowed.add('course.read')
  }
  if (context.mode === 'operate' && !context.readOnly) {
    allowed.add('run.control')
    allowed.add('program.edit')
    if (!context.lockHardware) {
      allowed.add('design.edit')
    }
  }

  const builders: Record<PlatformToolName, () => Tool> = {
    'scene.inspect': () =>
      tool({
        description:
          '读取当前工作台场景的元件与连接，可指定 target 限定范围。返回结构与 @edu/contracts SceneExcerpt 一致。',
        inputSchema: jsonSchema({
          type: 'object',
          properties: { target: TARGET_SCHEMA },
          additionalProperties: false,
        }),
      }),
    'run.inspect': () =>
      tool({
        description:
          '读取当前或上次仿真运行摘要，返回 state、runId、runEditSeq、通道范围、诊断和日志。',
        inputSchema: jsonSchema({
          type: 'object',
          properties: { boardId: { type: 'string' } },
          additionalProperties: false,
        }),
      }),
    'signals.read': () =>
      tool({
        description:
          '按运行标识读取指定通道和时间范围的测量样本。from/until 为仿真秒。',
        inputSchema: jsonSchema({
          type: 'object',
          properties: {
            runId: { type: 'string' },
            channelIds: { type: 'array', items: { type: 'string' } },
            from: { type: 'number' },
            until: { type: 'number' },
          },
          required: ['runId', 'channelIds', 'from', 'until'],
          additionalProperties: false,
        }),
      }),
    'program.read': () =>
      tool({
        description: '读取指定板卡和语言的一种当前程序源码。',
        inputSchema: jsonSchema({
          type: 'object',
          properties: {
            boardId: { type: 'string' },
            language: { type: 'string', enum: [...LANGUAGES] },
          },
          required: ['boardId', 'language'],
          additionalProperties: false,
        }),
      }),
    'view.highlight': () =>
      tool({
        description: '在当前工作台临时高亮指定设备、部件或端口，不计入编辑历史。',
        inputSchema: jsonSchema({
          type: 'object',
          properties: { target: TARGET_SCHEMA },
          required: ['target'],
          additionalProperties: false,
        }),
      }),
    'design.edit': () =>
      tool({
        description:
          '在完整模式下执行一条设计编辑命令（增删/移动设备、修改参数、替换部件、接线或断开、设置初始条件）。程序编辑请使用 program.edit。',
        inputSchema: jsonSchema(DESIGN_EDIT_SCHEMA),
      }),
    'program.edit': () =>
      tool({
        description:
          '在完整模式下向工作台写入或切换指定板卡的程序，遵循作业语言限制。',
        inputSchema: jsonSchema(PROGRAM_EDIT_SCHEMA),
      }),
    'run.control': () =>
      tool({
        description:
          '在完整模式下控制仿真运行（start/pause/resume/step/stop/restart），返回实际运行状态。',
        inputSchema: jsonSchema({
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['start', 'pause', 'resume', 'step', 'stop', 'restart'],
            },
          },
          required: ['action'],
          additionalProperties: false,
        }),
      }),
    'device.lookup': () =>
      tool({
        description:
          '按设备定义引用查询设备规格、引脚及使用说明。ref 来自当前场景设备定义或场景读取结果。',
        inputSchema: jsonSchema({
          type: 'object',
          properties: {
            ref: {
              type: 'object',
              properties: {
                assetId: { type: 'string' },
                version: { type: 'string' },
              },
              required: ['assetId', 'version'],
              additionalProperties: false,
            },
            portId: { type: 'string' },
          },
          required: ['ref'],
          additionalProperties: false,
        }),
      }),
    'course.read': () =>
      tool({
        description:
          '读取当前实验指导步骤或所属课程的指定章节/步骤。未指定来源时优先返回本实验指导；指定 source=course 或 chapterId 时读取课程版本内容。',
        inputSchema: jsonSchema({
          type: 'object',
          properties: {
            source: { type: 'string', enum: ['guide', 'course'] },
            chapterId: { type: 'string' },
            stepId: { type: 'string' },
          },
          additionalProperties: false,
        }),
      }),
    'knowledge.search': () =>
      tool({
        description:
          '按关键词或短语检索当前可见课程、教材、设备手册与故障资料，返回命中片段、章节路径和版本。',
        inputSchema: jsonSchema({
          type: 'object',
          properties: { query: { type: 'string' } },
          required: ['query'],
          additionalProperties: false,
        }),
      }),
  }

  const sdkTools: Record<string, Tool> = {}
  const modelNameToPlatform = new Map<string, PlatformToolName>()
  const platformToModelName = new Map<PlatformToolName, string>()

  const ordered: PlatformToolName[] = [...TOOL_NAMES, ...KNOWLEDGE_TOOL_NAMES]
  for (const platformName of ordered) {
    if (!allowed.has(platformName)) continue
    const modelName = toModelToolName(platformName)
    sdkTools[modelName] = builders[platformName]()
    modelNameToPlatform.set(modelName, platformName)
    platformToModelName.set(platformName, modelName)
  }

  return { sdkTools, allowed, modelNameToPlatform, platformToModelName }
}

export function describePolicyConstraints(
  policy: AssignmentPolicy | null,
): string {
  if (policy === null) return '自由实验或教师备课，按本轮选择的模式执行。'
  const modeText = { off: '禁用', guide: '仅指导模式', full: '完整模式' }[policy.assistantMode]
  const languageText = policy.language === 'free' ? '语言不限' : `仅允许 ${policy.language}`
  return `作业助手权限 ${modeText}；${
    policy.lockHardware ? '硬件与设计装配已锁定，禁止修改设计和接线' : '允许按权限修改设计'
  }；程序${languageText}。`
}
