import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNonNegativeInteger,
  expectObject,
  expectString,
  expectStringArray,
  fail,
  hasOwn,
  indexPath,
  joinPath,
  rejectUnknownKeys,
  requireKeys,
} from './validation'
import {
  PRODUCT_IDS,
  parseConnectionAt,
  parseDeviceInstanceAt,
  parseInitialAt,
  parseParametersMapAt,
  parsePartOverrideAt,
  parsePoseAt,
  parseSourcesAt,
  LANGUAGES,
  type Connection,
  type DeviceInstance,
  type ExperimentDesign,
  type Id,
  type Language,
  type ParametersMap,
  type PartOverride,
  type Pose,
  type ProductId,
  type Sources,
} from './project'
import {
  parseAssignmentPolicyAt,
  type AssignmentPolicy,
} from './teaching'

export type EditCommand =
  | { kind: 'device.add'; device: DeviceInstance }
  | { kind: 'device.remove'; deviceId: Id }
  | { kind: 'device.move'; deviceId: Id; pose: Pose }
  | { kind: 'device.parameters'; deviceId: Id; values: ParametersMap }
  | { kind: 'part.set'; deviceId: Id; change: PartOverride }
  | { kind: 'connect'; connection: Connection }
  | { kind: 'disconnect'; connectionId: Id }
  | { kind: 'initial.set'; initial: ExperimentDesign['initial'] }
  | { kind: 'program.write'; boardId: Id; language: Language; sources: Sources }
  | { kind: 'program.select'; boardId: Id; language: Language }

export interface ChangeSet {
  editSeq: number
  deviceIds: Id[]
  connectionIds: Id[]
  boardIds: Id[]
  topologyChanged: boolean
}

export interface EffectivePolicy {
  products: ProductId[]
  readOnly: boolean
  assignment?: AssignmentPolicy
}

export function parseEditCommandAt(value: unknown, path: string): EditCommand {
  const object = expectObject(value, path)
  requireKeys(object, ['kind'], path)
  const kindPath = joinPath(path, 'kind')
  const kind = expectString(object.kind, kindPath)
  if (kind === 'device.add') {
    rejectUnknownKeys(object, ['kind', 'device'], path)
    requireKeys(object, ['device'], path)
    return {
      kind,
      device: parseDeviceInstanceAt(object.device, joinPath(path, 'device')),
    }
  }
  if (kind === 'device.remove') {
    rejectUnknownKeys(object, ['kind', 'deviceId'], path)
    requireKeys(object, ['deviceId'], path)
    return {
      kind,
      deviceId: expectString(object.deviceId, joinPath(path, 'deviceId')),
    }
  }
  if (kind === 'device.move') {
    rejectUnknownKeys(object, ['kind', 'deviceId', 'pose'], path)
    requireKeys(object, ['deviceId', 'pose'], path)
    return {
      kind,
      deviceId: expectString(object.deviceId, joinPath(path, 'deviceId')),
      pose: parsePoseAt(object.pose, joinPath(path, 'pose')),
    }
  }
  if (kind === 'device.parameters') {
    rejectUnknownKeys(object, ['kind', 'deviceId', 'values'], path)
    requireKeys(object, ['deviceId', 'values'], path)
    return {
      kind,
      deviceId: expectString(object.deviceId, joinPath(path, 'deviceId')),
      values: parseParametersMapAt(object.values, joinPath(path, 'values')),
    }
  }
  if (kind === 'part.set') {
    rejectUnknownKeys(object, ['kind', 'deviceId', 'change'], path)
    requireKeys(object, ['deviceId', 'change'], path)
    return {
      kind,
      deviceId: expectString(object.deviceId, joinPath(path, 'deviceId')),
      change: parsePartOverrideAt(object.change, joinPath(path, 'change')),
    }
  }
  if (kind === 'connect') {
    rejectUnknownKeys(object, ['kind', 'connection'], path)
    requireKeys(object, ['connection'], path)
    return {
      kind,
      connection: parseConnectionAt(object.connection, joinPath(path, 'connection')),
    }
  }
  if (kind === 'disconnect') {
    rejectUnknownKeys(object, ['kind', 'connectionId'], path)
    requireKeys(object, ['connectionId'], path)
    return {
      kind,
      connectionId: expectString(object.connectionId, joinPath(path, 'connectionId')),
    }
  }
  if (kind === 'initial.set') {
    rejectUnknownKeys(object, ['kind', 'initial'], path)
    requireKeys(object, ['initial'], path)
    return {
      kind,
      initial: parseInitialAt(object.initial, joinPath(path, 'initial')),
    }
  }
  if (kind === 'program.write') {
    rejectUnknownKeys(object, ['kind', 'boardId', 'language', 'sources'], path)
    requireKeys(object, ['boardId', 'language', 'sources'], path)
    const language = expectEnum(
      object.language,
      joinPath(path, 'language'),
      LANGUAGES,
    )
    const sources = parseSourcesAt(object.sources, joinPath(path, 'sources'))
    const sourceKeys = Object.keys(sources)
    if (sourceKeys.length !== 1 || sourceKeys[0] !== language) {
      fail(
        'INVALID_INPUT',
        joinPath(path, 'sources'),
        `program.write 只接受与语言 ${language} 相同的单个来源键`,
      )
    }
    return {
      kind,
      boardId: expectString(object.boardId, joinPath(path, 'boardId')),
      language,
      sources,
    }
  }
  if (kind === 'program.select') {
    rejectUnknownKeys(object, ['kind', 'boardId', 'language'], path)
    requireKeys(object, ['boardId', 'language'], path)
    return {
      kind,
      boardId: expectString(object.boardId, joinPath(path, 'boardId')),
      language: expectEnum(object.language, joinPath(path, 'language'), LANGUAGES),
    }
  }
  fail('UNSUPPORTED_MESSAGE', kindPath, `未知的编辑命令类型: ${kind}`)
}

