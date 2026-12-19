import {
  ContractError,
  validateAssembly,
  type Connection,
  type DeviceDefinition,
  type DeviceInstance,
  type EditCommand,
  type ExperimentDesign,
  type Id,
  type ParametersMap,
  type PartOverride,
  type PartSpec,
  type Pose,
} from '@edu/contracts'
import {
  defaultParameters,
  isPrefixPath,
  isSamePath,
  isStrictDescendantPath,
  resolveDevice,
  resolvePartParameters,
} from '@edu/device-model'
import { EngineError } from '../errors'
import { collectAssemblyConnections } from './assembly'
import { createChangeBuilder, type ChangeBuilder } from './change'
import {
  definitionRefKey,
  ensureInstalledAssets,
  requireDefinition,
} from './shared'
import type { CommandEnvironment } from './types'

type PartSetCommand = Extract<EditCommand, { kind: 'part.set' }>

interface ConnectionEnd {
  deviceId: Id
  partPath: string[]
}

function endpointWithinSubtree(
  endpoint: ConnectionEnd,
  deviceId: Id,
  subtreePath: readonly string[],
): boolean {
  return endpoint.deviceId === deviceId && isPrefixPath(subtreePath, endpoint.partPath)
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, current: unknown) => {
    if (
      current !== null &&
      typeof current === 'object' &&
      !Array.isArray(current)
    ) {
      const sorted: Record<string, unknown> = {}
      for (const key of Object.keys(current).sort()) {
        sorted[key] = (current as Record<string, unknown>)[key]
      }
      return sorted
    }
    return current
  })
}

function connectionsEqual(a: Connection, b: Connection): boolean {
  return stableJson(a) === stableJson(b)
}

function posesEqual(a: Pose, b: Pose): boolean {
  for (let index = 0; index < 3; index += 1) {
    if (a.position[index] !== b.position[index]) {
      return false
    }
  }
  for (let index = 0; index < 4; index += 1) {
    if (a.rotation[index] !== b.rotation[index]) {
      return false
    }
  }
  return true
}

function parametersEqual(a: ParametersMap, b: ParametersMap): boolean {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) {
    return false
  }
  for (const key of keys) {
    if (!Object.hasOwn(b, key) || a[key] !== b[key]) {
      return false
    }
  }
  return true
}

function findOriginalPartSpec(
  device: DeviceInstance,
  targetPath: readonly string[],
  env: CommandEnvironment,
): PartSpec | undefined {
  let definition = requireDefinition(env, device.definition)
  let currentPath: string[] = []
  for (let index = 0; index < targetPath.length; index += 1) {
    const key = targetPath[index]
    if (key === undefined) {
      return undefined
    }
    const spec = definition.parts.find((part) => part.key === key)
    if (spec === undefined) {
      return undefined
    }
    if (index === targetPath.length - 1) {
      return spec
    }
    currentPath = [...currentPath, key]
    const override = (device.partOverrides ?? []).find((item) =>
      isSamePath(item.partPath, currentPath),
    )
    if (override !== undefined) {
      if (override.part === null) {
        return undefined
      }
      definition = requireDefinition(env, override.part.definition)
    } else {
      definition = requireDefinition(env, spec.definition)
    }
  }
  return undefined
}

function matchesOriginalPart(
  device: DeviceInstance,
  targetPath: readonly string[],
  part: NonNullable<PartOverride['part']>,
  env: CommandEnvironment,
): boolean {
  const spec = findOriginalPartSpec(device, targetPath, env)
  if (spec === undefined) {
    return false
  }
  if (definitionRefKey(spec.definition) !== definitionRefKey(part.definition)) {
    return false
  }
  if (!posesEqual(spec.local, part.local)) {
    return false
  }
  const definition = requireDefinition(env, part.definition)
  const resolved = resolvePartParameters(
    definition,
    part.parameters,
    device.id,
    targetPath,
  )
  return parametersEqual(resolved, defaultParameters(definition))
}

function connectionIsValid(
  draft: ExperimentDesign,
  definitions: DeviceDefinition[],
  connection: Connection,
): boolean {
  const probe: ExperimentDesign = {
    ...draft,
    connections: [connection],
  }
  try {
    validateAssembly(probe, definitions)
    return true
  } catch (error) {
    if (error instanceof ContractError) {
      return false
    }
    throw error
  }
}

export function applyPartSet(
  draft: ExperimentDesign,
  command: PartSetCommand,
  env: CommandEnvironment,
): ChangeBuilder {
  const device = draft.devices.find((item) => item.id === command.deviceId)
  if (device === undefined) {
    throw new EngineError('TARGET_NOT_FOUND', `设备 "${command.deviceId}" 不存在`)
  }

  const targetPath = command.change.partPath
  const replacement = structuredClone(command.change)
  const existingOverrides = device.partOverrides ?? []
  const restoreOriginal =
    replacement.part !== null &&
    matchesOriginalPart(device, targetPath, replacement.part, env)
  const nextOverrides: PartOverride[] = []
  let replaced = false
  for (const override of existingOverrides) {
    if (isSamePath(override.partPath, targetPath)) {
      if (!restoreOriginal) {
        nextOverrides.push(replacement)
      }
      replaced = true
      continue
    }
    if (isStrictDescendantPath(override.partPath, targetPath)) {
      continue
    }
    nextOverrides.push(override)
  }
  if (!replaced && !restoreOriginal) {
    nextOverrides.push(replacement)
  }
  if (nextOverrides.length === 0) {
    if (device.partOverrides !== undefined && existingOverrides.length === 0) {
      device.partOverrides = []
    } else {
      delete device.partOverrides
    }
  } else {
    device.partOverrides = nextOverrides
  }

  const resolved = resolveDevice(device, env.definitions, draft.depth)

  const change = createChangeBuilder()
  change.deviceIds.add(device.id)
  change.topologyChanged = true

  const survivingConnections: Connection[] = []
  for (const connection of draft.connections) {
    const touchesSubtree =
      endpointWithinSubtree(connection.a, device.id, targetPath) ||
      endpointWithinSubtree(connection.b, device.id, targetPath)
    if (!touchesSubtree) {
      survivingConnections.push(connection)
      continue
    }
    if (replacement.part === null) {
      change.connectionIds.add(connection.id)
      continue
    }
    if (connectionIsValid(draft, env.definitions, connection)) {
      survivingConnections.push(connection)
    } else {
      change.connectionIds.add(connection.id)
    }
  }
  draft.connections = survivingConnections

  if (replacement.part !== null) {
    const moduleConnections = collectAssemblyConnections(
      device.id,
      resolved.parts,
      targetPath,
    )
    for (const connection of moduleConnections) {
      const existingIndex = draft.connections.findIndex(
        (item) => item.id === connection.id,
      )
      if (existingIndex === -1) {
        draft.connections.push(connection)
        change.connectionIds.add(connection.id)
        continue
      }
      const current = draft.connections[existingIndex]
      if (current !== undefined && !connectionsEqual(current, connection)) {
        draft.connections[existingIndex] = connection
        change.connectionIds.add(connection.id)
      }
    }
  }

  ensureInstalledAssets(draft, resolved)
  if (draft.programs.some((program) => program.boardId === device.id)) {
    change.boardIds.add(device.id)
  }
  return change
}
