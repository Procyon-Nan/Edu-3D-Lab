import {
  expectArray,
  expectBase64,
  expectBoolean,
  expectEnum,
  expectLiteral,
  expectNonNegativeInteger,
  expectNumber,
  expectObject,
  expectString,
  expectStringArray,
  fail,
  hasOwn,
  indexPath,
  joinPath,
  rejectUnknownKeys,
  requireKeys,
  setOwn,
} from './validation'

export type Id = string

export type Target = { deviceId: Id; partPath: string[]; portId?: string }
export type Depth = 'basic' | 'standard' | 'advanced'
export type ProductId =
  | 'circuit-lab'
  | 'robot-lab'
  | 'microblocks-lab'
  | 'esp32-lab'
  | 'industrial-lab'
  | 'course'
export type Language = 'blocks' | 'micropython' | 'arduino'
export type Vec3 = [number, number, number]
export type Pose = { position: Vec3; rotation: [number, number, number, number] }
export type ParametersMap = Record<string, string | boolean | number>
export type AssetRef = { assetId: Id; version: string }
export const REPORT_FORMATS = [
  { extension: '.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  { extension: '.md', mime: 'text/markdown' },
  { extension: '.txt', mime: 'text/plain' },
] as const

export type ReportRef = { fileId: Id; version: string }

export type PartOverride = {
  partPath: [string, ...string[]]
  part: { definition: AssetRef; local: Pose; parameters: ParametersMap } | null
}
export type DeviceInstance = {
  id: Id
  definition: AssetRef
  transform: Pose
  parameters: ParametersMap
  partOverrides?: PartOverride[]
}
export type JointSpec =
  | { kind: 'fixed' }
  | { kind: 'revolute' | 'prismatic'; limits?: { min: number; max: number } }
export type JointAnchor = Target & { local: Pose }

export interface Endpoint {
  deviceId: string
  partPath: string[]
  portId: string
}

export type Connection<WireEnd = Endpoint, JointEnd = JointAnchor> = {
  id: Id
  parameters: ParametersMap
} & (
  | { kind: 'wire'; a: WireEnd; b: WireEnd }
  | { kind: 'joint'; a: JointEnd; b: JointEnd; joint: JointSpec }
)

export type TextProgram = { entry: string; files: Record<string, string> }
export type Sources = {
  blocks?: { ubp: string }
  micropython?: TextProgram
  arduino?: TextProgram
}
export type BoardProgram = {
  boardId: Id
  activeLanguage: Language
  sources: Sources
}

export interface ExperimentDesign {
  schemaVersion: 1
  depth: Depth
  products: ProductId[]
  devices: DeviceInstance[]
  connections: Connection[]
  programs: BoardProgram[]
  initial: {
    environment: ParametersMap
    deviceState: Record<Id, ParametersMap>
  }
  assets: AssetRef[]
}

export type MountSpec = {
  joint: JointSpec
} & ({ shape: 'point' } | { shape: 'plane'; width: number; height: number })

export type PortSpec = {
  id: string
  local: Pose
  direction: 'in' | 'out' | 'both' | 'passive'
  unit?: string
} & (
  | { kind: 'electrical' }
  | { kind: 'mechanical'; mount?: MountSpec }
)

export type PartSpec = {
  key: string
  definition: AssetRef
  local: Pose
  access: 'assembly' | 'replaceable' | 'sealed'
}

export type AssemblyConnection = Connection<Omit<Endpoint, 'deviceId'>, Omit<JointAnchor, 'deviceId'>>

export interface ColliderSpec {
  id: string
  shape:
    | { kind: 'box'; size: Vec3 }
    | { kind: 'cylinder'; radius: number; height: number; axis: 'x' | 'y' | 'z' }
    | { kind: 'sphere'; radius: number }
  local: Pose
  sensor?: boolean
  friction?: number
  restitution?: number
}

export interface DeviceDefinition {
  ref: AssetRef
  ports: PortSpec[]
  parts: PartSpec[]
  assemblyConnections?: AssemblyConnection[]
  visuals: AssetRef[]
  parameters: Record<
    string,
    {
      value: string | number | boolean
      unit?: string
      min?: number
      max?: number
      options?: { value: string; label: string }[]
    }
  >
  models: Partial<
    Record<
      Depth,
      {
        behavior?: AssetRef
        electrical?: AssetRef
        mechanical?: AssetRef
        colliders?: ColliderSpec[]
        libraries: AssetRef[]
      }
    >
  >
  annotations: { partPath: string[]; text: string }[]
}

export type AssetKind =
  | 'device'
  | 'visual'
  | 'behavior'
  | 'electrical'
  | 'mechanical'
  | 'library'
  | 'content'

export interface AssetEntry {
  ref: AssetRef
  kind: AssetKind
  digest: string
  dependencies: AssetRef[]
}

export type Sample =
  | { time: number; valid: true; value: number }
  | { time: number; valid: false; diagnosticId: string }

export interface ProjectWrite {
  expectedRevision: number
  design: ExperimentDesign
  report?: ReportRef
}

export interface SubmitProject extends ProjectWrite {
  requestId: string
  assessment?: AssessmentSummary
}

export interface AssessmentSummary {
  source: 'student-browser'
  assignmentId: Id
  designDigest: string
  measurements: Array<
    | { criterionId: Id; valid: true; value: number | boolean; unit: string }
    | { criterionId: Id; valid: false; diagnosticId: string }
  >
}

export const DEPTHS: readonly Depth[] = ['basic', 'standard', 'advanced']
export const PRODUCT_IDS: readonly ProductId[] = [
  'circuit-lab',
  'robot-lab',
  'microblocks-lab',
  'esp32-lab',
  'industrial-lab',
  'course',
]
export const LANGUAGES: readonly Language[] = ['blocks', 'micropython', 'arduino']
export const ASSET_KINDS: readonly AssetKind[] = [
  'device',
  'visual',
  'behavior',
  'electrical',
  'mechanical',
  'library',
  'content',
]

export function parseVec3At(value: unknown, path: string): Vec3 {
  const items = expectArray(value, path)
  if (items.length !== 3) {
    fail('INVALID_INPUT', path, '必须是长度为 3 的数组')
  }
  return [
    expectNumber(items[0], indexPath(path, 0)),
    expectNumber(items[1], indexPath(path, 1)),
    expectNumber(items[2], indexPath(path, 2)),
  ]
}

export function parsePoseAt(value: unknown, path: string): Pose {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['position', 'rotation'], path)
  requireKeys(object, ['position', 'rotation'], path)
  const position = parseVec3At(object.position, joinPath(path, 'position'))
  const rotationItems = expectArray(object.rotation, joinPath(path, 'rotation'))
  const rotationPath = joinPath(path, 'rotation')
  if (rotationItems.length !== 4) {
    fail('INVALID_INPUT', rotationPath, '四元数必须是长度为 4 的数组')
  }
  const rotation: [number, number, number, number] = [
    expectNumber(rotationItems[0], indexPath(rotationPath, 0)),
    expectNumber(rotationItems[1], indexPath(rotationPath, 1)),
    expectNumber(rotationItems[2], indexPath(rotationPath, 2)),
    expectNumber(rotationItems[3], indexPath(rotationPath, 3)),
  ]
  return { position, rotation }
}

