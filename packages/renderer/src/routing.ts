import * as THREE from 'three/webgpu'
import type { Id, Vec3 } from '@edu/contracts'

export interface RouteBox {
  key: string
  box: THREE.Box3
}

export interface RouteInput {
  id: Id
  worldA: Vec3
  worldB: Vec3
  ownKeyA: string
  ownKeyB: string
  radius: number
  lane: number
  sameDevice: boolean
  naturalPoints: readonly Vec3[]
  boxes: readonly RouteBox[]
}

const MIN_OBSTACLE_HEIGHT = 0.03
const BASE_CLEARANCE = 0.0065
const LANE_STEP = 0.003
const MAX_CORNER_CUT = 0.009
const SURFACE_INSET = 0.0002
const SAMPLE_SPACING = 0.02
const FORCED_EXIT_LENGTH = 0.03
const ENDPOINT_GUARD = 0.006

function toVector(point: Vec3): THREE.Vector3 {
  return new THREE.Vector3(point[0], point[1], point[2])
}

function toVec3(point: THREE.Vector3): Vec3 {
  return [point.x, point.y, point.z]
}

function boxHeight(box: THREE.Box3): number {
  return box.max.y - box.min.y
}

function insideLength(samples: readonly THREE.Vector3[], box: THREE.Box3): number {
  let total = 0
  const midpoint = new THREE.Vector3()
  for (let index = 1; index < samples.length; index += 1) {
    const from = samples[index - 1]
    const to = samples[index]
    midpoint.addVectors(from, to).multiplyScalar(0.5)
    if (box.containsPoint(midpoint)) total += from.distanceTo(to)
  }
  return total
}

function exitPoint(point: Vec3, box: THREE.Box3, clearance: number): Vec3 {
  const candidates: Array<{ distance: number, axis: 0 | 1 | 2, dir: 1 | -1 }> = [
    { distance: box.max.x - point[0], axis: 0, dir: 1 },
    { distance: point[0] - box.min.x, axis: 0, dir: -1 },
    { distance: box.max.y - point[1], axis: 1, dir: 1 },
    { distance: point[1] - box.min.y, axis: 1, dir: -1 },
    { distance: box.max.z - point[2], axis: 2, dir: 1 },
    { distance: point[2] - box.min.z, axis: 2, dir: -1 },
  ]
  let best = candidates[0]
  for (const candidate of candidates) {
    if (candidate.distance < best.distance) best = candidate
  }
  const result: Vec3 = [point[0], point[1], point[2]]
  if (best.axis === 0) {
    result[0] = best.dir > 0 ? box.max.x + clearance : box.min.x - clearance
  } else if (best.axis === 1) {
    result[1] = best.dir > 0 ? box.max.y + clearance : box.min.y - clearance
  } else {
    result[2] = best.dir > 0 ? box.max.z + clearance : box.min.z - clearance
  }
  return result
}

function segmentHitsBox(a: THREE.Vector3, b: THREE.Vector3, box: THREE.Box3): boolean {
  const starts = [a.x, a.y, a.z]
  const ends = [b.x, b.y, b.z]
  const mins = [box.min.x, box.min.y, box.min.z]
  const maxs = [box.max.x, box.max.y, box.max.z]
  let tMin = 0
  let tMax = 1
  for (let axis = 0; axis < 3; axis += 1) {
    const start = starts[axis]
    const direction = ends[axis] - start
    if (Math.abs(direction) < 1e-12) {
      if (start < mins[axis] || start > maxs[axis]) return false
      continue
    }
    let near = (mins[axis] - start) / direction
    let far = (maxs[axis] - start) / direction
    if (near > far) {
      const swap = near
      near = far
      far = swap
    }
    tMin = Math.max(tMin, near)
    tMax = Math.min(tMax, far)
    if (tMin > tMax) return false
  }
  return tMax - tMin > 1e-6
}

function addNode(nodes: THREE.Vector3[], candidate: THREE.Vector3): void {
  for (const existing of nodes) {
    if (existing.distanceToSquared(candidate) < 1e-8) return
  }
  nodes.push(candidate)
}