export function parseChangeSetAt(value: unknown, path: string): ChangeSet {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['editSeq', 'deviceIds', 'connectionIds', 'boardIds', 'topologyChanged'],
    path,
  )
  requireKeys(
    object,
    ['editSeq', 'deviceIds', 'connectionIds', 'boardIds', 'topologyChanged'],
    path,
  )
  return {
    editSeq: expectNonNegativeInteger(object.editSeq, joinPath(path, 'editSeq')),
    deviceIds: expectStringArray(object.deviceIds, joinPath(path, 'deviceIds')),
    connectionIds: expectStringArray(object.connectionIds, joinPath(path, 'connectionIds')),
    boardIds: expectStringArray(object.boardIds, joinPath(path, 'boardIds')),
    topologyChanged: expectBoolean(
      object.topologyChanged,
      joinPath(path, 'topologyChanged'),
    ),
  }
}

export function parseEffectivePolicyAt(value: unknown, path: string): EffectivePolicy {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['products', 'readOnly', 'assignment'], path)
  requireKeys(object, ['products', 'readOnly'], path)
  const productsPath = joinPath(path, 'products')
  const productItems = expectArray(object.products, productsPath)
  const policy: EffectivePolicy = {
    products: productItems.map((item, index) =>
      expectEnum(item, indexPath(productsPath, index), PRODUCT_IDS),
    ),
    readOnly: expectBoolean(object.readOnly, joinPath(path, 'readOnly')),
  }
  if (hasOwn(object, 'assignment')) {
    policy.assignment = parseAssignmentPolicyAt(
      object.assignment,
      joinPath(path, 'assignment'),
    )
  }
  return policy
}

export function parseEditCommand(input: unknown): EditCommand {
  return parseEditCommandAt(input, '')
}

export function parseChangeSet(input: unknown): ChangeSet {
  return parseChangeSetAt(input, '')
}

export function parseEffectivePolicy(input: unknown): EffectivePolicy {
  return parseEffectivePolicyAt(input, '')
}