export function parseParametersMapAt(value: unknown, path: string): ParametersMap {
  const object = expectObject(value, path)
  const result: ParametersMap = {}
  for (const key of Object.keys(object)) {
    const raw = object[key]
    const itemPath = joinPath(path, key)
    if (typeof raw === 'string' || typeof raw === 'boolean') {
      setOwn(result, key, raw)
    } else if (typeof raw === 'number' && Number.isFinite(raw)) {
      setOwn(result, key, raw)
    } else {
      fail('INVALID_INPUT', itemPath, '参数值必须是字符串、布尔值或有限数值')
    }
  }
  return result
}

export function parseAssetRefAt(value: unknown, path: string): AssetRef {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['assetId', 'version'], path)
  requireKeys(object, ['assetId', 'version'], path)
  return {
    assetId: expectString(object.assetId, joinPath(path, 'assetId')),
    version: expectString(object.version, joinPath(path, 'version')),
  }
}

export function parseReportRefAt(value: unknown, path: string): ReportRef {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['fileId', 'version'], path)
  requireKeys(object, ['fileId', 'version'], path)
  return {
    fileId: expectString(object.fileId, joinPath(path, 'fileId')),
    version: expectString(object.version, joinPath(path, 'version')),
  }
}

export function parseTargetAt(value: unknown, path: string): Target {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['deviceId', 'partPath', 'portId'], path)
  requireKeys(object, ['deviceId', 'partPath'], path)
  const target: Target = {
    deviceId: expectString(object.deviceId, joinPath(path, 'deviceId')),
    partPath: expectStringArray(object.partPath, joinPath(path, 'partPath')),
  }
  if (hasOwn(object, 'portId')) {
    target.portId = expectString(object.portId, joinPath(path, 'portId'))
  }
  return target
}

export function parseEndpointAt(value: unknown, path: string): Endpoint {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['deviceId', 'partPath', 'portId'], path)
  requireKeys(object, ['deviceId', 'partPath', 'portId'], path)
  return {
    deviceId: expectString(object.deviceId, joinPath(path, 'deviceId')),
    partPath: expectStringArray(object.partPath, joinPath(path, 'partPath')),
    portId: expectString(object.portId, joinPath(path, 'portId')),
  }
}

export function parseSampleAt(value: unknown, path: string): Sample {
  const object = expectObject(value, path)
  requireKeys(object, ['time', 'valid'], path)
  const time = expectNumber(object.time, joinPath(path, 'time'))
  const validPath = joinPath(path, 'valid')
  const valid = expectBoolean(object.valid, validPath)
  if (valid) {
    rejectUnknownKeys(object, ['time', 'valid', 'value'], path)
    requireKeys(object, ['value'], path)
    const sample: Sample = {
      time,
      valid: true,
      value: expectNumber(object.value, joinPath(path, 'value')),
    }
    return sample
  }
  rejectUnknownKeys(object, ['time', 'valid', 'diagnosticId'], path)
  requireKeys(object, ['diagnosticId'], path)
  const sample: Sample = {
    time,
    valid: false,
    diagnosticId: expectString(object.diagnosticId, joinPath(path, 'diagnosticId')),
  }
  return sample
}

export function parseJointSpecAt(value: unknown, path: string): JointSpec {
  const object = expectObject(value, path)
  requireKeys(object, ['kind'], path)
  const kind = expectString(object.kind, joinPath(path, 'kind'))
  if (kind === 'fixed') {
    rejectUnknownKeys(object, ['kind'], path)
    return { kind: 'fixed' }
  }
  if (kind === 'revolute' || kind === 'prismatic') {
    rejectUnknownKeys(object, ['kind', 'limits'], path)
    if (hasOwn(object, 'limits')) {
      const limitsPath = joinPath(path, 'limits')
      const limits = expectObject(object.limits, limitsPath)
      rejectUnknownKeys(limits, ['min', 'max'], limitsPath)
      requireKeys(limits, ['min', 'max'], limitsPath)
      const min = expectNumber(limits.min, joinPath(limitsPath, 'min'))
      const max = expectNumber(limits.max, joinPath(limitsPath, 'max'))
      if (min > max) {
        fail('INVALID_INPUT', limitsPath, '关节限位 min 不能大于 max')
      }
      return { kind, limits: { min, max } }
    }
    return { kind }
  }
  fail('INVALID_INPUT', joinPath(path, 'kind'), `未知的关节类型: ${kind}`)
}

export function parseJointAnchorAt(value: unknown, path: string): JointAnchor {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['deviceId', 'partPath', 'portId', 'local'], path)
  requireKeys(object, ['deviceId', 'partPath', 'local'], path)
  const anchor: JointAnchor = {
    deviceId: expectString(object.deviceId, joinPath(path, 'deviceId')),
    partPath: expectStringArray(object.partPath, joinPath(path, 'partPath')),
    local: parsePoseAt(object.local, joinPath(path, 'local')),
  }
  if (hasOwn(object, 'portId')) {
    anchor.portId = expectString(object.portId, joinPath(path, 'portId'))
  }
  return anchor
}

function parseAssemblyWireEndAt(value: unknown, path: string): Omit<Endpoint, 'deviceId'> {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['partPath', 'portId'], path)
  requireKeys(object, ['partPath', 'portId'], path)
  return {
    partPath: expectStringArray(object.partPath, joinPath(path, 'partPath')),
    portId: expectString(object.portId, joinPath(path, 'portId')),
  }
}

