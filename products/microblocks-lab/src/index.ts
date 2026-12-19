import { createApp } from 'vue'
import type { ProductModule } from '@edu/workbench'
import MicroblocksEditor from './editor/MicroblocksEditor.vue'

const TOOL_ID = 'microblocks-lab-editor'

export const product: ProductModule = {
  id: 'microblocks-lab',
  title: 'MicroBlocks 积木编程',
  tools: [TOOL_ID],
  activate(ctx) {
    return ctx.tools.register({
      id: TOOL_ID,
      title: 'MicroBlocks 积木',
      slot: 'editor',
      mount(host) {
        const app = createApp(MicroblocksEditor, { ctx })
        app.mount(host)
        return () => {
          app.unmount()
        }
      },
    })
  },
}
