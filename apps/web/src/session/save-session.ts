import type {
  ExperimentDesign,
  ProjectWrite,
  ReportRef,
  VersionAck,
} from '@edu/contracts'
import type { SaveStatus } from '@edu/ui'
import {
  createWorkbenchSignal,
  type ReadonlySignal,
} from '@edu/workbench'
import { ApiError } from '../api'
import { summarizeError } from './errors'

export interface SaveConflict {
  expectedRevision: number
  currentRevision: number
  message: string
}

export interface SaveSessionOptions {
  initialRevision: number
  getDesign: () => ExperimentDesign
  getEditSeq: () => number
  getReport: () => ReportRef | undefined
  save: (write: ProjectWrite) => Promise<VersionAck>
  subscribe: (listener: () => void) => () => void
  isOnline?: () => boolean
  autosaveMs?: number
}

export interface SaveSession {
  readonly revision: number
  readonly status: ReadonlySignal<SaveStatus>
  readonly conflict: ReadonlySignal<SaveConflict | null>
  readonly error: ReadonlySignal<string | null>
  isDirty(): boolean
  refresh(): void
  saveManual(): Promise<boolean>
  saveIfDirty(): Promise<boolean>
  flush(): Promise<boolean>
  suspend(): void
  resume(): void
  setExpired(expired: boolean): void
  noteExternalConflict(currentRevision: number, message: string): void
  updateRevision(revision: number): void
  resolveConflictOverwrite(): Promise<boolean>
  dispose(): void
}

const DEFAULT_AUTOSAVE_MS = 10 * 60 * 1000

function sameReport(a: ReportRef | undefined, b: ReportRef | undefined): boolean {
  if (a === undefined && b === undefined) return true
  if (a === undefined || b === undefined) return false
  return a.fileId === b.fileId && a.version === b.version
}

export function createSaveSession(options: SaveSessionOptions): SaveSession {
  let revision = options.initialRevision
  let confirmedSeq = 0
  let confirmedReport = options.getReport()
  let suspended = false
  let expired = false
  let disposed = false
  let epoch = 0
  let saving: Promise<boolean> | null = null

  const statusSignal = createWorkbenchSignal<SaveStatus>('saved')
  const conflictSignal = createWorkbenchSignal<SaveConflict | null>(null)
  const errorSignal = createWorkbenchSignal<string | null>(null)

  function isDirty(): boolean {
    return (
      !sameReport(options.getReport(), confirmedReport) ||
      options.getEditSeq() > confirmedSeq
    )
  }

  function updateStatus(): void {
    if (disposed) return
    if (saving !== null) {
      statusSignal.set('saving')
      return
    }
    if (conflictSignal.get() !== null || errorSignal.get() !== null) {
      statusSignal.set('error')
      return
    }
    statusSignal.set(isDirty() ? 'unsaved' : 'saved')
  }

  function setSaving(task: Promise<boolean> | null): void {
    saving = task
    updateStatus()
  }

  async function sendOnce(
    mode: 'manual' | 'auto' | 'flush',
    force = false,
  ): Promise<boolean> {
    if (disposed || expired) return false
    if (suspended && mode !== 'flush') return false
    if (conflictSignal.get() !== null) return false

    if (saving !== null) {
      if (mode === 'auto') return saving
      const ok = await saving
      if (!ok) return false
      if (disposed || expired) return false
      if (suspended && mode !== 'flush') return false
      if (conflictSignal.get() !== null) return false
    }

    if (!force && !isDirty()) {
      if (errorSignal.get() !== null) {
        errorSignal.set(null)
        updateStatus()
      }
      return true
    }

    if (options.isOnline !== undefined && !options.isOnline()) {
      errorSignal.set('网络已断开，修改保留在当前页面内存中，恢复联网后将自动同步。')
      updateStatus()
      return false
    }

    const seq = options.getEditSeq()
    const design = options.getDesign()
    const report = options.getReport()
    const write: ProjectWrite = { expectedRevision: revision, design }
    if (report !== undefined) write.report = report
    const requestEpoch = epoch

    errorSignal.set(null)
    let taskRef: Promise<boolean> | null = null
    const task = (async (): Promise<boolean> => {
      await Promise.resolve()
      try {
        if (disposed || requestEpoch !== epoch) return false
        const ack = await options.save(write)
        if (disposed || requestEpoch !== epoch) return false
        revision = ack.revision
        if (seq > confirmedSeq) confirmedSeq = seq
        confirmedReport = report
        conflictSignal.set(null)
        errorSignal.set(null)
        return true
      } catch (cause) {
        if (disposed || requestEpoch !== epoch) return false
        if (
          cause instanceof ApiError &&
          cause.status === 409 &&
          cause.detail.code === 'REVISION_CONFLICT'
        ) {
          const currentRevision = cause.detail.currentRevision ?? revision
          conflictSignal.set({
            expectedRevision: revision,
            currentRevision,
            message: cause.detail.message,
          })
          errorSignal.set(cause.detail.message)
        } else {
          errorSignal.set(summarizeError(cause).message)
        }
        return false
      } finally {
        if (saving === taskRef) {
          saving = null
          updateStatus()
        }
      }
    })()

    taskRef = task
    setSaving(task)
    return task
  }

  async function flush(): Promise<boolean> {
    if (disposed || expired) return false
    while (isDirty()) {
      const ok = await sendOnce('flush')
      if (!ok) return false
      if (disposed || expired) return false
      if (conflictSignal.get() !== null) return false
    }
    if (saving !== null) {
      const ok = await saving
      if (!ok) return false
    }
    return !isDirty()
  }

  const timer = setInterval(
    () => {
      if (disposed || suspended || expired) return
      if (conflictSignal.get() !== null) return
      if (!isDirty()) return
      void sendOnce('auto')
    },
    options.autosaveMs ?? DEFAULT_AUTOSAVE_MS,
  )

  const stopSubscribe = options.subscribe(updateStatus)

  return {
    get revision() {
      return revision
    },
    status: statusSignal,
    conflict: conflictSignal,
    error: errorSignal,
    isDirty,
    refresh: updateStatus,
    saveManual: () => sendOnce('manual'),
    saveIfDirty: () => {
      if (!isDirty()) return Promise.resolve(true)
      return sendOnce('auto')
    },
    flush,
    suspend() {
      suspended = true
    },
    resume() {
      suspended = false
      updateStatus()
    },
    setExpired(value) {
      if (expired === value) return
      expired = value
      if (value) {
        epoch += 1
        if (saving !== null) {
          saving = null
          updateStatus()
        }
      } else {
        updateStatus()
      }
    },
    noteExternalConflict(currentRevision, message) {
      conflictSignal.set({
        expectedRevision: revision,
        currentRevision,
        message,
      })
      errorSignal.set(message)
      updateStatus()
    },
    updateRevision(nextRevision) {
      revision = nextRevision
      updateStatus()
    },
    async resolveConflictOverwrite() {
      const current = conflictSignal.get()
      if (current === null) return false
      const previousRevision = revision
      revision = current.currentRevision
      conflictSignal.set(null)
      errorSignal.set(null)
      updateStatus()
      const forced = await sendOnce('flush', true)
      if (!forced) {
        if (conflictSignal.get() === null) {
          revision = previousRevision
          conflictSignal.set(current)
          updateStatus()
        }
        return false
      }
      if (isDirty()) return flush()
      return true
    },
    dispose() {
      if (disposed) return
      disposed = true
      epoch += 1
      clearInterval(timer)
      stopSubscribe()
      saving = null
    },
  }
}
