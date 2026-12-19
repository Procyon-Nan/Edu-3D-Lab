import type { AssetRef, Depth, DeviceDefinition, Id, ParametersMap, PartSpec, PortSpec } from '@edu/contracts'
import { DeviceModelError, locationLabel } from './errors'

export type DepthModel = NonNullable<DeviceDefinition['models'][Depth]>

export function definitionKey(ref: AssetRef): string {
  return `${ref.assetId}\u0000${ref.version}`
}

export function findDefinition(
  catalog: readonly DeviceDefinition[],
  ref: AssetRef,
): DeviceDefinition | undefined {
  return catalog.find(
    (definition) => definition.ref.assetId === ref.assetId && definition.ref.version === ref.version,
  )
}

export function getDepthModel(definition: DeviceDefinition, depth: Depth): DepthModel | undefined {
  return definition.models[depth]
}

export function registeredBehavior(definition: DeviceDefinition, depth: Depth): string | undefined {
  const id = definition.models[depth]?.behavior?.assetId
  return id?.replace(/^behavior-(.+)-(?:basic|standard|advanced)$/, '$1')
}

export function requireDepthModel(
  definition: DeviceDefinition,
  depth: Depth,
  deviceId: Id,
  partPath: readonly string[],
): DepthModel {
  const model = getDepthModel(definition, depth)
  if (model === undefined) {
    throw new DeviceModelError({
      code: 'MODEL_NOT_AVAILABLE',
      message: `${locationLabel(deviceId, partPath)} 的资产 "${definition.ref.assetId}@${definition.ref.version}" 缺少深度 "${depth}" 的模型`,
      deviceId,
      partPath,
      assetRef: definition.ref,
    })
  }
  return model
}

export function findPartSpec(definition: DeviceDefinition, key: string): PartSpec | undefined {
  return definition.parts.find((part) => part.key === key)
}

export function findPortSpec(definition: DeviceDefinition, portId: string): PortSpec | undefined {
  return definition.ports.find((port) => port.id === portId)
}

export function defaultParameters(definition: DeviceDefinition): ParametersMap {
  const parameters: ParametersMap = {}
  for (const [key, declaration] of Object.entries(definition.parameters)) {
    parameters[key] = declaration.value
  }
  return parameters
}

export function resolvePartParameters(
  definition: DeviceDefinition,
  overrides: ParametersMap,
  deviceId: Id,
  partPath: readonly string[],
): ParametersMap {
  for (const key of Object.keys(overrides)) {
    if (!Object.hasOwn(definition.parameters, key)) {
      throw new DeviceModelError({
        code: 'INVALID_PARAMETER',
        message: `${locationLabel(deviceId, partPath)} 未声明参数 "${key}"`,
        deviceId,
        partPath,
      })
    }
  }

  const resolved: ParametersMap = {}
  for (const [key, declaration] of Object.entries(definition.parameters)) {
    const value = Object.hasOwn(overrides, key) ? overrides[key]! : declaration.value
    validateParameterValue(key, value, declaration, deviceId, partPath)
    resolved[key] = value
  }
  return resolved
}

function validateParameterValue(
  key: string,
  value: string | boolean | number,
  declaration: DeviceDefinition['parameters'][string],
  deviceId: Id,
  partPath: readonly string[],
): void {
  const fail = (detail: string): DeviceModelError =>
    new DeviceModelError({
      code: 'INVALID_PARAMETER',
      message: `${locationLabel(deviceId, partPath)} 参数 "${key}" ${detail}`,
      deviceId,
      partPath,
    })

  if (typeof value !== typeof declaration.value) {
    throw fail(`类型应为 ${typeof declaration.value}`)
  }
  if (declaration.options && !declaration.options.some(option => option.value === value)) {
    throw fail('必须选择有效的参数值')
  }
  if (typeof value !== 'number') return
  if (!Number.isFinite(value)) throw fail('必须是有限数值')
  if (declaration.min !== undefined && value < declaration.min) {
    throw fail(`不得小于 ${declaration.min}`)
  }
  if (declaration.max !== undefined && value > declaration.max) {
    throw fail(`不得大于 ${declaration.max}`)
  }
}
