import type { Target } from '@edu/contracts'

export type PartPath = readonly string[]

export function isSamePath(a: PartPath, b: PartPath): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false
  }
  return true
}

export function pathKey(path: PartPath): string {
  return JSON.stringify(path)
}

export function isPrefixPath(prefix: PartPath, path: PartPath): boolean {
  if (prefix.length > path.length) return false
  for (let index = 0; index < prefix.length; index += 1) {
    if (prefix[index] !== path[index]) return false
  }
  return true
}

export function isStrictDescendantPath(path: PartPath, ancestor: PartPath): boolean {
  return path.length > ancestor.length && isPrefixPath(ancestor, path)
}

export function childPath(parent: PartPath, key: string): string[] {
  return [...parent, key]
}

export function formatPartPath(path: PartPath): string {
  if (path.length === 0) return '$'
  return `$[${path.map((segment) => JSON.stringify(segment)).join(',')}]`
}

export function targetKey(target: Target): string {
  return JSON.stringify([target.deviceId, target.partPath, target.portId ?? null])
}

export function sameTarget(a: Target, b: Target): boolean {
  return a.deviceId === b.deviceId && isSamePath(a.partPath, b.partPath) && a.portId === b.portId
}

export function cloneTarget(target: Target): Target {
  if (target.portId === undefined) {
    return { deviceId: target.deviceId, partPath: [...target.partPath] }
  }
  return { deviceId: target.deviceId, partPath: [...target.partPath], portId: target.portId }
}