function parseAssemblyJointAnchorAt(value: unknown, path: string): Omit<JointAnchor, 'deviceId'> {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['partPath', 'portId', 'local'], path)
  requireKeys(object, ['partPath', 'local'], path)
  const anchor: Omit<JointAnchor, 'deviceId'> = {
    partPath: expectStringArray(object.partPath, joinPath(path, 'partPath')),
    local: parsePoseAt(object.local, joinPath(path, 'local')),
  }
  if (hasOwn(object, 'portId')) {
    anchor.portId = expectString(object.portId, joinPath(path, 'portId'))
  }
  return anchor
}

export function parseConnectionAt(value: unknown, path: string): Connection {
  const object = expectObject(value, path)
  requireKeys(object, ['id', 'parameters', 'kind', 'a', 'b'], path)
  const id = expectString(object.id, joinPath(path, 'id'))
  const parameters = parseParametersMapAt(object.parameters, joinPath(path, 'parameters'))
  const kind = expectString(object.kind, joinPath(path, 'kind'))
  if (kind === 'wire') {
    rejectUnknownKeys(object, ['id', 'parameters', 'kind', 'a', 'b'], path)
    return {
      id,
      parameters,
      kind: 'wire',
      a: parseEndpointAt(object.a, joinPath(path, 'a')),
      b: parseEndpointAt(object.b, joinPath(path, 'b')),
    }
  }
  if (kind === 'joint') {
    rejectUnknownKeys(object, ['id', 'parameters', 'kind', 'a', 'b', 'joint'], path)
    return {
      id,
      parameters,
      kind: 'joint',
      a: parseJointAnchorAt(object.a, joinPath(path, 'a')),
      b: parseJointAnchorAt(object.b, joinPath(path, 'b')),
      joint: parseJointSpecAt(object.joint, joinPath(path, 'joint')),
    }
  }
  fail('INVALID_INPUT', joinPath(path, 'kind'), `未知的连接类型: ${kind}`)
}

export function parseAssemblyConnectionAt(value: unknown, path: string): AssemblyConnection {
  const object = expectObject(value, path)
  requireKeys(object, ['id', 'parameters', 'kind', 'a', 'b'], path)
  const id = expectString(object.id, joinPath(path, 'id'))
  const parameters = parseParametersMapAt(object.parameters, joinPath(path, 'parameters'))
  const kind = expectString(object.kind, joinPath(path, 'kind'))
  if (kind === 'wire') {
    rejectUnknownKeys(object, ['id', 'parameters', 'kind', 'a', 'b'], path)
    return {
      id,
      parameters,
      kind: 'wire',
      a: parseAssemblyWireEndAt(object.a, joinPath(path, 'a')),
      b: parseAssemblyWireEndAt(object.b, joinPath(path, 'b')),
    }
  }
  if (kind === 'joint') {
    rejectUnknownKeys(object, ['id', 'parameters', 'kind', 'a', 'b', 'joint'], path)
    return {
      id,
      parameters,
      kind: 'joint',
      a: parseAssemblyJointAnchorAt(object.a, joinPath(path, 'a')),
      b: parseAssemblyJointAnchorAt(object.b, joinPath(path, 'b')),
      joint: parseJointSpecAt(object.joint, joinPath(path, 'joint')),
    }
  }
  fail('INVALID_INPUT', joinPath(path, 'kind'), `未知的连接类型: ${kind}`)
}

function parseNonEmptyStringArrayAt(value: unknown, path: string): [string, ...string[]] {
  const items = expectArray(value, path)
  if (items.length === 0) {
    fail('INVALID_INPUT', path, '部件路径不能为空')
  }
  const result = items.map((item, index) => expectString(item, indexPath(path, index)))
  return result as [string, ...string[]]
}

export function parsePartOverrideAt(value: unknown, path: string): PartOverride {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['partPath', 'part'], path)
  requireKeys(object, ['partPath', 'part'], path)
  const partPath = parseNonEmptyStringArrayAt(object.partPath, joinPath(path, 'partPath'))
  if (object.part === null) {
    return { partPath, part: null }
  }
  const partPathField = joinPath(path, 'part')
  const partObject = expectObject(object.part, partPathField)
  rejectUnknownKeys(partObject, ['definition', 'local', 'parameters'], partPathField)
  requireKeys(partObject, ['definition', 'local', 'parameters'], partPathField)
  return {
    partPath,
    part: {
      definition: parseAssetRefAt(partObject.definition, joinPath(partPathField, 'definition')),
      local: parsePoseAt(partObject.local, joinPath(partPathField, 'local')),
      parameters: parseParametersMapAt(partObject.parameters, joinPath(partPathField, 'parameters')),
    },
  }
}

export function parseDeviceInstanceAt(value: unknown, path: string): DeviceInstance {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['id', 'definition', 'transform', 'parameters', 'partOverrides'], path)
  requireKeys(object, ['id', 'definition', 'transform', 'parameters'], path)
  const instance: DeviceInstance = {
    id: expectString(object.id, joinPath(path, 'id')),
    definition: parseAssetRefAt(object.definition, joinPath(path, 'definition')),
    transform: parsePoseAt(object.transform, joinPath(path, 'transform')),
    parameters: parseParametersMapAt(object.parameters, joinPath(path, 'parameters')),
  }
  if (hasOwn(object, 'partOverrides')) {
    const overridesPath = joinPath(path, 'partOverrides')
    const items = expectArray(object.partOverrides, overridesPath)
    const seen = new Set<string>()
    const overrides: PartOverride[] = []
    for (let index = 0; index < items.length; index += 1) {
      const itemPath = indexPath(overridesPath, index)
      const override = parsePartOverrideAt(items[index], itemPath)
      const key = JSON.stringify(override.partPath)
      if (seen.has(key)) {
        fail('INVALID_INPUT', joinPath(itemPath, 'partPath'), '同一部件路径的改动重复')
      }
      seen.add(key)
      overrides.push(override)
    }
    instance.partOverrides = overrides
  }
  return instance
}

export function parseTextProgramAt(value: unknown, path: string): TextProgram {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['entry', 'files'], path)
  requireKeys(object, ['entry', 'files'], path)
  const entry = expectString(object.entry, joinPath(path, 'entry'))
  const filesPath = joinPath(path, 'files')
  const filesObject = expectObject(object.files, filesPath)
  const files: Record<string, string> = {}
  for (const fileName of Object.keys(filesObject)) {
    setOwn(files, fileName, expectString(filesObject[fileName], joinPath(filesPath, fileName)))
  }
  if (!hasOwn(files, entry)) {
    fail('INVALID_INPUT', joinPath(path, 'entry'), `入口文件 ${JSON.stringify(entry)} 不在 files 中`)
  }
  return { entry, files }
}