function addBoxNodes(
  nodes: THREE.Vector3[],
  box: THREE.Box3,
  start: THREE.Vector3,
  goal: THREE.Vector3,
): void {
  const xs = [box.min.x, box.max.x]
  const ys = [box.min.y, box.max.y]
  const zs = [box.min.z, box.max.z]
  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        addNode(nodes, new THREE.Vector3(x, y, z))
      }
    }
  }
  const levels = [start.y, goal.y, (start.y + goal.y) / 2].map((y) =>
    Math.min(box.max.y, Math.max(box.min.y, y)),
  )
  for (const x of xs) {
    for (const z of zs) {
      for (const y of levels) {
        addNode(nodes, new THREE.Vector3(x, y, z))
      }
    }
  }
  for (const point of [start, goal]) {
    addNode(
      nodes,
      new THREE.Vector3(
        Math.min(box.max.x, Math.max(box.min.x, point.x)),
        Math.min(box.max.y, Math.max(box.min.y, point.y)),
        Math.min(box.max.z, Math.max(box.min.z, point.z)),
      ),
    )
  }
}

function shortestPath(
  nodes: readonly THREE.Vector3[],
  interiors: readonly THREE.Box3[],
): number[] | null {
  const count = nodes.length
  const distances = new Array<number>(count).fill(Number.POSITIVE_INFINITY)
  const previous = new Array<number>(count).fill(-1)
  const visited = new Array<boolean>(count).fill(false)
  distances[0] = 0
  for (let iteration = 0; iteration < count; iteration += 1) {
    let current = -1
    let best = Number.POSITIVE_INFINITY
    for (let index = 0; index < count; index += 1) {
      if (!visited[index] && distances[index] < best) {
        best = distances[index]
        current = index
      }
    }
    if (current === -1) break
    if (current === 1) break
    visited[current] = true
    const from = nodes[current]
    for (let next = 0; next < count; next += 1) {
      if (visited[next] || next === current) continue
      const to = nodes[next]
      let blocked = false
      for (const interior of interiors) {
        if (segmentHitsBox(from, to, interior)) {
          blocked = true
          break
        }
      }
      if (blocked) continue
      const candidate = best + from.distanceTo(to)
      if (candidate < distances[next]) {
        distances[next] = candidate
        previous[next] = current
      }
    }
  }
  if (previous[1] === -1) return null
  const path: number[] = []
  let cursor = 1
  while (cursor !== -1) {
    path.push(cursor)
    cursor = previous[cursor]
  }
  path.reverse()
  return path
}

function pushDistinct(target: Vec3[], point: Vec3): void {
  const last = target[target.length - 1]
  if (last !== undefined) {
    const dx = last[0] - point[0]
    const dy = last[1] - point[1]
    const dz = last[2] - point[2]
    if (dx * dx + dy * dy + dz * dz < 1e-12) return
  }
  target.push(point)
}

function resamplePolyline(points: readonly Vec3[], maxSpacing: number): Vec3[] {
  if (points.length === 0) return []
  const result: Vec3[] = [points[0]]
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]
    const to = points[index]
    const dx = to[0] - from[0]
    const dy = to[1] - from[1]
    const dz = to[2] - from[2]
    const distance = Math.hypot(dx, dy, dz)
    if (distance > maxSpacing) {
      const pieces = Math.ceil(distance / maxSpacing)
      for (let piece = 1; piece < pieces; piece += 1) {
        const t = piece / pieces
        pushDistinct(result, [
          from[0] + dx * t,
          from[1] + dy * t,
          from[2] + dz * t,
        ])
      }
    }
    pushDistinct(result, [to[0], to[1], to[2]])
  }
  return result
}

function roundPolyline(points: readonly Vec3[]): Vec3[] {
  if (points.length <= 2) return resamplePolyline(points, SAMPLE_SPACING)
  const rounded: Vec3[] = []
  pushDistinct(rounded, points[0])
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1]
    const corner = points[index]
    const next = points[index + 1]
    const toPrevious: Vec3 = [
      previous[0] - corner[0],
      previous[1] - corner[1],
      previous[2] - corner[2],
    ]
    const toNext: Vec3 = [next[0] - corner[0], next[1] - corner[1], next[2] - corner[2]]
    const lengthPrevious = Math.hypot(toPrevious[0], toPrevious[1], toPrevious[2])
    const lengthNext = Math.hypot(toNext[0], toNext[1], toNext[2])
    if (lengthPrevious < 1e-6 || lengthNext < 1e-6) continue
    const dot =
      (toPrevious[0] * toNext[0] + toPrevious[1] * toNext[1] + toPrevious[2] * toNext[2]) /
      (lengthPrevious * lengthNext)
    if (dot < -0.9995) {
      pushDistinct(rounded, corner)
      continue
    }
    const cut = Math.min(MAX_CORNER_CUT, lengthPrevious * 0.35, lengthNext * 0.35)
    const start: Vec3 = [
      corner[0] + (toPrevious[0] / lengthPrevious) * cut,
      corner[1] + (toPrevious[1] / lengthPrevious) * cut,
      corner[2] + (toPrevious[2] / lengthPrevious) * cut,
    ]
    const end: Vec3 = [
      corner[0] + (toNext[0] / lengthNext) * cut,
      corner[1] + (toNext[1] / lengthNext) * cut,
      corner[2] + (toNext[2] / lengthNext) * cut,
    ]
    const steps = 6
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps
      const inverse = 1 - t
      pushDistinct(rounded, [
        inverse * inverse * start[0] + 2 * inverse * t * corner[0] + t * t * end[0],
        inverse * inverse * start[1] + 2 * inverse * t * corner[1] + t * t * end[1],
        inverse * inverse * start[2] + 2 * inverse * t * corner[2] + t * t * end[2],
      ])
    }
  }
  pushDistinct(rounded, points[points.length - 1])
  return resamplePolyline(rounded, SAMPLE_SPACING)
}

