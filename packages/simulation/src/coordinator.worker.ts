import type { ControlMessage, EventMessage } from '@edu/contracts'
import { CoordinatorCore } from './coordinator'

interface DedicatedWorkerScope {
  postMessage(message: unknown): void
  onmessage: ((event: MessageEvent) => void) | null
}

const scope = self as unknown as DedicatedWorkerScope
const coordinator = new CoordinatorCore({
  postMessage: (message: ControlMessage | EventMessage) => {
    scope.postMessage(message)
  },
})

scope.onmessage = (event) => {
  coordinator.handleMessage(event.data)
}
