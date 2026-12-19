import type {
  AssetRef,
  CourseEdition,
  CourseStep,
  DeviceDefinition,
  EffectivePolicy,
  ExperimentDesign,
  Id,
  ProductId,
  ProjectRecord,
  ProjectView,
  ReportRef,
  ExperimentTemplate,
} from '@edu/contracts'
import type { WorkbenchGuide, WorkbenchTeachingPort } from '@edu/workbench'
import { requestWithAccess } from '../api'
import { createAssetResolver, designRefs } from './assets'
import { makeIssue, type SessionIssue } from './errors'
import { PRODUCT_NAMES } from './labels'

export type SessionMode = 'project' | 'prepare'

export interface BootstrapInput {
  mode: SessionMode
  id: string
  entitledProducts: readonly ProductId[]
  onAccessUntil?: (until: number | null) => void
  onIssue?: (issue: SessionIssue) => void
}

export interface SessionBootstrap {
  mode: SessionMode
  id: string
  target:
    | { kind: 'project'; projectId: Id }
    | { kind: 'template'; templateId: Id }
  design: ExperimentDesign
  initialDesign: ExperimentDesign
  definitions: DeviceDefinition[]
  eligibleProducts: ProductId[]
  visualUrl: (ref: AssetRef) => string | Promise<string> | undefined
  resolveContent: (ref: AssetRef) => Promise<ExperimentDesign>
  policy: EffectivePolicy
  guide: WorkbenchGuide | undefined
  course?: NonNullable<WorkbenchTeachingPort['course']>
  title: string
  context: string
  projectView: ProjectView | undefined
  templateContent: ExperimentTemplate | undefined
  templateRevision: number | undefined
  revision: number
  status: ProjectRecord['status']
  report: ReportRef | undefined
  assignmentId: Id | undefined
  assessmentPlan: NonNullable<ProjectView['assessmentPlan']> | undefined
  backTarget: string
  canCopy: boolean
  accessUntil: number | null
  issues: SessionIssue[]
}

function earliestAccess(current: number | null, next: number | null): number | null {
  if (next === null) return current
  if (current === null || next < current) return next
  return current
}

function nonEmptyLines(lines: readonly string[]): string[] {
  return lines.map((line) => line.trim()).filter((line) => line.length > 0)
}

function templateSteps(
  kind: 'objective' | 'step',
  lines: readonly string[],
): CourseStep[] {
  return nonEmptyLines(lines).map((text, index) => ({
    id: `${kind}-${index + 1}`,
    text: kind === 'objective' ? `实验目标：${text}` : text,
  }))
}

function taskGuide(
  content: {
    title: string
    objectives: readonly string[]
    steps: readonly string[]
  },
  chapter: CourseEdition['chapters'][number] | undefined,
): WorkbenchGuide | undefined {
  const steps: CourseStep[] = templateSteps('objective', content.objectives)
  if (chapter !== undefined && chapter.steps.length > 0) {
    steps.push(...chapter.steps)
  } else {
    steps.push(...templateSteps('step', content.steps))
  }
  if (steps.length === 0) return undefined
  return { title: content.title, steps }
}

function mergeIssues(base: readonly SessionIssue[], extra: readonly SessionIssue[]): SessionIssue[] {
  const seen = new Set(base.map((issue) => issue.id))
  const merged = [...base]
  for (const issue of extra) {
    if (seen.has(issue.id)) continue
    seen.add(issue.id)
    merged.push(issue)
  }
  return merged
}

