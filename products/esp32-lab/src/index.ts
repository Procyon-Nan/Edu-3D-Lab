import { createApp } from 'vue'
import type { Component } from 'vue'
import type { Dispose, ProductModule, ToolDescriptor, WorkbenchContext } from '@edu/workbench'
import { createLabStore, type LabStore } from './store'
import BoardTool from './tools/BoardTool.vue'
import ProgramEditor from './tools/ProgramEditor.vue'
import DebugTool from './tools/DebugTool.vue'

const BOARD_TOOL = 'esp32-lab-board'
const EDITOR_TOOL = 'esp32-lab-editor'
const DEBUG_TOOL = 'esp32-lab-debug'

function mountToolView(host: HTMLElement, component: Component, store: LabStore): Dispose {
  const app = createApp(component, { store })
  app.mount(host)
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    app.unmount()
    host.removeAttribute('data-v-app')
  }
}

export const product: ProductModule = {
  id: 'esp32-lab',
  title: 'ESP32 实验室',
  tools: [BOARD_TOOL, EDITOR_TOOL, DEBUG_TOOL],
  activate(ctx: WorkbenchContext): Dispose {
    const store = createLabStore(ctx)
    const disposers: Dispose[] = []
    const descriptors: ToolDescriptor[] = [
      {
        id: BOARD_TOOL,
        title: '开发板与引脚',
        slot: 'inspector',
        mount: (host) => mountToolView(host, BoardTool, store),
      },
      {
        id: EDITOR_TOOL,
        title: '程序编辑',
        slot: 'editor',
        mount: (host) => mountToolView(host, ProgramEditor, store),
      },
      {
        id: DEBUG_TOOL,
        title: '引脚与诊断',
        slot: 'debug',
        mount: (host) => mountToolView(host, DebugTool, store),
      },
    ]

    try {
      for (const descriptor of descriptors) {
        disposers.push(ctx.tools.register(descriptor))
      }
    } catch (error) {
      for (const dispose of [...disposers].reverse()) dispose()
      store.dispose()
      throw error
    }

    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (!ctx.lifecycle.disposed) store.flushEditor()
      for (const dispose of [...disposers].reverse()) dispose()
      disposers.length = 0
      store.dispose()
    }
  },
}