/**
 * 为跨设备导线规划无穿模路径。自然拱形走线未触碰大型设备外壳时返回 null；
 * 端口深埋在设备外壳内时先沿最近外壳表面引出，再绕过所有大型外壳抵达目标端口。
 */
export function routeWire(input: RouteInput): Vec3[] | null {
  if (input.sameDevice) return null
  const blockers = input.boxes.filter((entry) => boxHeight(entry.box) >= MIN_OBSTACLE_HEIGHT)
  if (blockers.length === 0) return null
  const clearance = Math.max(BASE_CLEARANCE, input.radius * 5) + input.lane * LANE_STEP
  const naturalCurve = new THREE.CatmullRomCurve3(
    input.naturalPoints.map(toVector),
    false,
    'centripetal',
    0.5,
  )
  const naturalSamples = naturalCurve.getPoints(48)
  const ownA = blockers.find((entry) => entry.key === input.ownKeyA)
  const ownB = blockers.find((entry) => entry.key === input.ownKeyB)
  const exitA =
    ownA !== undefined && insideLength(naturalSamples, ownA.box) > FORCED_EXIT_LENGTH
      ? exitPoint(input.worldA, ownA.box, clearance)
      : null
  const exitB =
    ownB !== undefined && insideLength(naturalSamples, ownB.box) > FORCED_EXIT_LENGTH
      ? exitPoint(input.worldB, ownB.box, clearance)
      : null
  const keptOwnKeys = new Set<string>()
  if (exitA !== null) keptOwnKeys.add(input.ownKeyA)
  if (exitB !== null) keptOwnKeys.add(input.ownKeyB)
  const guard = clearance + ENDPOINT_GUARD
  const startPoint = toVector(exitA ?? input.worldA)
  const goalPoint = toVector(exitB ?? input.worldB)
  const routeBoxes = blockers.filter((entry) => {
    const isOwn = entry.key === input.ownKeyA || entry.key === input.ownKeyB
    if (isOwn) return keptOwnKeys.has(entry.key)
    const guarded = entry.box.clone().expandByScalar(guard)
    return !guarded.containsPoint(startPoint) && !guarded.containsPoint(goalPoint)
  })
  if (exitA === null && exitB === null) {
    const margin = input.radius + 0.0005
    const expanded = routeBoxes.map((entry) => entry.box.clone().expandByScalar(margin))
    for (const sample of naturalSamples) {
      for (const box of expanded) {
        if (box.containsPoint(sample)) {
          return computeRoutedPath(input, routeBoxes, null, null, clearance)
        }
      }
    }
    return null
  }
  return computeRoutedPath(input, routeBoxes, exitA, exitB, clearance)
}

function computeRoutedPath(
  input: RouteInput,
  routeBoxes: readonly RouteBox[],
  exitA: Vec3 | null,
  exitB: Vec3 | null,
  clearance: number,
): Vec3[] {
  const start = toVector(exitA ?? input.worldA)
  const goal = toVector(exitB ?? input.worldB)
  const solids = routeBoxes.map((entry) => entry.box.clone().expandByScalar(clearance))
  const interiors = solids.map((box) => box.clone().expandByScalar(-SURFACE_INSET))
  const nodes: THREE.Vector3[] = [start, goal]
  for (const solid of solids) addBoxNodes(nodes, solid, start, goal)
  const path = shortestPath(nodes, interiors)
  if (path === null) {
    throw new Error(`无法为导线 "${input.id}" 规划避开设备外壳的走线路径`)
  }
  const polyline: Vec3[] = []
  if (exitA !== null) pushDistinct(polyline, input.worldA)
  for (const index of path) {
    pushDistinct(polyline, toVec3(nodes[index]))
  }
  if (exitB !== null) pushDistinct(polyline, input.worldB)
  return roundPolyline(polyline)
}
