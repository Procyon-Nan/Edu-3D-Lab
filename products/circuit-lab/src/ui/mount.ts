import { createApp, h, type Component } from 'vue'
import type { Dispose } from '@edu/workbench'
import type { CircuitStore } from '../store'
import { STORE_KEY } from './context'

export function mountCircuitView(component: Component, host: HTMLElement, store: CircuitStore): Dispose {
  const app = createApp({
    render: () => h(component),
  })
  app.provide(STORE_KEY, store)
  app.mount(host)
  return () => {
    app.unmount()
  }
}