export function parseSourcesAt(value: unknown, path: string): Sources {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['blocks', 'micropython', 'arduino'], path)
  const sources: Sources = {}
  if (hasOwn(object, 'blocks')) {
    const blocksPath = joinPath(path, 'blocks')
    const blocks = expectObject(object.blocks, blocksPath)
    rejectUnknownKeys(blocks, ['ubp'], blocksPath)
    requireKeys(blocks, ['ubp'], blocksPath)
    sources.blocks = { ubp: expectBase64(blocks.ubp, joinPath(blocksPath, 'ubp')) }
  }
  if (hasOwn(object, 'micropython')) {
    sources.micropython = parseTextProgramAt(object.micropython, joinPath(path, 'micropython'))
  }
  if (hasOwn(object, 'arduino')) {
    sources.arduino = parseTextProgramAt(object.arduino, joinPath(path, 'arduino'))
  }
  return sources
}

export function parseBoardProgramAt(value: unknown, path: string): BoardProgram {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['boardId', 'activeLanguage', 'sources'], path)
  requireKeys(object, ['boardId', 'activeLanguage', 'sources'], path)
  return {
    boardId: expectString(object.boardId, joinPath(path, 'boardId')),
    activeLanguage: expectEnum(object.activeLanguage, joinPath(path, 'activeLanguage'), LANGUAGES),
    sources: parseSourcesAt(object.sources, joinPath(path, 'sources')),
  }
}

export function parseInitialAt(
  value: unknown,
  path: string,
): ExperimentDesign['initial'] {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['environment', 'deviceState'], path)
  requireKeys(object, ['environment', 'deviceState'], path)
  const deviceStatePath = joinPath(path, 'deviceState')
  const deviceStateObject = expectObject(object.deviceState, deviceStatePath)
  const deviceState: Record<Id, ParametersMap> = {}
  for (const deviceId of Object.keys(deviceStateObject)) {
    const state = parseParametersMapAt(
      deviceStateObject[deviceId],
      joinPath(deviceStatePath, deviceId),
    )
    setOwn(deviceState, deviceId, state)
  }
  return {
    environment: parseParametersMapAt(object.environment, joinPath(path, 'environment')),
    deviceState,
  }
}

function parseMountSpecAt(value: unknown, path: string): MountSpec {
  const object = expectObject(value, path)
  requireKeys(object, ['shape', 'joint'], path)
  const shape = expectString(object.shape, joinPath(path, 'shape'))
  const joint = parseJointSpecAt(object.joint, joinPath(path, 'joint'))
  if (shape === 'point') {
    rejectUnknownKeys(object, ['shape', 'joint'], path)
    return { shape: 'point', joint }
  }
  if (shape === 'plane') {
    rejectUnknownKeys(object, ['shape', 'joint', 'width', 'height'], path)
    requireKeys(object, ['width', 'height'], path)
    return {
      shape: 'plane',
      joint,
      width: expectNumber(object.width, joinPath(path, 'width')),
      height: expectNumber(object.height, joinPath(path, 'height')),
    }
  }
  fail('INVALID_INPUT', joinPath(path, 'shape'), `未知的安装命中形状: ${shape}`)
}

function parsePortSpecAt(value: unknown, path: string): PortSpec {
  const object = expectObject(value, path)
  requireKeys(object, ['id', 'local', 'direction', 'kind'], path)
  const id = expectString(object.id, joinPath(path, 'id'))
  const local = parsePoseAt(object.local, joinPath(path, 'local'))
  const direction = expectEnum(object.direction, joinPath(path, 'direction'), [
    'in',
    'out',
    'both',
    'passive',
  ] as const)
  const unit = hasOwn(object, 'unit')
    ? expectString(object.unit, joinPath(path, 'unit'))
    : undefined
  const kind = expectString(object.kind, joinPath(path, 'kind'))
  if (kind === 'electrical') {
    rejectUnknownKeys(object, ['id', 'local', 'direction', 'unit', 'kind'], path)
    if (unit === undefined) {
      return { id, local, direction, kind }
    }
    return { id, local, direction, unit, kind }
  }
  if (kind === 'mechanical') {
    rejectUnknownKeys(object, ['id', 'local', 'direction', 'unit', 'kind', 'mount'], path)
    const mount = hasOwn(object, 'mount')
      ? parseMountSpecAt(object.mount, joinPath(path, 'mount'))
      : undefined
    if (unit !== undefined && mount !== undefined) {
      return { id, local, direction, unit, kind, mount }
    }
    if (unit !== undefined) {
      return { id, local, direction, unit, kind }
    }
    if (mount !== undefined) {
      return { id, local, direction, kind, mount }
    }
    return { id, local, direction, kind }
  }
  fail('INVALID_INPUT', joinPath(path, 'kind'), `未知的端口类型: ${kind}`)
}

function parsePartSpecAt(value: unknown, path: string): PartSpec {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['key', 'definition', 'local', 'access'], path)
  requireKeys(object, ['key', 'definition', 'local', 'access'], path)
  return {
    key: expectString(object.key, joinPath(path, 'key')),
    definition: parseAssetRefAt(object.definition, joinPath(path, 'definition')),
    local: parsePoseAt(object.local, joinPath(path, 'local')),
    access: expectEnum(object.access, joinPath(path, 'access'), [
      'assembly',
      'replaceable',
      'sealed',
    ] as const),
  }
}

