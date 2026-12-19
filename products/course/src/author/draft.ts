import type { CourseDraft, CourseStep, ExperimentDesign, Id, Pose } from '@edu/contracts'

export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function cloneCourseDraft(draft: CourseDraft): CourseDraft {
  return cloneJson(draft)
}

export function cloneDesign(design: ExperimentDesign): ExperimentDesign {
  return cloneJson(design)
}

export function cloneCourseStep(step: CourseStep): CourseStep {
  return cloneJson(step)
}

export function clonePose(pose: Pose): Pose {
  return {
    position: [pose.position[0], pose.position[1], pose.position[2]],
    rotation: [pose.rotation[0], pose.rotation[1], pose.rotation[2], pose.rotation[3]],
  }
}

export function uniqueId(prefix: string, existing: Iterable<Id>): Id {
  const taken = new Set(existing)
  let index = 1
  while (taken.has(`${prefix}-${index}`)) index += 1
  return `${prefix}-${index}`
}

export function normalizeQuaternion(rotation: [number, number, number, number]): [number, number, number, number] | null {
  const length = Math.hypot(rotation[0], rotation[1], rotation[2], rotation[3])
  if (!Number.isFinite(length) || length === 0) return null
  return [
    rotation[0] / length,
    rotation[1] / length,
    rotation[2] / length,
    rotation[3] / length,
  ]
}
