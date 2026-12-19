import type { EditCommand, Id } from '@edu/contracts'
import {
  cloneChangeBuilder,
  mergeChangeBuilder,
  type ChangeBuilder,
} from './commands/change'
import type { Scene } from './scene'
import type { EditContext } from './types'

export interface HistoryEntry {
  before: Scene
  after: Scene
  change: ChangeBuilder
  commands: EditCommand[]
  groupId: Id | null
}

export interface RecordEditInput {
  before: Scene
  after: Scene
  change: ChangeBuilder
  commands: EditCommand[]
  context: EditContext
}

export class History {
  private readonly undoEntries: HistoryEntry[] = []
  private readonly redoEntries: HistoryEntry[] = []
  private activeGroup: { id: Id; entry: HistoryEntry | null } | null = null

  get hasUndo(): boolean {
    return this.undoEntries.length > 0
  }

  get hasRedo(): boolean {
    return this.redoEntries.length > 0
  }

  peekUndo(): HistoryEntry | undefined {
    return this.undoEntries[this.undoEntries.length - 1]
  }

  peekRedo(): HistoryEntry | undefined {
    return this.redoEntries[this.redoEntries.length - 1]
  }

  record(input: RecordEditInput): HistoryEntry {
    const { before, after, change, commands, context } = input
    if (
      this.activeGroup !== null &&
      context.source === 'agent' &&
      context.turnId === this.activeGroup.id
    ) {
      if (this.activeGroup.entry !== null) {
        const entry = this.activeGroup.entry
        entry.after = after
        mergeChangeBuilder(entry.change, change)
        entry.commands.push(...commands)
        return entry
      }
      const entry: HistoryEntry = {
        before,
        after,
        change: cloneChangeBuilder(change),
        commands: [...commands],
        groupId: this.activeGroup.id,
      }
      this.undoEntries.push(entry)
      this.redoEntries.length = 0
      this.activeGroup.entry = entry
      return entry
    }

    this.activeGroup = null
    const entry: HistoryEntry = {
      before,
      after,
      change: cloneChangeBuilder(change),
      commands: [...commands],
      groupId: null,
    }
    this.undoEntries.push(entry)
    this.redoEntries.length = 0
    return entry
  }

  beginGroup(id: Id): void {
    if (this.activeGroup !== null && this.activeGroup.id === id) {
      return
    }
    this.activeGroup = { id, entry: null }
  }

  endGroup(id: Id): void {
    if (this.activeGroup !== null && this.activeGroup.id === id) {
      this.activeGroup = null
    }
  }

  closeGroup(): void {
    this.activeGroup = null
  }

  undo(): HistoryEntry | undefined {
    this.activeGroup = null
    const entry = this.undoEntries.pop()
    if (entry === undefined) {
      return undefined
    }
    this.redoEntries.push(entry)
    return entry
  }

  redo(): HistoryEntry | undefined {
    this.activeGroup = null
    const entry = this.redoEntries.pop()
    if (entry === undefined) {
      return undefined
    }
    this.undoEntries.push(entry)
    return entry
  }

  clear(): void {
    this.undoEntries.length = 0
    this.redoEntries.length = 0
    this.activeGroup = null
  }
}
