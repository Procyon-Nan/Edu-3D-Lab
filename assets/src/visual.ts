import type { Pose, Vec3 } from '@edu/contracts'
import type {
  DetailLevel,
  PrimitiveShape,
  VisualIndicator,
  VisualLabel,
  VisualModelSpec,
  VisualPrimitive,
} from './types'
import { IDENTITY_ROTATION, pose } from './pose'

export function box(
  id: string,
  size: Vec3,
  materialId: string,
  position: Vec3 = [0, 0, 0],
  rotation: Pose['rotation'] = IDENTITY_ROTATION,
  minDetail?: DetailLevel,
): VisualPrimitive {
  const primitive: VisualPrimitive = {
    id,
    shape: { kind: 'box', size },
    local: pose(position, rotation),
    materialId,
  }
  if (minDetail) {
    primitive.minDetail = minDetail
  }
  return primitive
}

export function cylinder(
  id: string,
  radius: number,
  height: number,
  axis: 'x' | 'y' | 'z',
  materialId: string,
  position: Vec3 = [0, 0, 0],
  rotation: Pose['rotation'] = IDENTITY_ROTATION,
  minDetail?: DetailLevel,
): VisualPrimitive {
  const shape: PrimitiveShape = { kind: 'cylinder', radius, height, axis }
  const primitive: VisualPrimitive = {
    id,
    shape,
    local: pose(position, rotation),
    materialId,
  }
  if (minDetail) {
    primitive.minDetail = minDetail
  }
  return primitive
}

export function sphere(
  id: string,
  radius: number,
  materialId: string,
  position: Vec3 = [0, 0, 0],
  minDetail?: DetailLevel,
): VisualPrimitive {
  const primitive: VisualPrimitive = {
    id,
    shape: { kind: 'sphere', radius },
    local: pose(position),
    materialId,
  }
  if (minDetail) {
    primitive.minDetail = minDetail
  }
  return primitive
}

export function ring(
  id: string,
  innerRadius: number,
  outerRadius: number,
  height: number,
  startAngle: number,
  endAngle: number,
  materialId: string,
  position: Vec3 = [0, 0, 0],
  minDetail?: DetailLevel,
): VisualPrimitive {
  const primitive: VisualPrimitive = {
    id,
    shape: { kind: 'ring', innerRadius, outerRadius, height, startAngle, endAngle },
    local: pose(position),
    materialId,
  }
  if (minDetail) {
    primitive.minDetail = minDetail
  }
  return primitive
}

export function label(
  id: string,
  text: string,
  position: Vec3,
  heightM: number,
  rotation: Pose['rotation'] = IDENTITY_ROTATION,
  materialId: string = 'silkscreen-white',
  minDetail: DetailLevel = 'medium',
): VisualLabel {
  return { id, text, position, rotation, heightM, materialId, minDetail }
}

export function indicator(
  id: string,
  position: Vec3,
  size: Vec3,
  color: string,
  binding: string,
  minDetail: DetailLevel = 'low',
): VisualIndicator {
  return { id, position, shape: 'box', size, color, binding, minDetail }
}

export function visualModel(input: Omit<VisualModelSpec, 'units'>): VisualModelSpec {
  return { ...input, units: 'm' }
}
