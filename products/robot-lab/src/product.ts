import type { Component } from 'vue'
import type {
  Dispose,
  ProductModule,
  ToolSlot,
  WorkbenchContext,
} from '@edu/workbench'
import { createRobotLabStore, type RobotLabStore } from './store'
import { mountVueTool } from './mount'
import LibraryPanel from './components/LibraryPanel.vue'
import InspectorPanel from './components/InspectorPanel.vue'
import AssemblyPanel from './components/AssemblyPanel.vue'
import ControlPanel from './components/ControlPanel.vue'
import TelemetryPanel from './components/TelemetryPanel.vue'

interface RobotLabToolSpec {
  id: string
  title: string
  slot: ToolSlot
  component: Component
}

const TOOL_SPECS: readonly RobotLabToolSpec[] = [
  {
    id: 'robot-lab.library',
    title: '零件库',
    slot: 'library',
    component: LibraryPanel,
  },
  {
    id: 'robot-lab.inspector',
    title: '部件与换件',
    slot: 'inspector',
    component: InspectorPanel,
  },
  {
    id: 'robot-lab.assembly',
    title: '装配',
    slot: 'inspector',
    component: AssemblyPanel,
  },
  {
    id: 'robot-lab.control',
    title: '控制映射',
    slot: 'editor',
    component: ControlPanel,
  },
  {
    id: 'robot-lab.telemetry',
    title: '机器人观察',
    slot: 'debug',
    component: TelemetryPanel,
  },
]

function registerTools(
  ctx: WorkbenchContext,
  store: RobotLabStore,
): { cleanups: Dispose[]; stopAll: () => void } {
  const cleanups: Dispose[] = []
  const stopAll = (): void => {
    for (const cleanup of cleanups.reverse()) cleanup()
    cleanups.length = 0
  }
  try {
    for (const spec of TOOL_SPECS) {
      const unregister = ctx.tools.register({
        id: spec.id,
        title: spec.title,
        slot: spec.slot,
        mount(host) {
          return mountVueTool(spec.component, { store }, host)
        },
      })
      cleanups.push(unregister)
    }
  } catch (error) {
    stopAll()
    throw error
  }
  return { cleanups, stopAll }
}

export const product: ProductModule = {
  id: 'robot-lab',
  title: '机器人装配与运动实验',
  tools: TOOL_SPECS.map((spec) => spec.id),
  activate(ctx: WorkbenchContext): Dispose {
    const store = createRobotLabStore(ctx)
    let registered: { stopAll: () => void }
    try {
      registered = registerTools(ctx, store)
    } catch (error) {
      store.dispose()
      throw error
    }
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      registered.stopAll()
      store.dispose()
      ctx.view.previewAssembly(null)
    }
  },
}
