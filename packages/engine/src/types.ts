import type { Id } from '@edu/contracts'

export type Dispose = () => void

export type EditContext =
  | { source: 'user' }
  | { source: 'agent'; turnId: Id; callId: Id }
