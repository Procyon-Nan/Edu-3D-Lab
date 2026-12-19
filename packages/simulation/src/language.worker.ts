import { LanguageWorkerCore } from './languageWorkerCore'

interface DedicatedWorkerScope {
  postMessage(message: unknown): void
  onmessage: ((event: MessageEvent) => void) | null
}

const scope = self as unknown as DedicatedWorkerScope
const core = new LanguageWorkerCore({
  postMessage: (message) => {
    scope.postMessage(message)
  },
})

scope.onmessage = (event) => {
  core.handleMessage(event.data)
}
