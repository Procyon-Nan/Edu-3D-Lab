import { ContractError, ERROR_CODES } from './errors'
import { indexPath, joinPath } from './validation'
import type {
  AssetRef,
  Connection,
  DeviceDefinition,
  DeviceInstance,
  ExperimentDesign,
  PartOverride,
  PartSpec,
  PortSpec,
} from './project'

interface OverrideEntry {
  override: PartOverride
  fieldBase: string
}

interface InstanceState {
  instance: DeviceInstance
  instancePath: string
  root: DeviceDefinition
  overrides: Map<string, OverrideEntry>
}

function refKey(ref: AssetRef): string {
  return `${ref.assetId}\u0000${ref.version}`
}

function pathKey(path: string[]): string {
  return JSON.stringify(path)
}

function formatPath(path: string[]): string {
  return JSON.stringify(path)
}

function assemblyError(
  deviceId: string,
  partPath: string[],
  field: string,
  detail: string,
): never {
  throw new ContractError(
    'INVALID_ASSEMBLY',
    `设备 ${JSON.stringify(deviceId)} 部件路径 ${formatPath(partPath)}：${detail}`,
    field,
  )
}

function missingDefinitionError(
  deviceId: string,
  partPath: string[],
  field: string,
  ref: AssetRef,
): never {
  throw new ContractError(
    ERROR_CODES.ASSET_VERSION_MISSING,
    `设备 ${JSON.stringify(deviceId)} 部件路径 ${formatPath(partPath)}：未提供设备定义 ${ref.assetId}@${ref.version}`,
    field,
  )
}

function buildDefinitionIndex(
  definitions: DeviceDefinition[],
): Map<string, DeviceDefinition> {
  const index = new Map<string, DeviceDefinition>()
  for (let i = 0; i < definitions.length; i += 1) {
    const definition = definitions[i]
    if (definition === undefined) {
      continue
    }
    const key = refKey(definition.ref)
    if (index.has(key)) {
      throw new ContractError(
        'INVALID_INPUT',
        `设备定义重复: ${definition.ref.assetId}@${definition.ref.version}`,
        `${indexPath('definitions', i)}.ref`,
      )
    }
    index.set(key, definition)
  }
  return index
}

function findPartSpec(definition: DeviceDefinition, key: string): PartSpec | undefined {
  return definition.parts.find((part) => part.key === key)
}

function validateOverrides(
  instance: DeviceInstance,
  instancePath: string,
  root: DeviceDefinition,
  definitions: Map<string, DeviceDefinition>,
): Map<string, OverrideEntry> {
  const overridesPath = joinPath(instancePath, 'partOverrides')
  const rawOverrides = instance.partOverrides ?? []
  const overrides = new Map<string, OverrideEntry>()
  for (let index = 0; index < rawOverrides.length; index += 1) {
    const override = rawOverrides[index]
    if (override === undefined) {
      continue
    }
    const fieldBase = indexPath(overridesPath, index)
    const pathField = joinPath(fieldBase, 'partPath')
    const path = override.partPath
    if (!Array.isArray(path) || path.length === 0) {
      assemblyError(instance.id, [], pathField, '部件路径不能为空')
    }
    if (path.some((segment) => typeof segment !== 'string')) {
      assemblyError(instance.id, [], pathField, '部件路径的每一段必须是字符串')
    }
    const key = pathKey(path)
    if (overrides.has(key)) {
      assemblyError(instance.id, path, pathField, '同一部件路径的改动重复')
    }
    overrides.set(key, { override, fieldBase })
  }

  const ordered = [...overrides.values()].sort(
    (a, b) => a.override.partPath.length - b.override.partPath.length,
  )
  for (const entry of ordered) {
    const { override, fieldBase } = entry
    const path = override.partPath
    const pathField = joinPath(fieldBase, 'partPath')
    let currentDefinition = root
    const currentPath: string[] = []
    for (let depth = 0; depth < path.length; depth += 1) {
      const segment = path[depth]
      if (segment === undefined) {
        assemblyError(instance.id, path, pathField, '部件路径不完整')
      }
      const partSpec = findPartSpec(currentDefinition, segment)
      if (partSpec === undefined) {
        assemblyError(
          instance.id,
          path,
          pathField,
          `部件 ${JSON.stringify(segment)} 不存在于定义 ${currentDefinition.ref.assetId}@${currentDefinition.ref.version}`,
        )
      }
      const childPath = [...currentPath, segment]
      const isFinal = depth === path.length - 1
      if (!isFinal) {
        if (partSpec.access !== 'assembly') {
          assemblyError(
            instance.id,
            path,
            pathField,
            `父部件 ${formatPath(childPath)} 的 access 为 ${partSpec.access}，仅 assembly 可进入下一层`,
          )
        }
        const intermediateOverride = overrides.get(pathKey(childPath))
        if (intermediateOverride !== undefined) {
          if (intermediateOverride.override.part === null) {
            assemblyError(
              instance.id,
              path,
              pathField,
              `父部件 ${formatPath(childPath)} 已拆空，不能修改其下级部件`,
            )
          }
          const nextDefinition = definitions.get(
            refKey(intermediateOverride.override.part.definition),
          )
          if (nextDefinition === undefined) {
            missingDefinitionError(
              instance.id,
              childPath,
              joinPath(joinPath(intermediateOverride.fieldBase, 'part'), 'definition'),
              intermediateOverride.override.part.definition,
            )
          }
          currentDefinition = nextDefinition
        } else {
          const nextDefinition = definitions.get(refKey(partSpec.definition))
          if (nextDefinition === undefined) {
            missingDefinitionError(
              instance.id,
              childPath,
              pathField,
              partSpec.definition,
            )
          }
          currentDefinition = nextDefinition
        }
        currentPath.push(segment)
        continue
      }
      if (partSpec.access === 'sealed') {
        assemblyError(
          instance.id,
          path,
          pathField,
          `部件 ${formatPath(path)} 的 access 为 sealed，不能拆装或替换`,
        )
      }
      if (override.part !== null) {
        const replacementDefinition = definitions.get(refKey(override.part.definition))
        if (replacementDefinition === undefined) {
          missingDefinitionError(
            instance.id,
            path,
            joinPath(joinPath(fieldBase, 'part'), 'definition'),
            override.part.definition,
          )
        }
      }
    }
  }
  return overrides
}

