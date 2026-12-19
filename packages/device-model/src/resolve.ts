import { validateAssembly } from '@edu/contracts'
import type {
  AssetRef,
  Depth,
  DeviceDefinition,
  DeviceInstance,
  ExperimentDesign,
  Id,
  ParametersMap,
  PartOverride,
  Pose,
  PortSpec,
} from '@edu/contracts'
import { definitionKey, requireDepthModel, resolvePartParameters, type DepthModel } from './definition'
import { DeviceModelError, locationLabel } from './errors'
import { childPath, formatPartPath, isSamePath, isStrictDescendantPath, pathKey } from './path'
import { clonePose, composePose } from './pose'

export interface ResolvedPart {
  path: string[]
  definition: DeviceDefinition
  world: Pose
  parameters: ParametersMap
}

export interface ResolvedPort {
  deviceId: Id
  partPath: string[]
  portId: string
  spec: PortSpec
  local: Pose
  world: Pose
}

export interface ResolvedDevice {
  instance: DeviceInstance
  depth: Depth
  parts: ResolvedPart[]
}

export interface PartGeometry extends ResolvedPart {
  local: Pose
}

export interface DeviceGeometry extends ResolvedDevice {
  parts: PartGeometry[]
  ports: ResolvedPort[]
}

export interface ResolvedPartDetails extends PartGeometry {
  model: DepthModel
}

export interface ResolvedDeviceDetails extends DeviceGeometry {
  parts: ResolvedPartDetails[]
}

function resolveGeometry(
  instance: DeviceInstance,
  catalog: DeviceDefinition[],
  depth: Depth,
): DeviceGeometry {
  const definitions = new Map<string, DeviceDefinition>()
  for (const definition of catalog) {
    definitions.set(definitionKey(definition.ref), definition)
  }

  const overrides = new Map<string, PartOverride>()
  for (const override of instance.partOverrides ?? []) {
    if (override.partPath.length === 0) {
      throw invalidOverride(instance.id, override.partPath, '部件路径不能为空')
    }
    const key = pathKey(override.partPath)
    if (overrides.has(key)) {
      throw invalidOverride(instance.id, override.partPath, '同一部件路径存在重复改动')
    }
    overrides.set(key, override)
  }

  const strictPrefixes = new Set<string>()
  for (const override of overrides.values()) {
    for (let length = 1; length < override.partPath.length; length += 1) {
      strictPrefixes.add(pathKey(override.partPath.slice(0, length)))
    }
  }

  const consumedOverrides = new Set<string>()
  const parts: PartGeometry[] = []
  const ancestors = new Map<string, readonly string[]>()
  const overridesList = [...overrides.values()]

  const findDescendantOverride = (path: readonly string[]): PartOverride | undefined =>
    overridesList.find((override) => isStrictDescendantPath(override.partPath, path))

  const descendantTargetPath = (path: readonly string[]): readonly string[] =>
    findDescendantOverride(path)?.partPath ?? path

  const lookupDefinition = (ref: AssetRef, partPath: readonly string[]): DeviceDefinition => {
    const definition = definitions.get(definitionKey(ref))
    if (definition === undefined) {
      throw new DeviceModelError({
        code: 'ASSET_NOT_FOUND',
        message: `${locationLabel(instance.id, partPath)} 缺少资产 "${ref.assetId}@${ref.version}"`,
        deviceId: instance.id,
        partPath,
        assetRef: ref,
      })
    }
    return definition
  }

  const addChildPart = (
    partPath: string[],
    requestedRef: AssetRef,
    definition: DeviceDefinition,
    local: Pose,
    parameters: ParametersMap,
    parentWorld: Pose,
  ): void => {
    const refKey = definitionKey(requestedRef)
    const cyclePath = ancestors.get(refKey)
    if (cyclePath !== undefined) {
      throw new DeviceModelError({
        code: 'CYCLIC_ASSEMBLY',
        message: `${locationLabel(instance.id, partPath)} 引用的资产 "${requestedRef.assetId}@${requestedRef.version}" 已在 ${formatPartPath(cyclePath)} 装配，形成递归装配`,
        deviceId: instance.id,
        partPath,
        assetRef: requestedRef,
      })
    }
    const world = composePose(parentWorld, local)
    parts.push({
      path: [...partPath],
      definition,
      local: clonePose(local),
      world,
      parameters,
    })
    ancestors.set(refKey, [...partPath])
    visitChildren(partPath, definition, world)
    ancestors.delete(refKey)
  }

  const visitChildren = (
    parentPath: string[],
    parentDefinition: DeviceDefinition,
    parentWorld: Pose,
  ): void => {
    for (const partSpec of parentDefinition.parts) {
      const partPath = childPath(parentPath, partSpec.key)
      const key = pathKey(partPath)
      const directOverride = overrides.get(key)
      const hasDescendantOverride = strictPrefixes.has(key)

      if (directOverride !== undefined) {
        if (partSpec.access === 'sealed') {
          throw invalidOverride(instance.id, partPath, '密封部件不可拆装或替换')
        }
        if (hasDescendantOverride && partSpec.access !== 'assembly') {
          throw invalidOverride(
            instance.id,
            descendantTargetPath(partPath),
            `上级部件 ${formatPartPath(partPath)} 的访问级别为 "${partSpec.access}"，不能改动其内部部件`,
          )
        }
        consumedOverrides.add(key)
        if (directOverride.part === null) {
          if (hasDescendantOverride) {
            throw invalidOverride(
              instance.id,
              descendantTargetPath(partPath),
              `父部件 ${formatPartPath(partPath)} 已拆空，不能改动其下级部件`,
            )
          }
          continue
        }

        const replacement = directOverride.part
        const definition = lookupDefinition(replacement.definition, partPath)
        const parameters = resolvePartParameters(
          definition,
          replacement.parameters,
          instance.id,
          partPath,
        )
        addChildPart(
          partPath,
          replacement.definition,
          definition,
          replacement.local,
          parameters,
          parentWorld,
        )
        continue
      }

      if (hasDescendantOverride && partSpec.access !== 'assembly') {
        throw invalidOverride(
          instance.id,
          descendantTargetPath(partPath),
          `上级部件 ${formatPartPath(partPath)} 的访问级别为 "${partSpec.access}"，不能改动其内部部件`,
        )
      }

      const definition = lookupDefinition(partSpec.definition, partPath)
      const parameters = resolvePartParameters(definition, {}, instance.id, partPath)
      addChildPart(partPath, partSpec.definition, definition, partSpec.local, parameters, parentWorld)
    }
  }

  const rootDefinition = lookupDefinition(instance.definition, [])
  const rootParameters = resolvePartParameters(rootDefinition, instance.parameters, instance.id, [])
  const rootWorld = clonePose(instance.transform)
  const rootPath: string[] = []
  parts.push({
    path: rootPath,
    definition: rootDefinition,
    local: clonePose(instance.transform),
    world: rootWorld,
    parameters: rootParameters,
  })
  ancestors.set(definitionKey(instance.definition), rootPath)
  visitChildren(rootPath, rootDefinition, rootWorld)
  ancestors.delete(definitionKey(instance.definition))

  for (const override of overridesList) {
    if (!consumedOverrides.has(pathKey(override.partPath))) {
      throw invalidOverride(instance.id, override.partPath, '找不到对应的子部件')
    }
  }

  const base: ResolvedDevice = { instance, depth, parts }
  return {
    instance,
    depth,
    parts,
    ports: getResolvedPorts(base),
  }
}

