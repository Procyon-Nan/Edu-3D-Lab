import { createApp, type Component } from 'vue'
import type { Dispose, ProductModule, WorkbenchContext } from '@edu/workbench'
import CourseReader from './reader/CourseReader.vue'
import CourseAuthor from './author/CourseAuthor.vue'
import CourseCriteria from './assessment/CourseCriteria.vue'
import { createCourseSession } from './session'

export { CourseAuthor, CourseReader, createCourseSession }
export type { CourseSession } from './session'
export { default as CriteriaEditor } from './assessment/CriteriaEditor.vue'
export type {
  CriterionMetricBase,
  CriterionMetricDefinition,
  CriterionMetricScope,
  CriterionMetricValueType,
  CriterionOperator,
  CriterionTargetKind,
} from './assessment/criteria'
export type {
  CriteriaDeviceDefinitions,
  DeviceDefinitionSource,
  SceneObjectOption,
  TargetKind,
  TargetResolution,
} from './links/targets'

function mountView(
  component: Component,
  props: Record<string, unknown>,
  host: HTMLElement,
): Dispose {
  const app = createApp(component, props)
  app.mount(host)
  return () => {
    app.unmount()
  }
}

export const product: ProductModule = {
  id: 'course',
  title: '三维教材',
  tools: ['course-reader', 'course-author', 'course-criteria'],
  activate(ctx: WorkbenchContext) {
    const disposals: Dispose[] = []
    const session =
      ctx.teaching.course !== undefined ? createCourseSession(ctx) : null

    if (session !== null) {
      const courseSession = session
      disposals.push(
        ctx.tools.register({
          id: 'course-reader',
          title: '教材阅读',
          slot: 'guide',
          mount: (host) => mountView(CourseReader, { session: courseSession }, host),
        }),
      )
      if (courseSession.editable) {
        disposals.push(
          ctx.tools.register({
            id: 'course-author',
            title: '教材编排',
            slot: 'editor',
            mount: (host) => mountView(CourseAuthor, { session: courseSession }, host),
          }),
        )
      }
    }

    if (ctx.teaching.criteria !== undefined) {
      disposals.push(
        ctx.tools.register({
          id: 'course-criteria',
          title: '测评配置',
          slot: 'editor',
          mount: (host) => mountView(CourseCriteria, { ctx }, host),
        }),
      )
    }

    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (session !== null) session.dispose()
      for (const dispose of [...disposals].reverse()) dispose()
      disposals.length = 0
    }
  },
}
