import type {
  AssetRef,
  DeviceDefinition,
  ExperimentDesign,
  Id,
  Target,
} from '@edu/contracts'

export interface SceneTreeNode {
  key: string
  target: Target
  label: string
  annotation: string
  children: SceneTreeNode[]
}

export function definitionKey(ref: AssetRef): string {
  return JSON.stringify([ref.assetId, ref.version])
}

export function locationKey(target: Target): string {
  return JSON.stringify([target.deviceId, target.partPath])
}

export function conciseAnnotation(text: string | null | undefined): string | null {
  return text?.split(/[：:，,。；;\n]/, 1)[0]?.replace(/[（(][^）)]*[）)]/g, '').trim() || null
}

function rootAnnotation(definition: DeviceDefinition): string | null {
  const annotation = definition.annotations.find((item) => item.partPath.length === 0)
  if (!annotation) return null
  const text = annotation.text.trim()
  return text.length > 0 ? text : null
}

export function buildSceneTree(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
): SceneTreeNode[] {
  const definitionIndex = new Map<string, DeviceDefinition>()
  for (const definition of definitions) {
    definitionIndex.set(definitionKey(definition.ref), definition)
  }

  const requireDefinition = (ref: AssetRef): DeviceDefinition => {
    const definition = definitionIndex.get(definitionKey(ref))
    if (!definition) {
      throw new Error(`缺少设备定义 ${ref.assetId}@${ref.version}`)
    }
    return definition
  }

  const nodes: SceneTreeNode[] = []

  for (const device of design.devices) {
    const rootDefinition = requireDefinition(device.definition)
    const overrideByPath = new Map<string, NonNullable<typeof device.partOverrides>[number]>()
    for (const override of device.partOverrides ?? []) {
      overrideByPath.set(JSON.stringify(override.partPath), override)
    }

    const ancestors = new Set<string>([definitionKey(rootDefinition.ref)])

    const buildChildren = (
      parentDefinition: DeviceDefinition,
      parentPath: string[],
      deviceId: Id,
    ): SceneTreeNode[] => {
      const children: SceneTreeNode[] = []
      for (const part of parentDefinition.parts) {
        const partPath = [...parentPath, part.key]
        const override = overrideByPath.get(JSON.stringify(partPath))
        if (override && override.part === null) continue
        const childRef = override?.part ? override.part.definition : part.definition
        const childDefinition = requireDefinition(childRef)
        const childRefKey = definitionKey(childDefinition.ref)
        if (ancestors.has(childRefKey)) {
          throw new Error(`设备 ${deviceId} 的部件 ${partPath.join('.')} 存在循环引用`)
        }
        const target: Target = { deviceId, partPath }
        const annotation = rootAnnotation(childDefinition)
        const label = conciseAnnotation(annotation) ?? part.key
        ancestors.add(childRefKey)
        const grandchildren = buildChildren(childDefinition, partPath, deviceId)
        ancestors.delete(childRefKey)
        children.push({
          key: locationKey(target),
          target,
          label,
          annotation: annotation ?? label,
          children: grandchildren,
        })
      }
      return children
    }

    const rootTarget: Target = { deviceId: device.id, partPath: [] }
    const annotation = rootAnnotation(rootDefinition)
    const label = conciseAnnotation(annotation) ?? device.id
    nodes.push({
      key: locationKey(rootTarget),
      target: rootTarget,
      label,
      annotation: annotation ?? label,
      children: buildChildren(rootDefinition, [], device.id),
    })
  }

  return nodes
}

export function findSceneNode(
  nodes: readonly SceneTreeNode[],
  target: Target,
): SceneTreeNode | null {
  const key = locationKey(target)
  const stack = [...nodes]
  while (stack.length > 0) {
    const node = stack.pop()
    if (!node) continue
    if (node.key === key) return node
    stack.push(...node.children)
  }
  return null
}

export function countSceneNodes(nodes: readonly SceneTreeNode[]): number {
  let count = 0
  for (const node of nodes) {
    count += 1 + countSceneNodes(node.children)
  }
  return count
}