function parseDefinitionParameterAt(
  value: unknown,
  path: string,
): DeviceDefinition['parameters'][string] {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['value', 'unit', 'min', 'max', 'options'], path)
  requireKeys(object, ['value'], path)
  const rawValue = object.value
  let parsedValue: string | number | boolean
  if (typeof rawValue === 'string' || typeof rawValue === 'boolean') {
    parsedValue = rawValue
  } else if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    parsedValue = rawValue
  } else {
    fail('INVALID_INPUT', joinPath(path, 'value'), '参数默认值必须是字符串、布尔值或有限数值')
  }
  const parameter: DeviceDefinition['parameters'][string] = { value: parsedValue }
  if (hasOwn(object, 'unit')) {
    parameter.unit = expectString(object.unit, joinPath(path, 'unit'))
  }
  if (hasOwn(object, 'min')) {
    parameter.min = expectNumber(object.min, joinPath(path, 'min'))
  }
  if (hasOwn(object, 'max')) {
    parameter.max = expectNumber(object.max, joinPath(path, 'max'))
  }
  if (hasOwn(object, 'options')) {
    const optionsPath = joinPath(path, 'options')
    const options = expectArray(object.options, optionsPath).map((item, index) => {
      const at = indexPath(optionsPath, index)
      const option = expectObject(item, at)
      rejectUnknownKeys(option, ['value', 'label'], at)
      return {
        value: expectString(option.value, joinPath(at, 'value')),
        label: expectString(option.label, joinPath(at, 'label')),
      }
    })
    const values = new Set(options.map(option => option.value))
    if (values.size !== options.length) fail('INVALID_INPUT', optionsPath, '参数选项值不能重复')
    if (typeof parsedValue !== 'string' || !values.has(parsedValue)) {
      fail('INVALID_INPUT', optionsPath, '参数默认值必须是已声明的选项')
    }
    parameter.options = options
  }
  return parameter
}

function parseColliderShape(value: unknown, path: string): ColliderSpec['shape'] {
  const object = expectObject(value, path)
  const kind = expectEnum(object.kind, joinPath(path, 'kind'), ['box', 'sphere', 'cylinder'] as const)
  if (kind === 'box') {
    rejectUnknownKeys(object, ['kind', 'size'], path)
    const size = parseVec3At(object.size, joinPath(path, 'size'))
    if (size.some(side => side <= 0)) fail('INVALID_INPUT', path, '碰撞体各边长度必须大于 0')
    return { kind, size }
  }
  const radius = expectNumber(object.radius, joinPath(path, 'radius'))
  if (radius <= 0) fail('INVALID_INPUT', path, '碰撞体半径必须大于 0')
  if (kind === 'sphere') {
    rejectUnknownKeys(object, ['kind', 'radius'], path)
    return { kind, radius }
  }
  rejectUnknownKeys(object, ['kind', 'radius', 'height', 'axis'], path)
  const height = expectNumber(object.height, joinPath(path, 'height'))
  if (height <= 0) fail('INVALID_INPUT', path, '圆柱高度必须大于 0')
  const axis = expectEnum(object.axis, joinPath(path, 'axis'), ['x', 'y', 'z'] as const)
  return { kind, radius, height, axis }
}

function parseColliders(value: unknown, path: string): ColliderSpec[] {
  const items = expectArray(value, path)
  if (items.length === 0) fail('INVALID_INPUT', path, '自定义碰撞体至少需要一个形状')
  const ids = new Set<string>()
  return items.map((raw, index) => {
    const itemPath = indexPath(path, index)
    const item = expectObject(raw, itemPath)
    rejectUnknownKeys(item, ['id', 'shape', 'local', 'sensor', 'friction', 'restitution'], itemPath)
    const id = expectString(item.id, joinPath(itemPath, 'id'))
    if (!id || ids.has(id)) fail('INVALID_INPUT', itemPath, '碰撞体标识需要填写且不可重复')
    ids.add(id)
    const collider: ColliderSpec = {
      id,
      shape: parseColliderShape(item.shape, joinPath(itemPath, 'shape')),
      local: parsePoseAt(item.local, joinPath(itemPath, 'local')),
    }
    if (hasOwn(item, 'sensor')) collider.sensor = expectBoolean(item.sensor, joinPath(itemPath, 'sensor'))
    if (hasOwn(item, 'friction')) {
      collider.friction = expectNumber(item.friction, joinPath(itemPath, 'friction'))
      if (collider.friction < 0) fail('INVALID_INPUT', itemPath, '摩擦系数不能为负数')
    }
    if (hasOwn(item, 'restitution')) {
      collider.restitution = expectNumber(item.restitution, joinPath(itemPath, 'restitution'))
      if (collider.restitution < 0 || collider.restitution > 1) {
        fail('INVALID_INPUT', itemPath, '回弹系数应在 0 到 1 之间')
      }
    }
    return collider
  })
}

function parseModelsAt(value: unknown, path: string): DeviceDefinition['models'] {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, DEPTHS, path)
  const models: DeviceDefinition['models'] = {}
  for (const depth of DEPTHS) {
    if (!hasOwn(object, depth)) {
      continue
    }
    const modelPath = joinPath(path, depth)
    const modelObject = expectObject(object[depth], modelPath)
    rejectUnknownKeys(
      modelObject,
      ['behavior', 'electrical', 'mechanical', 'colliders', 'libraries'],
      modelPath,
    )
    requireKeys(modelObject, ['libraries'], modelPath)
    const model: NonNullable<DeviceDefinition['models'][Depth]> = {
      libraries: parseAssetRefListAt(
        modelObject.libraries,
        joinPath(modelPath, 'libraries'),
      ),
    }
    if (hasOwn(modelObject, 'behavior')) {
      model.behavior = parseAssetRefAt(modelObject.behavior, joinPath(modelPath, 'behavior'))
    }
    if (hasOwn(modelObject, 'electrical')) {
      model.electrical = parseAssetRefAt(
        modelObject.electrical,
        joinPath(modelPath, 'electrical'),
      )
    }
    if (hasOwn(modelObject, 'mechanical')) {
      model.mechanical = parseAssetRefAt(
        modelObject.mechanical,
        joinPath(modelPath, 'mechanical'),
      )
    }
    if (hasOwn(modelObject, 'colliders')) {
      if (!model.mechanical) fail('INVALID_INPUT', modelPath, '配置碰撞体需要选择机械模型')
      model.colliders = parseColliders(modelObject.colliders, joinPath(modelPath, 'colliders'))
    }
    models[depth] = model
  }
  return models
}

function parseAssetRefListAt(value: unknown, path: string): AssetRef[] {
  const items = expectArray(value, path)
  return items.map((item, index) => parseAssetRefAt(item, indexPath(path, index)))
}

