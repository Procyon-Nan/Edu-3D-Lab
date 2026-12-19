import {
  RUN_STATES,
  parseEditCommand,
  parseEffectivePolicy,
  type ChangeSet,
  type DeviceDefinition,
  type EditCommand,
  type EffectivePolicy,
  type ExperimentDesign,
  type Id,
  type RunState,
} from '@edu/contracts'
import {
  applyCommands,
  copyChangeSet,
  toChangeSet,
  type ChangeBuilder,
  type CommandEnvironment,
} from './commands'
import { definitionRefKey } from './commands/shared'
import { EngineError } from './errors'
import { History, type HistoryEntry } from './history'
import { createScene, type Scene } from './scene'
import { cloneDesign } from './serialization'
import type { Dispose, EditContext } from './types'

export interface Engine {
  readonly editSeq: number
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly policy: EffectivePolicy
  readonly runState: RunState
  snapshot(): ExperimentDesign
  dispatch(command: EditCommand, context: EditContext): ChangeSet
  dispatchBatch(commands: readonly EditCommand[], context: EditContext): ChangeSet
  beginGroup(id: Id): void
  endGroup(id: Id): void
  undo(): ChangeSet
  redo(): ChangeSet
  setRunState(state: RunState): void
  updatePolicy(policy: EffectivePolicy): void
  subscribe(listener: (change: ChangeSet) => void): Dispose
  dispose(): void
}

function buildEnvironment(definitions: DeviceDefinition[]): CommandEnvironment {
  const catalog = [...definitions]
  const definitionIndex = new Map<string, DeviceDefinition>()
  for (const definition of catalog) {
    const key = definitionRefKey(definition.ref)
    if (definitionIndex.has(key)) {
      throw new EngineError(
        'INVALID_COMMAND',
        `设备定义 ${definition.ref.assetId}@${definition.ref.version} 重复`,
      )
    }
    definitionIndex.set(key, definition)
  }
  return { definitions: catalog, definitionIndex }
}

function normalizeContext(context: EditContext): EditContext {
  if (context.source === 'user') {
    return { source: 'user' }
  }
  if (
    context.source === 'agent' &&
    typeof context.turnId === 'string' &&
    typeof context.callId === 'string'
  ) {
    return {
      source: 'agent',
      turnId: context.turnId,
      callId: context.callId,
    }
  }
  throw new EngineError('INVALID_COMMAND', '编辑上下文无效')
}

function isRunStateEditable(state: RunState): boolean {
  return state === 'idle' || state === 'ready' || state === 'stopped' || state === 'failed'
}

class EngineSession implements Engine {
  private current: Scene
  private readonly environment: CommandEnvironment
  private readonly history = new History()
  private readonly listeners = new Set<(change: ChangeSet) => void>()
  private seq = 0
  private runStateValue: RunState = 'idle'
  private policyValue: EffectivePolicy
  private disposed = false

  constructor(
    current: Scene,
    environment: CommandEnvironment,
    policy: EffectivePolicy,
  ) {
    this.current = current
    this.environment = environment
    this.policyValue = policy
  }

  get editSeq(): number {
    return this.seq
  }

  get canUndo(): boolean {
    if (!this.editingAvailable()) {
      return false
    }
    const entry = this.history.peekUndo()
    return entry !== undefined && this.entryAllowed(entry)
  }

  get canRedo(): boolean {
    if (!this.editingAvailable()) {
      return false
    }
    const entry = this.history.peekRedo()
    return entry !== undefined && this.entryAllowed(entry)
  }

  get policy(): EffectivePolicy {
    return parseEffectivePolicy(this.policyValue)
  }

  get runState(): RunState {
    return this.runStateValue
  }

  snapshot(): ExperimentDesign {
    this.assertNotDisposed()
    return cloneDesign(this.current.design)
  }

  dispatch(command: EditCommand, context: EditContext): ChangeSet {
    this.assertCanEdit()
    const parsed = parseEditCommand(command)
    const normalized = normalizeContext(context)
    this.assertCommandPermitted(parsed, normalized)
    const draft = cloneDesign(this.current.design)
    const change = applyCommands(draft, [parsed], this.environment)
    return this.commit([parsed], normalized, draft, change)
  }

  dispatchBatch(commands: readonly EditCommand[], context: EditContext): ChangeSet {
    this.assertCanEdit()
    if (commands.length === 0) {
      throw new EngineError('INVALID_COMMAND', '批量命令列表不能为空')
    }
    const normalized = normalizeContext(context)
    const parsed = commands.map((command) => parseEditCommand(command))
    for (const command of parsed) {
      this.assertCommandPermitted(command, normalized)
    }
    const draft = cloneDesign(this.current.design)
    const change = applyCommands(draft, parsed, this.environment)
    return this.commit(parsed, normalized, draft, change)
  }

  beginGroup(id: Id): void {
    this.assertNotDisposed()
    if (typeof id !== 'string' || id.length === 0) {
      throw new EngineError('INVALID_COMMAND', '历史组 ID 不能为空')
    }
    this.history.beginGroup(id)
  }

  endGroup(id: Id): void {
    if (this.disposed) {
      return
    }
    this.history.endGroup(id)
  }

