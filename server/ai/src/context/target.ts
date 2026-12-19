import type {
  AssetRef,
  AssignmentPolicy,
  EntitlementSet,
  ExperimentDesign,
  ProductId,
} from '@edu/contracts'
import type { AssistantTarget, ExperimentTemplate, Id } from '@edu/contracts'
import type {
  AccessCheck,
  ActorContext,
  AiPorts,
} from '../types'
import { forbiddenError, missingEntitlementError, notFoundError, validationError } from '../errors'

export interface GuideSource {
  kind: 'template'
  templateId: Id
  revision: number
  title: string
}

export interface ReleaseSource {
  kind: 'release'
  assignmentId: Id
  title: string
}

export type InstructionSource = GuideSource | ReleaseSource

export interface TargetContext {
  target: AssistantTarget
  title: string | null
  objectives: string[]
  steps: string[]
  courseSource: { courseId: Id; version: string; chapterId: Id } | null
  design: ExperimentDesign
  products: ProductId[]
  required: EntitlementSet
  assignmentPolicy: AssignmentPolicy | null
  readOnly: boolean
  instructionSource: InstructionSource | null
  knowledgeRefs: AssetRef[]
}

function uniqueStrings<T extends string>(values: readonly T[]): T[] {
  return [...new Set(values)]
}

function collectAssetRefs(design: ExperimentDesign): AssetRef[] {
  const refs = new Map<string, AssetRef>()
  const add = (ref: AssetRef): void => {
    refs.set(`${ref.assetId}@${ref.version}`, ref)
  }
  for (const ref of design.assets) add(ref)
  for (const device of design.devices) {
    add(device.definition)
    if (device.partOverrides !== undefined) {
      for (const override of device.partOverrides) {
        if (override.part !== null) add(override.part.definition)
      }
    }
  }
  return [...refs.values()]
}

function requiredEntitlements(
  products: readonly ProductId[],
  content: ExperimentTemplate | null,
): EntitlementSet {
  return {
    products: uniqueStrings(products),
    courses: content?.courseSource !== undefined ? [content.courseSource.courseId] : [],
    services: [],
  }
}

export function parseTargetQuery(query: {
  kind: AssistantTarget['kind']
  projectId?: Id
  templateId?: Id
}): AssistantTarget {
  if (query.kind === 'project') {
    if (typeof query.projectId !== 'string' || query.projectId.length === 0) {
      throw validationError('缺少 projectId', 'projectId')
    }
    if (query.templateId !== undefined) {
      throw validationError('项目目标不能包含 templateId', 'templateId')
    }
    return { kind: 'project', projectId: query.projectId }
  }
  if (query.kind === 'template') {
    if (typeof query.templateId !== 'string' || query.templateId.length === 0) {
      throw validationError('缺少 templateId', 'templateId')
    }
    if (query.projectId !== undefined) {
      throw validationError('模板目标不能包含 projectId', 'projectId')
    }
    return { kind: 'template', templateId: query.templateId }
  }
  throw validationError(`未知的助手目标类型: ${String(query.kind)}`, 'kind')
}

export async function loadTargetContext(
  ports: AiPorts,
  actor: ActorContext,
  target: AssistantTarget,
): Promise<TargetContext> {
  if (target.kind === 'template') {
    const record = await ports.teaching.readTemplate(actor, target.templateId)
    if (record.ownerId !== actor.memberId) {
      throw forbiddenError('只能访问本人创建的备课模板')
    }
    const content = record.content
    const design = content.design
    const products = uniqueStrings(design.products)
    return {
      target,
      title: content.title,
      objectives: content.objectives,
      steps: content.steps,
      courseSource: content.courseSource ?? null,
      design,
      products,
      required: requiredEntitlements(products, content),
      assignmentPolicy: null,
      readOnly: false,
      instructionSource: {
        kind: 'template',
        templateId: target.templateId,
        revision: record.revision,
        title: content.title,
      },
      knowledgeRefs: collectAssetRefs(design),
    }
  }

  const ownerId = await ports.projects.readProjectOwner(actor, target.projectId)
  if (ownerId === null) {
    throw notFoundError('项目不存在')
  }
  if (ownerId !== actor.memberId) {
    throw forbiddenError('只能访问本人的实验项目对话')
  }
  const view = await ports.projects.openProject(actor, target.projectId)
  const design = view.project.design
  let content: ExperimentTemplate | null = null
  let instructionSource: InstructionSource | null = null
  if (view.project.assignmentId !== undefined) {
    const assignment = await ports.teaching.readAssignment(actor, view.project.assignmentId)
    content = assignment.content
    instructionSource = {
      kind: 'release',
      assignmentId: assignment.assignmentId,
      title: content.title,
    }
  }
  const products = uniqueStrings([
    ...view.policy.products,
    ...design.products,
    ...(content !== null ? content.design.products : []),
  ])
  return {
    target,
    title: content !== null ? content.title : null,
    objectives: content !== null ? content.objectives : [],
    steps: content !== null ? content.steps : [],
    courseSource: content?.courseSource ?? view.courseSource ?? null,
    design,
    products,
    required: view.courseSource
      ? { products, courses: [view.courseSource.courseId], services: [] }
      : requiredEntitlements(products, content),
    assignmentPolicy: content !== null ? content.policy : null,
    readOnly: view.policy.readOnly,
    instructionSource,
    knowledgeRefs: collectAssetRefs(design),
  }
}

export async function checkTargetAccess(
  ports: AiPorts,
  actor: ActorContext,
  context: TargetContext,
): Promise<AccessCheck> {
  const access = await ports.entitlements.checkAccess(actor, context.required)
  if (!access.allowed) {
    throw missingEntitlementError({
      missingProducts: access.missingProducts,
      missingCourses: access.missingCourses,
      missingServices: access.missingServices,
    })
  }
  return access
}

export function checkTurnPolicy(
  context: TargetContext,
  mode: 'guide' | 'operate',
): { lockHardware: boolean; language: AssignmentPolicy['language'] } {
  const policy = context.assignmentPolicy
  if (policy !== null) {
    if (policy.assistantMode === 'off') {
      throw forbiddenError('作业已禁用 AI 实验助手')
    }
    if (policy.assistantMode === 'guide' && mode === 'operate') {
      throw forbiddenError('作业仅允许指导模式')
    }
  }
  if (context.readOnly && mode === 'operate') {
    throw forbiddenError('当前项目只读，仅允许指导模式')
  }
  return {
    lockHardware: policy?.lockHardware ?? false,
    language: policy?.language ?? 'free',
  }
}