function parseDefinitionBody(
  object: Record<string, unknown>,
  path: string,
  allowRef: boolean,
): Omit<DeviceDefinition, 'ref'> {
  const allowedKeys = [
    'ports',
    'parts',
    'assemblyConnections',
    'visuals',
    'parameters',
    'models',
    'annotations',
  ]
  rejectUnknownKeys(
    object,
    allowRef ? ['ref', ...allowedKeys] : allowedKeys,
    path,
  )
  requireKeys(
    object,
    ['ports', 'parts', 'visuals', 'parameters', 'models', 'annotations'],
    path,
  )
  const portsPath = joinPath(path, 'ports')
  const portsItems = expectArray(object.ports, portsPath)
  const portIds = new Set<string>()
  const ports: PortSpec[] = []
  for (let index = 0; index < portsItems.length; index += 1) {
    const itemPath = indexPath(portsPath, index)
    const port = parsePortSpecAt(portsItems[index], itemPath)
    if (portIds.has(port.id)) {
      fail('INVALID_INPUT', joinPath(itemPath, 'id'), `端口 ID 重复: ${port.id}`)
    }
    portIds.add(port.id)
    ports.push(port)
  }

  const partsPath = joinPath(path, 'parts')
  const partItems = expectArray(object.parts, partsPath)
  const partKeys = new Set<string>()
  const parts: PartSpec[] = []
  for (let index = 0; index < partItems.length; index += 1) {
    const itemPath = indexPath(partsPath, index)
    const part = parsePartSpecAt(partItems[index], itemPath)
    if (partKeys.has(part.key)) {
      fail('INVALID_INPUT', joinPath(itemPath, 'key'), `部件 key 重复: ${part.key}`)
    }
    partKeys.add(part.key)
    parts.push(part)
  }

  const assemblyConnections = hasOwn(object, 'assemblyConnections')
    ? (() => {
        const connectionsPath = joinPath(path, 'assemblyConnections')
        const connectionItems = expectArray(object.assemblyConnections, connectionsPath)
        return connectionItems.map((item, index) =>
          parseAssemblyConnectionAt(item, indexPath(connectionsPath, index)),
        )
      })()
    : undefined

  const visuals = parseAssetRefListAt(object.visuals, joinPath(path, 'visuals'))

  const parametersPath = joinPath(path, 'parameters')
  const parametersObject = expectObject(object.parameters, parametersPath)
  const parameters: DeviceDefinition['parameters'] = {}
  for (const key of Object.keys(parametersObject)) {
    setOwn(
      parameters,
      key,
      parseDefinitionParameterAt(
        parametersObject[key],
        joinPath(parametersPath, key),
      ),
    )
  }

  const models = parseModelsAt(object.models, joinPath(path, 'models'))

  const annotationsPath = joinPath(path, 'annotations')
  const annotationItems = expectArray(object.annotations, annotationsPath)
  const annotations = annotationItems.map((item, index) => {
    const itemPath = indexPath(annotationsPath, index)
    const annotationObject = expectObject(item, itemPath)
    rejectUnknownKeys(annotationObject, ['partPath', 'text'], itemPath)
    requireKeys(annotationObject, ['partPath', 'text'], itemPath)
    return {
      partPath: expectStringArray(
        annotationObject.partPath,
        joinPath(itemPath, 'partPath'),
      ),
      text: expectString(annotationObject.text, joinPath(itemPath, 'text')),
    }
  })

  const body: Omit<DeviceDefinition, 'ref'> = {
    ports,
    parts,
    visuals,
    parameters,
    models,
    annotations,
  }
  if (assemblyConnections !== undefined) {
    body.assemblyConnections = assemblyConnections
  }
  return body
}

export function parseDeviceDefinitionAt(value: unknown, path: string): DeviceDefinition {
  const object = expectObject(value, path)
  requireKeys(object, ['ref'], path)
  const ref = parseAssetRefAt(object.ref, joinPath(path, 'ref'))
  const body = parseDefinitionBody(object, path, true)
  return { ref, ...body }
}

export function parseDeviceDefinitionBodyAt(
  value: unknown,
  path: string,
): Omit<DeviceDefinition, 'ref'> {
  const object = expectObject(value, path)
  return parseDefinitionBody(object, path, false)
}

export function parseAssetEntryAt(value: unknown, path: string): AssetEntry {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['ref', 'kind', 'digest', 'dependencies'], path)
  requireKeys(object, ['ref', 'kind', 'digest', 'dependencies'], path)
  const dependenciesPath = joinPath(path, 'dependencies')
  const dependencyItems = expectArray(object.dependencies, dependenciesPath)
  const seen = new Set<string>()
  const dependencies: AssetRef[] = []
  for (let index = 0; index < dependencyItems.length; index += 1) {
    const itemPath = indexPath(dependenciesPath, index)
    const ref = parseAssetRefAt(dependencyItems[index], itemPath)
    const key = JSON.stringify([ref.assetId, ref.version])
    if (seen.has(key)) {
      fail('INVALID_INPUT', joinPath(itemPath, 'assetId'), '依赖资产引用重复')
    }
    seen.add(key)
    dependencies.push(ref)
  }
  return {
    ref: parseAssetRefAt(object.ref, joinPath(path, 'ref')),
    kind: expectEnum(object.kind, joinPath(path, 'kind'), ASSET_KINDS),
    digest: expectString(object.digest, joinPath(path, 'digest')),
    dependencies,
  }
}

export type DesignMigration = (input: unknown) => unknown
export type DesignMigrations = Readonly<Record<number, DesignMigration>>

export const CURRENT_DESIGN_SCHEMA_VERSION = 1 as const
export const designMigrations: DesignMigrations = {}

function readSchemaVersion(input: unknown, path: string): number {
  const object = expectObject(input, path)
  const versionPath = joinPath(path, 'schemaVersion')
  if (!hasOwn(object, 'schemaVersion')) {
    fail('INVALID_INPUT', versionPath, '缺少必填字段')
  }
  const version = object.schemaVersion
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    fail('INVALID_INPUT', versionPath, 'schemaVersion 必须是整数')
  }
  return version
}

export function migrateDesignAt(
  input: unknown,
  path: string,
  migrations: DesignMigrations = designMigrations,
): unknown {
  const versionPath = joinPath(path, 'schemaVersion')
  let current = input
  let version = readSchemaVersion(current, path)
  if (version > CURRENT_DESIGN_SCHEMA_VERSION) {
    fail(
      'UNSUPPORTED_SCHEMA',
      versionPath,
      `不支持的新格式 schemaVersion: ${version}`,
    )
  }
  while (version < CURRENT_DESIGN_SCHEMA_VERSION) {
    const migration = migrations[version]
    if (typeof migration !== 'function') {
      fail('UNSUPPORTED_SCHEMA', versionPath, `不支持的 schemaVersion: ${version}`)
    }
    const next = migration(current)
    const nextVersion = readSchemaVersion(next, path)
    if (nextVersion !== version + 1) {
      fail(
        'INVALID_INPUT',
        versionPath,
        `迁移 ${version} → ${version + 1} 必须输出 schemaVersion ${version + 1}`,
      )
    }
    current = next
    version = nextVersion
  }
  return current
}

