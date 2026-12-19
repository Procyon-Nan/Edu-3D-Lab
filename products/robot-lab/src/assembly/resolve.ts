import type {
  AssetRef,
  DeviceDefinition,
  DeviceInstance,
  ExperimentDesign,
  Id,
  ParametersMap,
  PartOverride,
  PartSpec,
  Pose,
} from '@edu/contracts'
import { clonePose, composePose, IDENTITY_POSE } from './geometry'

export type AssemblyAccess = PartSpec['access'] | 'root'

export interface ResolvedAssemblyPart {
  deviceId: Id
  path: string[]
  parentPath: string[] | null
  definition: DeviceDefinition
  local: Pose
  world: Pose
  parameters: ParametersMap
  access: AssemblyAccess
  editable: boolean
  encapsulated: boolean
  override: PartOverride | null
  originalDefinition: AssetRef | null
  originalLocal: Pose | null
}

export interface ResolvedAssemblyDevice {
  instance: DeviceInstance
  root: DeviceDefinition
  parts: ResolvedAssemblyPart[]
  removedPaths: string[][]
}

export function definitionKey(ref: AssetRef): string {
  return `${ref.assetId}\u0000${ref.version}`
}

export function buildDefinitionIndex(
  definitions: readonly DeviceDefinition[],
): Map<string, DeviceDefinition> {
  const index = new Map<string, DeviceDefinition>()
  for (const definition of definitions) {
    index.set(definitionKey(definition.ref), definition)
  }
  return index
}

export function requireDefinition(
  index: ReadonlyMap<string, DeviceDefinition>,
  ref: AssetRef,
): DeviceDefinition {
  const definition = index.get(definitionKey(ref))
  if (definition === undefined) {
    throw new Error(`缺少设备定义 ${ref.assetId}@${ref.version}`)
  }
  return definition
}

export function effectiveParameters(
  definition: DeviceDefinition,
  overrides: ParametersMap | undefined,
): ParametersMap {
  const result: ParametersMap = {}
  for (const [key, meta] of Object.entries(definition.parameters)) {
    result[key] = meta.value
  }
  if (overrides !== undefined) {
    for (const [key, value] of Object.entries(overrides)) {
      result[key] = value
    }
  }
  return result
}

function pathKey(path: readonly string[]): string {
  return JSON.stringify(path)
}

function pathsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false
  }
  return true
}

function cloneRef(ref: AssetRef): AssetRef {
  return { assetId: ref.assetId, version: ref.version }
}

export function resolveAssemblyDevice(
  instance: DeviceInstance,
  definitions: readonly DeviceDefinition[],
  options?: { editableOnly?: boolean },
): ResolvedAssemblyDevice {
  const index = buildDefinitionIndex(definitions)
  const root = requireDefinition(index, instance.definition)
  const overrides = new Map<string, PartOverride>()
  for (const override of instance.partOverrides ?? []) {
    const key = pathKey(override.partPath)
    if (overrides.has(key)) {
      throw new Error(`设备 "${instance.id}" 的部件路径 ${JSON.stringify(override.partPath)} 存在重复改动`)
    }
    overrides.set(key, override)
  }

  const parts: ResolvedAssemblyPart[] = []
  const removedPaths: string[][] = []

  parts.push({
    deviceId: instance.id,
    path: [],
    parentPath: null,
    definition: root,
    local: { ...IDENTITY_POSE, position: [0, 0, 0], rotation: [0, 0, 0, 1] },
    world: clonePose(instance.transform),
    parameters: effectiveParameters(root, instance.parameters),
    access: 'root',
    editable: true,
    encapsulated: false,
    override: null,
    originalDefinition: null,
    originalLocal: null,
  })

  const visit = (
    parentDefinition: DeviceDefinition,
    parentPath: string[],
    parentWorld: Pose,
    layerOpen: boolean,
    ancestors: ReadonlySet<string>,
  ): void => {
    for (const spec of parentDefinition.parts) {
      const childPath = [...parentPath, spec.key]
      const override = overrides.get(pathKey(childPath)) ?? null
      if (override !== null && override.part === null) {
        removedPaths.push(childPath)
        continue
      }
      const childRef = override !== null ? override.part!.definition : spec.definition
      const childDefinition = requireDefinition(index, childRef)
      const childLocal = clonePose(override !== null ? override.part!.local : spec.local)
      const childWorld = composePose(parentWorld, childLocal)
      const editable = layerOpen && spec.access !== 'sealed'
      const childLayerOpen = layerOpen && spec.access === 'assembly'
      const part: ResolvedAssemblyPart = {
        deviceId: instance.id,
        path: childPath,
        parentPath: [...parentPath],
        definition: childDefinition,
        local: childLocal,
        world: childWorld,
        parameters: effectiveParameters(
          childDefinition,
          override !== null ? override.part!.parameters : {},
        ),
        access: spec.access,
        editable,
        encapsulated: !layerOpen,
        override,
        originalDefinition: cloneRef(spec.definition),
        originalLocal: clonePose(spec.local),
      }
      parts.push(part)

      if (options?.editableOnly === true && !childLayerOpen) {
        continue
      }
      const childRefKey = definitionKey(childDefinition.ref)
      if (ancestors.has(childRefKey)) {
        throw new Error(`设备 "${instance.id}" 的部件 ${childPath.join('.')} 存在循环引用`)
      }
      const nextAncestors = new Set(ancestors)
      nextAncestors.add(childRefKey)
      visit(childDefinition, childPath, childWorld, childLayerOpen, nextAncestors)
    }
  }

  visit(root, [], clonePose(instance.transform), true, new Set([definitionKey(root.ref)]))
  return { instance, root, parts, removedPaths }
}

export function resolveAssembly(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
  options?: { editableOnly?: boolean },
): ResolvedAssemblyDevice[] {
  return design.devices.map((instance) =>
    resolveAssemblyDevice(instance, definitions, options),
  )
}

export function findResolvedPart(
  device: ResolvedAssemblyDevice,
  path: readonly string[],
): ResolvedAssemblyPart | undefined {
  return device.parts.find((part) => pathsEqual(part.path, path))
}

export function findResolvedDevice(
  devices: readonly ResolvedAssemblyDevice[],
  deviceId: Id,
): ResolvedAssemblyDevice | undefined {
  return devices.find((device) => device.instance.id === deviceId)
}

export function isSamePartPath(a: readonly string[], b: readonly string[]): boolean {
  return pathsEqual(a, b)
}

export function isPrefixPath(prefix: readonly string[], path: readonly string[]): boolean {
  if (prefix.length > path.length) return false
  for (let index = 0; index < prefix.length; index += 1) {
    if (prefix[index] !== path[index]) return false
  }
  return true
}

export function isStrictDescendantPath(path: readonly string[], ancestor: readonly string[]): boolean {
  return path.length > ancestor.length && isPrefixPath(ancestor, path)
}
