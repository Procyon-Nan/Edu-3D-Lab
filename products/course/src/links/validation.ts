import type {
  AssetRef,
  CourseDraft,
  CourseStep,
  DeviceDefinition,
  DeviceInstance,
  ExperimentDesign,
  Id,
} from '@edu/contracts'
import {
  createDefinitionLookup,
  definitionKey,
  resolveDeviceTarget,
  samePath,
  targetKey,
  type CriteriaDeviceDefinitions,
  type TargetResolution,
} from './targets'

export interface StepLinkReport {
  target: TargetResolution | null
  offsets: TargetResolution[]
  experimentError: string | null
}

export interface ValidationIssue {
  chapterId: Id
  stepId: Id | null
  message: string
}

function experimentRefError(ref: AssetRef): string | null {
  if (ref.assetId.trim().length === 0) return '关联实验缺少资产 ID'
  if (ref.version.trim().length === 0) return '关联实验缺少版本'
  return null
}

export function inspectStepLinks(
  step: CourseStep,
  design: ExperimentDesign,
  definitions: CriteriaDeviceDefinitions,
): StepLinkReport {
  const target = step.target
    ? resolveDeviceTarget(design, { deviceId: step.target.deviceId, partPath: step.target.partPath }, definitions)
    : null
  const offsets = (step.offsets ?? []).map((entry) =>
    resolveDeviceTarget(
      design,
      { deviceId: entry.deviceId, partPath: entry.partPath },
      definitions,
    ),
  )
  let experimentError: string | null = null
  if (step.experiment) {
    experimentError = experimentRefError(step.experiment)
  }
  return { target, offsets, experimentError }
}

export function stepViewLinkError(
  step: CourseStep,
  design: ExperimentDesign,
  definitions: CriteriaDeviceDefinitions,
): string | null {
  if (step.target) {
    const resolution = resolveDeviceTarget(
      design,
      { deviceId: step.target.deviceId, partPath: step.target.partPath },
      definitions,
    )
    if (!resolution.ok) return `观察目标失效：${resolution.message}`
  }
  if (step.offsets) {
    for (const entry of step.offsets) {
      const resolution = resolveDeviceTarget(
        design,
        { deviceId: entry.deviceId, partPath: entry.partPath },
        definitions,
      )
      if (!resolution.ok) {
        return `拆解偏移目标失效：${resolution.message}`
      }
    }
  }
  return null
}

export function validateCourseDraft(
  draft: CourseDraft,
  activeChapterId: Id,
  activeDesign: ExperimentDesign,
  definitions: CriteriaDeviceDefinitions,
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const lookup = createDefinitionLookup(definitions)
  const chapterIds = new Set<string>()

  const checkDevice = (
    device: DeviceInstance,
    chapterId: Id,
    chapterLabel: string,
  ): void => {
    const rootDefinition = lookup(device.definition)
    if (!rootDefinition) {
      issues.push({
        chapterId,
        stepId: null,
        message: `${chapterLabel}：设备 ${device.id} 引用的定义 ${device.definition.assetId}@${device.definition.version} 不可用`,
      })
      return
    }
    const visited = new Set<string>([definitionKey(device.definition)])
    const visit = (definition: DeviceDefinition, path: string[]): void => {
      for (const part of definition.parts) {
        const partPath = [...path, part.key]
        const override = device.partOverrides?.find((entry) => samePath(entry.partPath, partPath))
        if (override && override.part === null) continue
        const childRef = override && override.part ? override.part.definition : part.definition
        if (!lookup(childRef)) {
          issues.push({
            chapterId,
            stepId: null,
            message: `${chapterLabel}：设备 ${device.id} 部件 ${partPath.join(' / ')} 引用的定义 ${childRef.assetId}@${childRef.version} 不可用`,
          })
          continue
        }
        const key = definitionKey(childRef)
        if (visited.has(key)) continue
        visited.add(key)
        const childDefinition = lookup(childRef)
        if (childDefinition) visit(childDefinition, partPath)
      }
    }
    visit(rootDefinition, [])
  }

  draft.chapters.forEach((chapter, chapterIndex) => {
    const chapterLabel = `第 ${chapterIndex + 1} 章「${chapter.title.trim() || chapter.id}」`
    if (chapterIds.has(chapter.id)) {
      issues.push({
        chapterId: chapter.id,
        stepId: null,
        message: `${chapterLabel}：章节 ID 重复（${chapter.id}）`,
      })
    }
    chapterIds.add(chapter.id)
    const design = chapter.id === activeChapterId ? activeDesign : chapter.design
    for (const device of design.devices) {
      checkDevice(device, chapter.id, chapterLabel)
    }

    const stepIds = new Set<string>()
    chapter.steps.forEach((step, stepIndex) => {
      const stepLabel = `${chapterLabel} 步骤 ${stepIndex + 1}（${step.id}）`
      if (stepIds.has(step.id)) {
        issues.push({
          chapterId: chapter.id,
          stepId: step.id,
          message: `${stepLabel}：步骤 ID 重复`,
        })
      }
      stepIds.add(step.id)
      const report = inspectStepLinks(step, design, definitions)
      if (report.target && !report.target.ok) {
        issues.push({
          chapterId: chapter.id,
          stepId: step.id,
          message: `${stepLabel}：观察目标失效：${report.target.message}`,
        })
      }
      report.offsets.forEach((resolution, offsetIndex) => {
        if (!resolution.ok) {
          issues.push({
            chapterId: chapter.id,
            stepId: step.id,
            message: `${stepLabel}：拆解偏移 ${offsetIndex + 1} 失效：${resolution.message}`,
          })
        }
      })
      if (report.experimentError) {
        issues.push({
          chapterId: chapter.id,
          stepId: step.id,
          message: `${stepLabel}：${report.experimentError}`,
        })
      }
      if (step.offsets) {
        const seen = new Set<string>()
        for (const entry of step.offsets) {
          const key = targetKey({ deviceId: entry.deviceId, partPath: entry.partPath })
          if (seen.has(key)) {
            issues.push({
              chapterId: chapter.id,
              stepId: step.id,
              message: `${stepLabel}：拆解偏移目标重复（${entry.deviceId} / ${entry.partPath.join(' / ')}）`,
            })
          }
          seen.add(key)
        }
      }
    })
  })

  return issues
}