function resolveAccessibleDefinition(
  state: InstanceState,
  partPath: string[],
  endpointFieldBase: string,
  definitions: Map<string, DeviceDefinition>,
): DeviceDefinition {
  let currentDefinition = state.root
  const currentPath: string[] = []
  for (let depth = 0; depth < partPath.length; depth += 1) {
    const segment = partPath[depth]
    if (segment === undefined) {
      assemblyError(
        state.instance.id,
        partPath,
        joinPath(endpointFieldBase, 'partPath'),
        '部件路径不完整',
      )
    }
    const partSpec = findPartSpec(currentDefinition, segment)
    if (partSpec === undefined) {
      assemblyError(
        state.instance.id,
        partPath,
        joinPath(endpointFieldBase, 'partPath'),
        `部件 ${JSON.stringify(segment)} 不存在于定义 ${currentDefinition.ref.assetId}@${currentDefinition.ref.version}`,
      )
    }
    const childPath = [...currentPath, segment]
    const isFinal = depth === partPath.length - 1
    if (!isFinal) {
      if (partSpec.access !== 'assembly') {
        assemblyError(
          state.instance.id,
          partPath,
          joinPath(endpointFieldBase, 'partPath'),
          `部件路径经过 ${formatPath(childPath)}（access 为 ${partSpec.access}），仅 assembly 层级可进入`,
        )
      }
    } else if (partSpec.access === 'sealed') {
      assemblyError(
        state.instance.id,
        partPath,
        joinPath(endpointFieldBase, 'partPath'),
        `部件 ${formatPath(childPath)} 为 sealed，不提供可编辑的公开端口或安装位置`,
      )
    }
    const overrideEntry = state.overrides.get(pathKey(childPath))
    let nextDefinition: DeviceDefinition | undefined
    if (overrideEntry !== undefined) {
      if (overrideEntry.override.part === null) {
        assemblyError(
          state.instance.id,
          partPath,
          joinPath(endpointFieldBase, 'partPath'),
          `引用的部件 ${formatPath(childPath)} 已拆空`,
        )
      }
      nextDefinition = definitions.get(
        refKey(overrideEntry.override.part.definition),
      )
      if (nextDefinition === undefined) {
        missingDefinitionError(
          state.instance.id,
          childPath,
          joinPath(joinPath(overrideEntry.fieldBase, 'part'), 'definition'),
          overrideEntry.override.part.definition,
        )
      }
    } else {
      nextDefinition = definitions.get(refKey(partSpec.definition))
      if (nextDefinition === undefined) {
        missingDefinitionError(
          state.instance.id,
          childPath,
          joinPath(endpointFieldBase, 'partPath'),
          partSpec.definition,
        )
      }
    }
    currentDefinition = nextDefinition
    currentPath.push(segment)
  }
  return currentDefinition
}

