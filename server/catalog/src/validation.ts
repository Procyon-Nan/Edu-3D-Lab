import {
  ContractError,
  parseCourseDraft,
  parseCourseEdition,
  parseDeviceDefinition,
  parseDeviceDraft,
} from '@edu/contracts'
import type {
  CourseDraft,
  CourseEdition,
  DeviceDefinition,
  DeviceDraft,
} from '@edu/contracts'
import { validationError } from './errors'

export function fromContract<T>(parse: () => T, prefix?: string): T {
  try {
    return parse()
  } catch (error) {
    if (error instanceof ContractError) {
      const field = [prefix, error.field].filter(Boolean).join('.') || undefined
      const details = field === undefined ? undefined : [{ field, message: error.message }]
      throw validationError(error.message, field, details)
    }
    throw error
  }
}

export function parseDeviceDraftInput(value: unknown): DeviceDraft {
  const draft = fromContract(() => parseDeviceDraft(value))
  if (draft.title.trim().length === 0) {
    throw validationError('设备名称不能为空', 'title')
  }
  return draft
}

export function parseCourseDraftInput(value: unknown): CourseDraft {
  const draft = fromContract(() => parseCourseDraft(value))
  if (draft.title.trim().length === 0) {
    throw validationError('课程标题不能为空', 'title')
  }
  const chapterIds = new Set<string>()
  draft.chapters.forEach((chapter, chapterIndex) => {
    if (chapterIds.has(chapter.id)) {
      throw validationError('章节 ID 重复', `chapters[${chapterIndex}].id`)
    }
    chapterIds.add(chapter.id)
    const stepIds = new Set<string>()
    chapter.steps.forEach((step, stepIndex) => {
      if (stepIds.has(step.id)) {
        throw validationError(
          '步骤 ID 重复',
          `chapters[${chapterIndex}].steps[${stepIndex}].id`,
        )
      }
      stepIds.add(step.id)
    })
  })
  return draft
}

export function parseDeviceDefinitionValue(value: unknown, field = 'definition'): DeviceDefinition {
  return fromContract(() => parseDeviceDefinition(value), field)
}

export function parseCourseEditionValue(value: unknown, field = 'course'): CourseEdition {
  return fromContract(() => parseCourseEdition(value), field)
}

export function requireRevision(value: unknown, field = 'expectedRevision'): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw validationError('expectedRevision 必须为正整数', field)
  }
  return value
}

export function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw validationError(`${field} 必须为非空字符串`, field)
  }
  return value
}

export function requireLimit(value: unknown, field = 'limit'): number {
  if (!Number.isInteger(value) || (value as number) < 1) {
    throw validationError('limit 必须为正整数', field)
  }
  return value as number
}