export async function bootstrapSession(input: BootstrapInput): Promise<SessionBootstrap> {
  let accessUntil: number | null = null
  function recordAccess(until: number | null): void {
    accessUntil = earliestAccess(accessUntil, until)
    if (until !== null) input.onAccessUntil?.(until)
  }
  const resolver = createAssetResolver({
    onAccessUntil: recordAccess,
    ...(input.onIssue !== undefined ? { onIssue: input.onIssue } : {}),
  })
  const localIssues: SessionIssue[] = []

  if (input.mode === 'prepare') {
    const response = await requestWithAccess('GET /templates/:id', undefined, {
      id: input.id,
    })
    recordAccess(response.accessUntil)
    const revision = response.data.revision
    const templateContent = structuredClone(response.data.content)
    const design = structuredClone(templateContent.design)
    const initialDesign = structuredClone(templateContent.design)

    const missingProducts = design.products.filter(
      (product) => !input.entitledProducts.includes(product),
    )
    for (const product of missingProducts) {
      localIssues.push(
        makeIssue(
          `product:${product}`,
          `缺少产品授权：${PRODUCT_NAMES[product]}`,
          `当前院校尚未开通产品 ${product}，相关工具不会激活。`,
          false,
        ),
      )
    }

    await resolver.loadDeviceLibrary(design.depth)
    await resolver.resolveRefs(design.assets, undefined, designRefs(design))
    const issues = mergeIssues(localIssues, resolver.issues)
    const eligibleProducts = design.products.filter((product) =>
      input.entitledProducts.includes(product),
    )
    const policy: EffectivePolicy = {
      products: eligibleProducts,
      readOnly: false,
    }
    return {
      mode: 'prepare',
      id: input.id,
      target: { kind: 'template', templateId: input.id },
      design,
      initialDesign,
      definitions: resolver.definitions(),
      eligibleProducts,
      visualUrl: resolver.visualUrl,
      resolveContent: resolver.resolveContent,
      policy,
      guide: taskGuide(templateContent, undefined),
      title: templateContent.title.trim() || '未命名实验模板',
      context: '教师备课',
      projectView: undefined,
      templateContent,
      templateRevision: revision,
      revision,
      status: 'editable',
      report: undefined,
      assignmentId: undefined,
      assessmentPlan: undefined,
      backTarget: '/templates',
      canCopy: false,
      accessUntil,
      issues,
    }
  }

  const projectResponse = await requestWithAccess('GET /projects/:id', undefined, {
    id: input.id,
  })
  recordAccess(projectResponse.accessUntil)
  const view = projectResponse.data
  const project = view.project

  let edition: CourseEdition | undefined
  let courseChapter: CourseEdition['chapters'][number] | undefined
  if (view.courseSource !== undefined) {
    const source = view.courseSource
    const courseResponse = await requestWithAccess(
      'GET /courses/:id',
      { version: source.version },
      { id: source.courseId },
    )
    recordAccess(courseResponse.accessUntil)
    edition = courseResponse.data
    courseChapter = edition.chapters.find((chapter) => chapter.id === source.chapterId)
    if (courseChapter === undefined) {
      localIssues.push(
        makeIssue(
          `course-chapter:${source.chapterId}`,
          '课程章节缺失',
          `课程 ${source.courseId} 版本 ${source.version} 中未找到章节 ${source.chapterId}。`,
          true,
        ),
      )
    }
  }

  const design = structuredClone(project.design)
  const initialDesign = structuredClone(
    view.task?.design ?? courseChapter?.design ?? project.design,
  )

  const missingProducts = design.products.filter(
    (product) => !view.policy.products.includes(product),
  )
  for (const product of missingProducts) {
    localIssues.push(
      makeIssue(
        `product:${product}`,
        `缺少产品授权：${PRODUCT_NAMES[product]}`,
        `当前项目未获授权使用产品 ${product}，相关工具不会激活。`,
        false,
      ),
    )
  }

  const extraRefs: AssetRef[] = [
    ...designRefs(design),
    ...view.assets.map((entry) => entry.ref),
    ...(view.assessmentPlan?.map((item) => item.scenario) ?? []),
    ...(courseChapter?.steps.flatMap((step) =>
      step.experiment === undefined ? [] : [step.experiment],
    ) ?? []),
  ]
  if (!view.policy.readOnly && !view.policy.assignment?.lockHardware) {
    await resolver.loadDeviceLibrary(design.depth)
  }
  await resolver.resolveRefs(design.assets, view.assets, extraRefs)
  const issues = mergeIssues(localIssues, resolver.issues)

  const eligibleProducts = design.products.filter((product) =>
    view.policy.products.includes(product),
  )
  const policy: EffectivePolicy = {
    products: [...view.policy.products],
    readOnly: view.policy.readOnly,
  }
  if (view.policy.assignment !== undefined) {
    policy.assignment = structuredClone(view.policy.assignment)
  }

  let guide: WorkbenchGuide | undefined
  if (view.task !== undefined) {
    guide = taskGuide(view.task, courseChapter)
  } else if (courseChapter && !eligibleProducts.includes('course')) {
    guide = { title: courseChapter.title, steps: courseChapter.steps }
  }

  const title = project.title
  let context = '个人项目'
  if (project.assignmentId !== undefined) context = '班级作业'
  else if (edition !== undefined) context = edition.title

  let backTarget = '/projects'
  if (project.assignmentId !== undefined) backTarget = '/assignments'
  else if (view.courseSource !== undefined) {
    backTarget = `/courses/${encodeURIComponent(view.courseSource.courseId)}?version=${encodeURIComponent(view.courseSource.version)}`
  }

  return {
    mode: 'project',
    id: project.projectId,
    target: { kind: 'project', projectId: project.projectId },
    design,
    initialDesign,
    definitions: resolver.definitions(),
    eligibleProducts,
    visualUrl: resolver.visualUrl,
    resolveContent: resolver.resolveContent,
    policy,
    guide,
    ...(view.task === undefined && edition && courseChapter && eligibleProducts.includes('course')
      ? {
          course: {
            draft: { title: edition.title, chapters: edition.chapters },
            chapterId: courseChapter.id,
          },
        }
      : {}),
    title,
    context,
    projectView: view,
    templateContent: undefined,
    templateRevision: undefined,
    revision: project.revision,
    status: project.status,
    report: project.report,
    assignmentId: project.assignmentId,
    assessmentPlan: view.assessmentPlan,
    backTarget,
    canCopy: true,
    accessUntil,
    issues,
  }
}