function requirePort(
  state: InstanceState,
  definition: DeviceDefinition,
  partPath: string[],
  portId: string,
  expectedKind: 'electrical' | 'mechanical',
  fieldBase: string,
): PortSpec {
  const portField = joinPath(fieldBase, 'portId')
  const port = definition.ports.find((candidate) => candidate.id === portId)
  if (port === undefined) {
    assemblyError(
      state.instance.id,
      partPath,
      portField,
      `端口 ${JSON.stringify(portId)} 不存在于定义 ${definition.ref.assetId}@${definition.ref.version}`,
    )
  }
  if (port.kind !== expectedKind) {
    assemblyError(
      state.instance.id,
      partPath,
      portField,
      `端口 ${JSON.stringify(portId)} 是 ${port.kind} 端口，连接需要 ${expectedKind} 端口`,
    )
  }
  return port
}

function requireInstance(
  states: Map<string, InstanceState>,
  deviceId: string,
  partPath: string[],
  fieldBase: string,
): InstanceState {
  const state = states.get(deviceId)
  if (state === undefined) {
    throw new ContractError(
      'INVALID_ASSEMBLY',
      `连接引用的设备 ${JSON.stringify(deviceId)} 不存在（部件路径 ${formatPath(partPath)}）`,
      joinPath(fieldBase, 'deviceId'),
    )
  }
  return state
}

function validateWireEndpoint(
  connection: Extract<Connection, { kind: 'wire' }>,
  end: 'a' | 'b',
  connectionPath: string,
  states: Map<string, InstanceState>,
  definitions: Map<string, DeviceDefinition>,
): void {
  const endpoint = connection[end]
  const fieldBase = joinPath(connectionPath, end)
  const state = requireInstance(states, endpoint.deviceId, endpoint.partPath, fieldBase)
  const definition = resolveAccessibleDefinition(
    state,
    endpoint.partPath,
    fieldBase,
    definitions,
  )
  requirePort(
    state,
    definition,
    endpoint.partPath,
    endpoint.portId,
    'electrical',
    fieldBase,
  )
}

function validateJointEndpoint(
  connection: Extract<Connection, { kind: 'joint' }>,
  end: 'a' | 'b',
  connectionPath: string,
  states: Map<string, InstanceState>,
  definitions: Map<string, DeviceDefinition>,
): void {
  const anchor = connection[end]
  const fieldBase = joinPath(connectionPath, end)
  const state = requireInstance(states, anchor.deviceId, anchor.partPath, fieldBase)
  const definition = resolveAccessibleDefinition(
    state,
    anchor.partPath,
    fieldBase,
    definitions,
  )
  if (anchor.portId !== undefined) {
    requirePort(state, definition, anchor.partPath, anchor.portId, 'mechanical', fieldBase)
  }
}

export function validateAssembly(
  design: ExperimentDesign,
  definitions: DeviceDefinition[],
): void {
  const definitionIndex = buildDefinitionIndex(definitions)
  const states = new Map<string, InstanceState>()
  for (let index = 0; index < design.devices.length; index += 1) {
    const instance = design.devices[index]
    if (instance === undefined) {
      continue
    }
    const instancePath = indexPath('devices', index)
    const root = definitionIndex.get(refKey(instance.definition))
    if (root === undefined) {
      missingDefinitionError(
        instance.id,
        [],
        joinPath(instancePath, 'definition'),
        instance.definition,
      )
    }
    const overrides = validateOverrides(
      instance,
      instancePath,
      root,
      definitionIndex,
    )
    states.set(instance.id, { instance, instancePath, root, overrides })
  }

  for (let index = 0; index < design.connections.length; index += 1) {
    const connection = design.connections[index]
    if (connection === undefined) {
      continue
    }
    const connectionPath = indexPath('connections', index)
    if (connection.kind === 'wire') {
      validateWireEndpoint(
        connection,
        'a',
        connectionPath,
        states,
        definitionIndex,
      )
      validateWireEndpoint(
        connection,
        'b',
        connectionPath,
        states,
        definitionIndex,
      )
    } else {
      validateJointEndpoint(
        connection,
        'a',
        connectionPath,
        states,
        definitionIndex,
      )
      validateJointEndpoint(
        connection,
        'b',
        connectionPath,
        states,
        definitionIndex,
      )
    }
  }
}