  undo(): ChangeSet {
    this.assertCanEdit()
    const entry = this.history.peekUndo()
    if (entry === undefined) {
      throw new EngineError('NOTHING_TO_UNDO', '没有可撤销的编辑')
    }
    this.assertEntryAllowed(entry)
    const undone = this.history.undo()
    if (undone === undefined) {
      throw new EngineError('NOTHING_TO_UNDO', '没有可撤销的编辑')
    }
    this.current = undone.before
    this.seq += 1
    const changeSet = toChangeSet(undone.change, this.seq)
    this.emit(changeSet)
    return changeSet
  }

  redo(): ChangeSet {
    this.assertCanEdit()
    const entry = this.history.peekRedo()
    if (entry === undefined) {
      throw new EngineError('NOTHING_TO_REDO', '没有可重做的编辑')
    }
    this.assertEntryAllowed(entry)
    const redone = this.history.redo()
    if (redone === undefined) {
      throw new EngineError('NOTHING_TO_REDO', '没有可重做的编辑')
    }
    this.current = redone.after
    this.seq += 1
    const changeSet = toChangeSet(redone.change, this.seq)
    this.emit(changeSet)
    return changeSet
  }

  setRunState(state: RunState): void {
    this.assertNotDisposed()
    if (!(RUN_STATES as readonly string[]).includes(state)) {
      throw new EngineError('INVALID_COMMAND', `未知的运行状态: ${String(state)}`)
    }
    this.runStateValue = state
  }

  updatePolicy(policy: EffectivePolicy): void {
    this.assertNotDisposed()
    const next = parseEffectivePolicy(policy)
    this.policyValue = next
    if (next.readOnly) {
      this.history.closeGroup()
    }
  }

  subscribe(listener: (change: ChangeSet) => void): Dispose {
    this.assertNotDisposed()
    this.listeners.add(listener)
    let active = true
    return () => {
      if (!active) {
        return
      }
      active = false
      this.listeners.delete(listener)
    }
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.listeners.clear()
    this.history.clear()
  }

  private commit(
    commands: EditCommand[],
    context: EditContext,
    draft: ExperimentDesign,
    change: ChangeBuilder,
  ): ChangeSet {
    const after = createScene(draft, this.environment.definitions)
    this.history.record({
      before: this.current,
      after,
      change,
      commands,
      context,
    })
    this.current = after
    this.seq += 1
    const changeSet = toChangeSet(change, this.seq)
    this.emit(changeSet)
    return changeSet
  }

  private emit(change: ChangeSet): void {
    for (const listener of [...this.listeners]) {
      if (!this.listeners.has(listener)) {
        continue
      }
      listener(copyChangeSet(change))
    }
  }

  private editingAvailable(): boolean {
    return (
      !this.disposed &&
      !this.policyValue.readOnly &&
      isRunStateEditable(this.runStateValue)
    )
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new EngineError('DISPOSED', '编辑会话已释放')
    }
  }

  private assertCanEdit(): void {
    this.assertNotDisposed()
    if (this.policyValue.readOnly) {
      throw new EngineError('READ_ONLY', '项目处于只读状态，不能修改设计或编辑历史')
    }
    if (!isRunStateEditable(this.runStateValue)) {
      throw new EngineError(
        'RUN_STATE',
        `仿真状态为 "${this.runStateValue}"，停止仿真后才能编辑或重放历史`,
      )
    }
  }

  private commandPolicyError(command: EditCommand): EngineError | null {
    const assignment = this.policyValue.assignment
    if (assignment === undefined) {
      return null
    }
    if (command.kind === 'program.write' || command.kind === 'program.select') {
      if (
        assignment.language !== 'free' &&
        command.language !== assignment.language
      ) {
        return new EngineError(
          'LANGUAGE_LOCKED',
          `作业指定编程方式为 "${assignment.language}"，不能使用 "${command.language}"`,
        )
      }
      return null
    }
    if (assignment.lockHardware) {
      return new EngineError(
        'HARDWARE_LOCKED',
        `作业已锁定硬件和场景，命令 "${command.kind}" 不被允许`,
      )
    }
    return null
  }

  private contextPolicyError(context: EditContext): EngineError | null {
    const assignment = this.policyValue.assignment
    if (
      context.source === 'agent' &&
      assignment !== undefined &&
      assignment.assistantMode !== 'full'
    ) {
      return new EngineError(
        'ASSISTANT_FORBIDDEN',
        `作业助手权限为 "${assignment.assistantMode}"，不允许代理写入`,
      )
    }
    return null
  }

  private assertCommandPermitted(
    command: EditCommand,
    context: EditContext,
  ): void {
    const contextError = this.contextPolicyError(context)
    if (contextError !== null) {
      throw contextError
    }
    const commandError = this.commandPolicyError(command)
    if (commandError !== null) {
      throw commandError
    }
  }

  private entryAllowed(entry: HistoryEntry): boolean {
    return entry.commands.every(
      (command) => this.commandPolicyError(command) === null,
    )
  }

  private assertEntryAllowed(entry: HistoryEntry): void {
    for (const command of entry.commands) {
      const error = this.commandPolicyError(command)
      if (error !== null) {
        throw error
      }
    }
  }
}

export function createEngine(
  design: ExperimentDesign,
  definitions: DeviceDefinition[],
  policy: EffectivePolicy,
): Engine {
  const environment = buildEnvironment(definitions)
  const scene = createScene(design, environment.definitions)
  const validatedPolicy = parseEffectivePolicy(policy)
  return new EngineSession(scene, environment, validatedPolicy)
}
