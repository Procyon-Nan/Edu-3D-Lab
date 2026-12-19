import type {
  AssetRef,
  DeviceDefinition,
  DeviceInstance,
  ExperimentDesign,
  Id,
  Target,
  Vec3,
} from '@edu/contracts'

export interface DeviceDefinitionSource {
  list(): readonly DeviceDefinition[]
  get(ref: AssetRef): DeviceDefinition | undefined
}

export type CriteriaDeviceDefinitions = readonly DeviceDefinition[] | DeviceDefinitionSource

export type TargetKind = 'device' | 'part' | 'port'

export interface TargetResolutionValid {
  ok: true
  target: Target
  kind: TargetKind
  label: string
  description: string | null
  pathLabel: string
  definition: DeviceDefinition
  ref: AssetRef
}

export interface TargetResolutionInvalid {
  ok: false
  target: Target
  kind: TargetKind
  message: string
}

export type TargetResolution = TargetResolutionValid | TargetResolutionInvalid

export interface SceneObjectOption {
  key: string
  kind: TargetKind
  target: Target
  label: string
  pathLabel: string
  deviceId: Id
  partPath: string[]
  portId?: string
}

export function definitionKey(ref: AssetRef): string {
  return JSON.stringify([ref.assetId, ref.version])
}

export function targetKey(target: Target): string {
  return JSON.stringify([target.deviceId, target.partPath, target.portId ?? null])
}

export function cloneTarget(target: Target): Target {
  if (target.portId === undefined) {
    return { deviceId: target.deviceId, partPath: [...target.partPath] }
  }
  return { deviceId: target.deviceId, partPath: [...target.partPath], portId: target.portId }
}

export function sameTarget(a: Target | null, b: Target | null): boolean {
  if (a === b) return true
  if (a === null || b === null) return false
  if (a.deviceId !== b.deviceId || a.portId !== b.portId) return false
  if (a.partPath.length !== b.partPath.length) return false
  return a.partPath.every((segment, index) => segment === b.partPath[index])
}

export function samePath(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  return a.every((segment, index) => segment === b[index])
}

export function kindOfTarget(target: Target): TargetKind {
  if (target.portId !== undefined) return 'port'
  if (target.partPath.length > 0) return 'part'
  return 'device'
}

export function createDefinitionLookup(
  definitions: CriteriaDeviceDefinitions,
): (ref: AssetRef) => DeviceDefinition | undefined {
  if (Array.isArray(definitions)) {
    const index = new Map<string, DeviceDefinition>()
    for (const definition of definitions) {
      index.set(definitionKey(definition.ref), definition)
    }
    return (ref) => index.get(definitionKey(ref))
  }
  const source = definitions as DeviceDefinitionSource
  return (ref) => source.get(ref)
}