export function migrateDesign(
  input: unknown,
  migrations: DesignMigrations = designMigrations,
): unknown {
  return migrateDesignAt(input, '', migrations)
}

function parseDesignV1At(value: unknown, path: string): ExperimentDesign {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    [
      'schemaVersion',
      'depth',
      'products',
      'devices',
      'connections',
      'programs',
      'initial',
      'assets',
    ],
    path,
  )
  requireKeys(
    object,
    [
      'schemaVersion',
      'depth',
      'products',
      'devices',
      'connections',
      'programs',
      'initial',
      'assets',
    ],
    path,
  )
  expectLiteral(object.schemaVersion, joinPath(path, 'schemaVersion'), 1)
  const depth = expectEnum(object.depth, joinPath(path, 'depth'), DEPTHS)
  const products = expectArray(object.products, joinPath(path, 'products')).map((item, index) =>
    expectEnum(item, indexPath(joinPath(path, 'products'), index), PRODUCT_IDS),
  )

  const devicesPath = joinPath(path, 'devices')
  const deviceItems = expectArray(object.devices, devicesPath)
  const devices: DeviceInstance[] = []
  const deviceIds = new Set<string>()
  for (let index = 0; index < deviceItems.length; index += 1) {
    const itemPath = indexPath(devicesPath, index)
    const device = parseDeviceInstanceAt(deviceItems[index], itemPath)
    if (deviceIds.has(device.id)) {
      fail('INVALID_INPUT', joinPath(itemPath, 'id'), `设备实例 ID 重复: ${device.id}`)
    }
    deviceIds.add(device.id)
    devices.push(device)
  }

  const connectionsPath = joinPath(path, 'connections')
  const connectionItems = expectArray(object.connections, connectionsPath)
  const connections: Connection[] = []
  const connectionIds = new Set<string>()
  for (let index = 0; index < connectionItems.length; index += 1) {
    const itemPath = indexPath(connectionsPath, index)
    const connection = parseConnectionAt(connectionItems[index], itemPath)
    if (connectionIds.has(connection.id)) {
      fail('INVALID_INPUT', joinPath(itemPath, 'id'), `连接 ID 重复: ${connection.id}`)
    }
    connectionIds.add(connection.id)
    connections.push(connection)
  }
  for (let index = 0; index < connections.length; index += 1) {
    const connection = connections[index]
    if (connection === undefined) {
      continue
    }
    const itemPath = indexPath(connectionsPath, index)
    for (const end of ['a', 'b'] as const) {
      const endpoint = connection[end]
      if (!deviceIds.has(endpoint.deviceId)) {
        fail(
          'INVALID_INPUT',
          joinPath(joinPath(itemPath, end), 'deviceId'),
          `连接引用的设备不存在: ${endpoint.deviceId}`,
        )
      }
    }
  }

  const programsPath = joinPath(path, 'programs')
  const programItems = expectArray(object.programs, programsPath)
  const programs: BoardProgram[] = []
  const programBoardIds = new Set<string>()
  for (let index = 0; index < programItems.length; index += 1) {
    const itemPath = indexPath(programsPath, index)
    const program = parseBoardProgramAt(programItems[index], itemPath)
    if (programBoardIds.has(program.boardId)) {
      fail('INVALID_INPUT', joinPath(itemPath, 'boardId'), '每块板至多一组程序')
    }
    if (!deviceIds.has(program.boardId)) {
      fail(
        'INVALID_INPUT',
        joinPath(itemPath, 'boardId'),
        `程序引用的设备不存在: ${program.boardId}`,
      )
    }
    programBoardIds.add(program.boardId)
    programs.push(program)
  }

  const initialPath = joinPath(path, 'initial')
  const initial = parseInitialAt(object.initial, initialPath)
  for (const deviceId of Object.keys(initial.deviceState)) {
    if (!deviceIds.has(deviceId)) {
      fail(
        'INVALID_INPUT',
        joinPath(joinPath(initialPath, 'deviceState'), deviceId),
        `初始状态引用的设备不存在: ${deviceId}`,
      )
    }
  }

  const assetsPath = joinPath(path, 'assets')
  const assetItems = expectArray(object.assets, assetsPath)
  const assets: AssetRef[] = []
  const assetKeys = new Set<string>()
  for (let index = 0; index < assetItems.length; index += 1) {
    const itemPath = indexPath(assetsPath, index)
    const ref = parseAssetRefAt(assetItems[index], itemPath)
    const key = JSON.stringify([ref.assetId, ref.version])
    if (assetKeys.has(key)) {
      fail('INVALID_INPUT', joinPath(itemPath, 'assetId'), '资产依赖引用重复')
    }
    assetKeys.add(key)
    assets.push(ref)
  }

  return {
    schemaVersion: 1,
    depth,
    products,
    devices,
    connections,
    programs,
    initial,
    assets,
  }
}

/** 院校可保存的设计要列出启用的实验室。设备制作台的独立预览不经过此入口。 */
export function parseTeachingDesignAt(value: unknown, path: string): ExperimentDesign {
  const design = parseDesignAt(value, path)
  const field = joinPath(path, 'products')
  if (!design.products.length) fail('INVALID_INPUT', field, '请选择实验使用的产品')
  if (design.programs.length && !design.products.includes('esp32-lab')) {
    fail('INVALID_INPUT', field, '运行虚拟开发板程序需要启用 ESP32 实验室')
  }
  if (design.programs.some(program => program.activeLanguage === 'blocks') &&
      !design.products.includes('microblocks-lab')) {
    fail('INVALID_INPUT', field, '运行积木程序需要启用 MicroBlocks 实验室')
  }
  return design
}

export function parseDesignAt(
  value: unknown,
  path: string,
  migrations: DesignMigrations = designMigrations,
): ExperimentDesign {
  const migrated = migrateDesignAt(value, path, migrations)
  return parseDesignV1At(migrated, path)
}

