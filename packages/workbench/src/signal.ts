import type { Dispose, ReadonlySignal, WorkbenchSignal } from './host'

export function createWorkbenchSignal<T>(initial: T): WorkbenchSignal<T> {
  let value = initial
  const listeners = new Set<(next: T) => void>()

  const signal: ReadonlySignal<T> = {
    get: () => value,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }

  return {
    get: signal.get,
    subscribe: signal.subscribe,
    set: (next: T) => {
      if (Object.is(next, value)) return
      value = next
      for (const listener of [...listeners]) listener(value)
    },
  }
}

export function disposableOnce(dispose: Dispose): Dispose {
  let released = false
  return () => {
    if (released) return
    released = true
    dispose()
  }
}
