import { createApp, h, type Component } from 'vue'
import type { Dispose, ProductModule } from '@edu/workbench'
import {
  createIndustrialController,
  type IndustrialController,
} from './shared/controller'
import LayoutTool from './layout/LayoutTool.vue'
import ProcessEditor from './process/ProcessEditor.vue'
import MonitorPanel from './monitor/MonitorPanel.vue'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function mountView(
  component: Component,
  controller: IndustrialController,
  host: HTMLElement,
): Dispose {
  const app = createApp({
    render: () => h(component, { controller }),
  })
  app.config.errorHandler = (error) => {
    controller.reportError(errorMessage(error))
  }
  app.mount(host)
  return () => {
    app.unmount()
  }
}

const TOOL_IDS = [
  'industrial-lab-layout',
  'industrial-lab-process',
  'industrial-lab-monitor',
] as const

export const product: ProductModule = {
  id: 'industrial-lab',
  title: '生产线与工艺实训',
  tools: [...TOOL_IDS],
  activate(ctx): Dispose {
    const controller = createIndustrialController(ctx)
    const unregisters: Dispose[] = []
    const release = (): void => {
      for (const unregister of unregisters.splice(0).reverse()) {
        try {
          unregister()
        } catch {
          // 继续注销其余工具
        }
      }
      controller.dispose()
    }
    try {
      unregisters.push(
        ctx.tools.register({
          id: 'industrial-lab-layout',
          title: '生产线装配',
          slot: 'library',
          mount: (host) => mountView(LayoutTool, controller, host),
        }),
      )
      unregisters.push(
        ctx.tools.register({
          id: 'industrial-lab-process',
          title: '工艺编排',
          slot: 'editor',
          mount: (host) => mountView(ProcessEditor, controller, host),
        }),
      )
      unregisters.push(
        ctx.tools.register({
          id: 'industrial-lab-monitor',
          title: '分拣监测',
          slot: 'debug',
          mount: (host) => mountView(MonitorPanel, controller, host),
        }),
      )
    } catch (error) {
      release()
      throw error
    }
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      release()
    }
  },
}
