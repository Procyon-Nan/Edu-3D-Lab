import type { Target } from '@edu/contracts'
import {
  findResolvedDevice,
  findResolvedPart,
  isSamePartPath,
  type ResolvedAssemblyDevice,
  type ResolvedAssemblyPart,
} from './assembly'
import { definitionLabel, displayPartKey } from './catalog'

export interface SelectionContext {
  raw: Target | null
  device: ResolvedAssemblyDevice | null
  rawPart: ResolvedAssemblyPart | null
  part: ResolvedAssemblyPart | null
  editablePath: string[] | null
  isRoot: boolean
  accessNote: string | null
  selectedPortId: string | null
  removedPath: string[] | null
}

const EMPTY_CONTEXT: SelectionContext = {
  raw: null,
  device: null,
  rawPart: null,
  part: null,
  editablePath: null,
  isRoot: false,
  accessNote: null,
  selectedPortId: null,
  removedPath: null,
}

export function resolveSelection(
  devices: readonly ResolvedAssemblyDevice[],
  selection: Target | null,
): SelectionContext {
  if (selection === null) {
    return { ...EMPTY_CONTEXT }
  }
  const device = findResolvedDevice(devices, selection.deviceId) ?? null
  if (device === null) {
    return {
      ...EMPTY_CONTEXT,
      raw: selection,
      accessNote: '选中的设备已不存在',
    }
  }
  const rawPart = findResolvedPart(device, selection.partPath) ?? null
  if (rawPart === null) {
    const isRemoved = device.removedPaths.some((path) =>
      isSamePartPath(path, selection.partPath),
    )
    if (isRemoved) {
      return {
        ...EMPTY_CONTEXT,
        raw: selection,
        device,
        accessNote: '该安装位已拆空，可恢复原装',
        removedPath: [...selection.partPath],
      }
    }
  }
  let path = [...selection.partPath]
  let normalized: ResolvedAssemblyPart | null = null
  while (true) {
    const candidate = findResolvedPart(device, path)
    if (candidate !== undefined && candidate.editable && candidate.access !== 'sealed') {
      normalized = candidate
      break
    }
    if (path.length === 0) {
      normalized = device.parts[0] ?? null
      break
    }
    path = path.slice(0, -1)
  }
  const editablePath = normalized === null ? null : [...normalized.path]
  const isRoot = editablePath !== null && editablePath.length === 0
  let accessNote: string | null = null
  if (rawPart === null) {
    accessNote = '选中的部件在当前设计中不存在'
  } else if (editablePath !== null && !isSamePartPath(editablePath, selection.partPath)) {
    if (rawPart.access === 'sealed') {
      accessNote = '封装部件随外层管理，已定位到可操作的上级部件'
    } else if (rawPart.encapsulated) {
      accessNote = '该部件位于封装层级内，按外层可操作部件管理'
    } else {
      accessNote = '已定位到可操作的上级部件'
    }
  } else if (rawPart.access === 'sealed') {
    accessNote = '封装部件仅展示，独立拆换与内部改造受限'
  }
  const selectedPortId =
    editablePath !== null && isSamePartPath(editablePath, selection.partPath) && selection.portId !== undefined
      ? selection.portId
      : null
  return {
    raw: selection,
    device,
    rawPart,
    part: normalized,
    editablePath,
    isRoot,
    accessNote,
    selectedPortId,
    removedPath: null,
  }
}

export function formatDeviceLabel(device: ResolvedAssemblyDevice): string {
  return definitionLabel(device.root)
}

export function formatPartPathLabel(path: readonly string[]): string {
  if (path.length === 0) return '整机'
  return path.map((segment) => displayPartKey(segment)).join(' › ')
}

export function formatPartTitle(part: ResolvedAssemblyPart): string {
  if (part.path.length === 0) return definitionLabel(part.definition)
  const key = part.path[part.path.length - 1]
  return key === undefined ? definitionLabel(part.definition) : displayPartKey(key)
}