/** 制作台可在配置仿真行为前完成外观预览与端口标定。 */
export function resolveDesignGeometry(
  design: ExperimentDesign,
  definitions: DeviceDefinition[],
): DeviceGeometry[] {
  validateAssembly(design, definitions)
  return design.devices.map(device => resolveGeometry(device, definitions, design.depth))
}

export function resolveDevice(
  instance: DeviceInstance,
  catalog: DeviceDefinition[],
  depth: Depth,
): ResolvedDeviceDetails {
  const geometry = resolveGeometry(instance, catalog, depth)
  const parts = geometry.parts.map(part => ({
    ...part,
    model: requireDepthModel(part.definition, depth, instance.id, part.path),
  }))
  return { ...geometry, parts }
}

export function resolveDesignDevices(
  design: ExperimentDesign,
  definitions: DeviceDefinition[],
): ResolvedDeviceDetails[] {
  validateAssembly(design, definitions)
  return design.devices.map((device) => resolveDevice(device, definitions, design.depth))
}

export function getResolvedPorts(device: ResolvedDevice): ResolvedPort[] {
  const ports: ResolvedPort[] = []
  for (const part of device.parts) {
    for (const spec of part.definition.ports) {
      ports.push({
        deviceId: device.instance.id,
        partPath: [...part.path],
        portId: spec.id,
        spec,
        local: clonePose(spec.local),
        world: composePose(part.world, spec.local),
      })
    }
  }
  return ports
}

export function findResolvedPart(
  device: ResolvedDevice,
  partPath: readonly string[],
): ResolvedPart | undefined {
  return device.parts.find((part) => isSamePath(part.path, partPath))
}

export function getResolvedPart(device: ResolvedDevice, partPath: readonly string[]): ResolvedPart {
  const part = findResolvedPart(device, partPath)
  if (part === undefined) {
    throw new DeviceModelError({
      code: 'PART_NOT_FOUND',
      message: `${locationLabel(device.instance.id, partPath)} 不存在`,
      deviceId: device.instance.id,
      partPath,
    })
  }
  return part
}

export function findResolvedDevice(
  devices: readonly ResolvedDevice[],
  deviceId: Id,
): ResolvedDevice | undefined {
  return devices.find((device) => device.instance.id === deviceId)
}

export function resolvePort(
  device: ResolvedDevice,
  partPath: readonly string[],
  portId: string,
): ResolvedPort {
  const part = getResolvedPart(device, partPath)
  const spec = part.definition.ports.find((port) => port.id === portId)
  if (spec === undefined) {
    throw new DeviceModelError({
      code: 'PORT_NOT_FOUND',
      message: `${locationLabel(device.instance.id, part.path, portId)} 不存在`,
      deviceId: device.instance.id,
      partPath: part.path,
      portId,
    })
  }
  return {
    deviceId: device.instance.id,
    partPath: [...part.path],
    portId,
    spec,
    local: clonePose(spec.local),
    world: composePose(part.world, spec.local),
  }
}

function invalidOverride(
  deviceId: Id,
  partPath: readonly string[],
  detail: string,
): DeviceModelError {
  return new DeviceModelError({
    code: 'INVALID_PART_OVERRIDE',
    message: `${locationLabel(deviceId, partPath)} ${detail}`,
    deviceId,
    partPath,
  })
}
