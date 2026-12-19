import { createApp, h, type Component } from 'vue'
import type { Dispose } from '@edu/workbench'

export function mountVueTool(
  component: Component,
  props: Record<string, unknown>,
  host: HTMLElement,
): Dispose {
  const app = createApp({
    render: () => h(component, props),
  })
  app.mount(host)
  return () => {
    app.unmount()
    host.replaceChildren()
  }
}