export function parseDesign(
  input: unknown,
  migrations: DesignMigrations = designMigrations,
): ExperimentDesign {
  return parseDesignAt(input, '', migrations)
}

export function parseProjectWriteAt(value: unknown, path: string): ProjectWrite {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['expectedRevision', 'design', 'report'], path)
  requireKeys(object, ['expectedRevision', 'design'], path)
  const write: ProjectWrite = {
    expectedRevision: expectNonNegativeInteger(
      object.expectedRevision,
      joinPath(path, 'expectedRevision'),
    ),
    design: parseTeachingDesignAt(object.design, joinPath(path, 'design')),
  }
  if (hasOwn(object, 'report')) {
    write.report = parseReportRefAt(object.report, joinPath(path, 'report'))
  }
  return write
}

export function parseAssessmentSummaryAt(value: unknown, path: string): AssessmentSummary {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['source', 'assignmentId', 'designDigest', 'measurements'],
    path,
  )
  requireKeys(object, ['source', 'assignmentId', 'designDigest', 'measurements'], path)
  const measurementsPath = joinPath(path, 'measurements')
  const items = expectArray(object.measurements, measurementsPath)
  const seen = new Set<string>()
  const measurements: AssessmentSummary['measurements'] = []
  for (let index = 0; index < items.length; index += 1) {
    const itemPath = indexPath(measurementsPath, index)
    const itemObject = expectObject(items[index], itemPath)
    requireKeys(itemObject, ['criterionId', 'valid'], itemPath)
    const criterionId = expectString(
      itemObject.criterionId,
      joinPath(itemPath, 'criterionId'),
    )
    if (seen.has(criterionId)) {
      fail(
        'INVALID_INPUT',
        joinPath(itemPath, 'criterionId'),
        `测评项重复: ${criterionId}`,
      )
    }
    seen.add(criterionId)
    const validPath = joinPath(itemPath, 'valid')
    const valid = expectBoolean(itemObject.valid, validPath)
    if (valid) {
      rejectUnknownKeys(itemObject, ['criterionId', 'valid', 'value', 'unit'], itemPath)
      requireKeys(itemObject, ['value', 'unit'], itemPath)
      const rawValue = itemObject.value
      let parsedValue: number | boolean
      if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
        parsedValue = rawValue
      } else if (typeof rawValue === 'boolean') {
        parsedValue = rawValue
      } else {
        fail(
          'INVALID_INPUT',
          joinPath(itemPath, 'value'),
          '有效测量值必须是有限数值或布尔值',
        )
      }
      measurements.push({
        criterionId,
        valid: true,
        value: parsedValue,
        unit: expectString(itemObject.unit, joinPath(itemPath, 'unit')),
      })
    } else {
      rejectUnknownKeys(itemObject, ['criterionId', 'valid', 'diagnosticId'], itemPath)
      requireKeys(itemObject, ['diagnosticId'], itemPath)
      measurements.push({
        criterionId,
        valid: false,
        diagnosticId: expectString(
          itemObject.diagnosticId,
          joinPath(itemPath, 'diagnosticId'),
        ),
      })
    }
  }
  return {
    source: expectLiteral(object.source, joinPath(path, 'source'), 'student-browser'),
    assignmentId: expectString(object.assignmentId, joinPath(path, 'assignmentId')),
    designDigest: expectString(object.designDigest, joinPath(path, 'designDigest')),
    measurements,
  }
}

export function parseSubmitProjectAt(value: unknown, path: string): SubmitProject {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['expectedRevision', 'design', 'report', 'requestId', 'assessment'], path)
  requireKeys(object, ['expectedRevision', 'design', 'requestId'], path)
  const submit: SubmitProject = {
    expectedRevision: expectNonNegativeInteger(
      object.expectedRevision,
      joinPath(path, 'expectedRevision'),
    ),
    design: parseTeachingDesignAt(object.design, joinPath(path, 'design')),
    requestId: expectString(object.requestId, joinPath(path, 'requestId')),
  }
  if (hasOwn(object, 'report')) {
    submit.report = parseReportRefAt(object.report, joinPath(path, 'report'))
  }
  if (hasOwn(object, 'assessment')) {
    submit.assessment = parseAssessmentSummaryAt(
      object.assessment,
      joinPath(path, 'assessment'),
    )
  }
  return submit
}

export function parseProjectWrite(input: unknown): ProjectWrite {
  return parseProjectWriteAt(input, '')
}

export function parseSubmitProject(input: unknown): SubmitProject {
  return parseSubmitProjectAt(input, '')
}

export function parseVec3(input: unknown): Vec3 {
  return parseVec3At(input, '')
}

export function parsePose(input: unknown): Pose {
  return parsePoseAt(input, '')
}

export function parseAssetRef(input: unknown): AssetRef {
  return parseAssetRefAt(input, '')
}

export function parseReportRef(input: unknown): ReportRef {
  return parseReportRefAt(input, '')
}

export function parseTarget(input: unknown): Target {
  return parseTargetAt(input, '')
}

export function parseEndpoint(input: unknown): Endpoint {
  return parseEndpointAt(input, '')
}

export function parseSample(input: unknown): Sample {
  return parseSampleAt(input, '')
}

export function parseJointSpec(input: unknown): JointSpec {
  return parseJointSpecAt(input, '')
}

export function parseJointAnchor(input: unknown): JointAnchor {
  return parseJointAnchorAt(input, '')
}

export function parsePartOverride(input: unknown): PartOverride {
  return parsePartOverrideAt(input, '')
}

export function parseDeviceInstance(input: unknown): DeviceInstance {
  return parseDeviceInstanceAt(input, '')
}

export function parseConnection(input: unknown): Connection {
  return parseConnectionAt(input, '')
}

export function parseAssemblyConnection(input: unknown): AssemblyConnection {
  return parseAssemblyConnectionAt(input, '')
}

export function parseDeviceDefinition(input: unknown): DeviceDefinition {
  return parseDeviceDefinitionAt(input, '')
}

export function parseAssetEntry(input: unknown): AssetEntry {
  return parseAssetEntryAt(input, '')
}

export function parseSources(input: unknown): Sources {
  return parseSourcesAt(input, '')
}

export function parseBoardProgram(input: unknown): BoardProgram {
  return parseBoardProgramAt(input, '')
}

export function parseAssessmentSummary(input: unknown): AssessmentSummary {
  return parseAssessmentSummaryAt(input, '')
}