export function listDefinitions(definitions: CriteriaDeviceDefinitions): readonly DeviceDefinition[] {
  if (Array.isArray(definitions)) return definitions
  return (definitions as DeviceDefinitionSource).list()
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function shortAnnotation(text: string): string {
  const collapsed = collapseWhitespace(text)
  const boundary = collapsed.search(/[：:]/)
  if (boundary > 0 && boundary <= 24) return collapsed.slice(0, boundary)
  if (collapsed.length <= 30) return collapsed
  return `${collapsed.slice(0, 29)}…`
}

function annotationText(definition: DeviceDefinition, partPath: readonly string[]): string | null {
  const entry = definition.annotations.find((item) => samePath(item.partPath, partPath))
  if (!entry) return null
  const text = collapseWhitespace(entry.text)
  return text.length > 0 ? text : null
}

function rootLabel(definition: DeviceDefinition): string {
  return shortAnnotation(annotationText(definition, []) ?? definition.ref.assetId)
}

function partLabel(
  rootDefinition: DeviceDefinition,
  definition: DeviceDefinition,
  partPath: readonly string[],
): string {
  const own = annotationText(definition, [])
  if (own) return shortAnnotation(own)
  const declared = annotationText(rootDefinition, partPath)
  if (declared) return shortAnnotation(declared)
  const fallback = partPath[partPath.length - 1] ?? definition.ref.assetId
  return shortAnnotation(fallback)
}

function formatPath(partPath: readonly string[]): string {
  return partPath.length === 0 ? '根设备' : partPath.join(' / ')
}

function findOverride(
  device: DeviceInstance,
  partPath: readonly string[],
): NonNullable<DeviceInstance['partOverrides']>[number] | undefined {
  if (device.partOverrides === undefined) return undefined
  return device.partOverrides.find((entry) => samePath(entry.partPath, partPath))
}

export function resolveDeviceTarget(
  design: ExperimentDesign,
  target: Target,
  definitions: CriteriaDeviceDefinitions,
): TargetResolution {
  const kind = kindOfTarget(target)
  const lookup = createDefinitionLookup(definitions)
  const device = design.devices.find((item) => item.id === target.deviceId)
  if (!device) {
    return {
      ok: false,
      target: cloneTarget(target),
      kind,
      message: `设备不存在：${target.deviceId}`,
    }
  }
  const rootDefinition = lookup(device.definition)
  if (!rootDefinition) {
    return {
      ok: false,
      target: cloneTarget(target),
      kind,
      message: `缺少设备定义 ${device.definition.assetId}@${device.definition.version}`,
    }
  }

  let definition = rootDefinition
  let ref = device.definition
  const traversed: string[] = []
  for (const segment of target.partPath) {
    const pathWithSegment = [...traversed, segment]
    const part = definition.parts.find((item) => item.key === segment)
    if (!part) {
      return {
        ok: false,
        target: cloneTarget(target),
        kind,
        message: `部件路径不存在：${device.id} / ${target.partPath.join(' / ')}`,
      }
    }
    const override = findOverride(device, pathWithSegment)
    if (override) {
      if (override.part === null) {
        return {
          ok: false,
          target: cloneTarget(target),
          kind,
          message: `部件已拆空：${device.id} / ${pathWithSegment.join(' / ')}`,
        }
      }
      ref = override.part.definition
    } else {
      ref = part.definition
    }
    const nextDefinition = lookup(ref)
    if (!nextDefinition) {
      return {
        ok: false,
        target: cloneTarget(target),
        kind,
        message: `缺少部件定义 ${ref.assetId}@${ref.version}`,
      }
    }
    traversed.push(segment)
    definition = nextDefinition
  }

  if (target.portId !== undefined) {
    const port = definition.ports.find((item) => item.id === target.portId)
    if (!port) {
      return {
        ok: false,
        target: cloneTarget(target),
        kind,
        message: `端口不存在：${device.id} / ${target.partPath.join(' / ') || '根设备'} / ${target.portId}`,
      }
    }
  }

  const pathLabel = formatPath(target.partPath)
  if (kind === 'device') {
    return {
      ok: true,
      target: cloneTarget(target),
      kind,
      label: rootLabel(definition),
      description: annotationText(rootDefinition, []),
      pathLabel,
      definition,
      ref,
    }
  }
  const baseLabel = partLabel(rootDefinition, definition, target.partPath)
  const description =
    annotationText(rootDefinition, target.partPath) ?? annotationText(definition, [])
  const label = kind === 'port' ? `${baseLabel} · ${target.portId}` : baseLabel
  return {
    ok: true,
    target: cloneTarget(target),
    kind,
    label,
    description,
    pathLabel,
    definition,
    ref,
  }
}

export function listSceneObjects(
  design: ExperimentDesign,
  definitions: CriteriaDeviceDefinitions,
): SceneObjectOption[] {
  const lookup = createDefinitionLookup(definitions)
  const options: SceneObjectOption[] = []

  for (const device of design.devices) {
    const rootDefinition = lookup(device.definition)
    if (!rootDefinition) continue

    const pushPorts = (
      definition: DeviceDefinition,
      partPath: string[],
      baseLabel: string,
    ): void => {
      for (const port of definition.ports) {
        const target: Target = {
          deviceId: device.id,
          partPath: [...partPath],
          portId: port.id,
        }
        options.push({
          key: targetKey(target),
          kind: 'port',
          target,
          label: `${baseLabel} · ${port.id}`,
          pathLabel: formatPath(partPath),
          deviceId: device.id,
          partPath: [...partPath],
          portId: port.id,
        })
      }
    }

    const visit = (definition: DeviceDefinition, partPath: string[]): void => {
      const label =
        partPath.length === 0
          ? rootLabel(definition)
          : partLabel(rootDefinition, definition, partPath)
      const target: Target = { deviceId: device.id, partPath: [...partPath] }
      options.push({
        key: targetKey(target),
        kind: partPath.length === 0 ? 'device' : 'part',
        target,
        label,
        pathLabel: formatPath(partPath),
        deviceId: device.id,
        partPath: [...partPath],
      })
      pushPorts(definition, partPath, label)
      for (const part of definition.parts) {
        const childPath = [...partPath, part.key]
        const override = findOverride(device, childPath)
        if (override && override.part === null) continue
        const childRef = override && override.part ? override.part.definition : part.definition
        const childDefinition = lookup(childRef)
        if (!childDefinition) continue
        visit(childDefinition, childPath)
      }
    }

    visit(rootDefinition, [])
  }

  return options
}

export function describeTarget(
  target: Target,
  design: ExperimentDesign,
  definitions: CriteriaDeviceDefinitions,
): string {
  const resolved = resolveDeviceTarget(design, target, definitions)
  if (resolved.ok) return `${resolved.label}（${target.deviceId} · ${resolved.pathLabel}）`
  return `${target.deviceId} · ${formatPath(target.partPath)}`
}

export function sceneObjectLabel(option: SceneObjectOption): string {
  if (option.kind === 'device') return `${option.deviceId} · ${option.label}`
  return `${option.deviceId} / ${option.pathLabel} · ${option.label}`
}

export function formatOffset(offset: Vec3): string {
  return offset.map((value) => Number(value.toFixed(4))).join(', ')
}
