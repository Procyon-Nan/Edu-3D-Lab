import type { Component } from 'vue'
import type { Dispose, ProductModule, ToolDescriptor, WorkbenchContext } from '@edu/workbench'
import { createCircuitStore } from './store'
import { mountCircuitView } from './ui/mount'
import PartsPanel from './wiring/PartsPanel.vue'
import WiringPanel from './wiring/WiringPanel.vue'
import BreadboardPanel from './wiring/BreadboardPanel.vue'
import SchematicPanel from './schematic/SchematicPanel.vue'
import InstrumentsPanel from './instruments/InstrumentsPanel.vue'
import MeasurementsPanel from './diagnostics/MeasurementsPanel.vue'
import DiagnosticsPanel from './diagnostics/DiagnosticsPanel.vue'

export const CIRCUIT_TOOL_IDS = [
  'circuit-lab.parts',
  'circuit-lab.wiring',
  'circuit-lab.breadboard',
  'circuit-lab.schematic',
  'circuit-lab.instruments',
  'circuit-lab.measurements',
  'circuit-lab.diagnostics',
] as const

export const product: ProductModule = {
  id: 'circuit-lab',
  title: '电路实训与虚拟仪器',
  tools: [...CIRCUIT_TOOL_IDS],
  activate: (ctx) => registerCircuitTools(ctx, 'circuit-lab'),
}

// 独立的开发板实验也要能从器材库搭建电路。组合实验只挂载一份接线面板。
export function withBoardWiring(board: ProductModule): ProductModule {
  return {
    ...board,
    tools: [...board.tools, ...['parts', 'wiring', 'breadboard'].map((tool) => `${board.id}.${tool}`)],
    activate(ctx) {
      if (ctx.policy.products.includes('circuit-lab')) return board.activate(ctx)
      const releaseWiring = registerCircuitTools(ctx, board.id)
      const releaseBoard = board.activate(ctx)
      return () => {
        releaseBoard()
        releaseWiring()
      }
    },
  }
}

function registerCircuitTools(ctx: WorkbenchContext, owner: ProductModule['id']): Dispose {
  const store = createCircuitStore(ctx)
  const descriptors: ToolDescriptor[] = [
    {
      id: `${owner}.parts`,
      title: '器材库',
      slot: 'library',
      mount: toolMount(PartsPanel, store),
    },
    {
      id: `${owner}.wiring`,
      title: '接线',
      slot: 'library',
      mount: toolMount(WiringPanel, store),
    },
    {
      id: `${owner}.breadboard`,
      title: '面包板',
      slot: 'library',
      mount: toolMount(BreadboardPanel, store),
    },
  ]
  if (owner === 'circuit-lab') descriptors.push(
    {
      id: 'circuit-lab.schematic',
      title: '原理图',
      slot: 'editor',
      mount: toolMount(SchematicPanel, store),
    },
    {
      id: 'circuit-lab.instruments',
      title: '虚拟仪器',
      slot: 'editor',
      mount: toolMount(InstrumentsPanel, store),
    },
    {
      id: 'circuit-lab.measurements',
      title: '采样数据',
      slot: 'debug',
      mount: toolMount(MeasurementsPanel, store),
    },
    {
      id: 'circuit-lab.diagnostics',
      title: '故障诊断',
      slot: 'debug',
      mount: toolMount(DiagnosticsPanel, store),
    },
  )

  const unregister: Dispose[] = []
  try {
    for (const descriptor of descriptors) {
      unregister.push(ctx.tools.register(descriptor))
    }
  } catch (error) {
    for (const dispose of unregister.splice(0).reverse()) dispose()
    store.dispose()
    throw error
  }

  return () => {
    for (const dispose of unregister.splice(0).reverse()) dispose()
    store.dispose()
  }

}

function toolMount(component: Component, store: ReturnType<typeof createCircuitStore>) {
  return (host: HTMLElement): Dispose => mountCircuitView(component, host, store)
}
