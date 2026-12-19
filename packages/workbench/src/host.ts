import type {
  AssetRef,
  ChangeSet,
  Connection,
  CourseDraft,
  CourseStep,
  Criterion,
  DeviceDefinition,
  Diagnostic,
  EditCommand,
  EffectivePolicy,
  ExperimentDesign,
  Id,
  Interaction,
  Language,
  MeasurementWindow,
  MountSpec,
  Network,
  Pose,
  RunAck,
  RunAction,
  RunFrame,
  SimEvent,
  Sources,
  Target,
  VersionAck,
} from '@edu/contracts'
import type { SaveStatus, ThemeName } from '@edu/ui'

export type Dispose = () => void

export interface ReadonlySignal<T> {
  get(): T
  subscribe(listener: (value: T) => void): Dispose
}

export interface WorkbenchSignal<T> extends ReadonlySignal<T> {
  set(value: T): void
}

export interface UserEditContext {
  source: 'user'
}

/** Web 注入的编辑引擎端口，与 @edu/engine 的 Engine 结构兼容。 */
export interface WorkbenchEnginePort {
  snapshot(): ExperimentDesign
  dispatch(command: EditCommand, context: UserEditContext): ChangeSet
  dispatchBatch(commands: readonly EditCommand[], context: UserEditContext): ChangeSet
  undo(): ChangeSet
  redo(): ChangeSet
  subscribe(listener: (change: ChangeSet) => void): Dispose
}

export type AssemblyPreview = {
  deviceId: Id
  pose: Pose
  connection: Extract<Connection, { kind: 'joint' }>
}

export type PickHit = Target & { local: Pose; world: Pose; mount?: MountSpec }

/**
 * Web 注入的三维视图端口。
 * loadScene/applyChanges/present/pick/previewAssembly/highlight/setViewPose/
 * presentStep 沿用 packages/模块接口.md 的 Viewport；其余方法供工作台清理运行帧、
 * 场景树显隐和视口工具条使用，由 Web 适配注入的渲染器实例。
 */
export interface WorkbenchViewPort {
  loadScene(design: ExperimentDesign, definitions: DeviceDefinition[]): Promise<void>
  applyChanges(changes: ChangeSet, design: ExperimentDesign): void
  present(frame: RunFrame): void
  clearRun(): void
  pick(point: { x: number; y: number }, mode?: 'snap' | 'free'): PickHit | null
  previewAssembly(preview: AssemblyPreview | null): void
  highlight(target: Target | null): void
  getViewPose(): Pose
  setViewPose(pose: Pose): void
  presentStep(step: CourseStep): Dispose
  setVisible(target: Target, visible: boolean): void
  setCameraMode(mode: 'orbit' | 'pan'): void
  zoom(factor: number): void
  setViewPreset(preset: 'top' | 'front' | 'side' | 'reset'): void
  dispose(): void
}

/** Web 绑定当前设计快照、定义与 editSeq 的仿真端口；prepare 与版本失效由 Web 会话维护。 */
export interface WorkbenchRunPort {
  control(action: RunAction): Promise<RunAck>
  interact(input: Interaction): Promise<RunAck>
  subscribe(listener: (event: SimEvent) => void): Dispose
  topology(): Promise<Network>
  setCapture(channelIds: Id[]): Promise<void>
  readMeasurements(channelIds: Id[]): Promise<MeasurementWindow[]>
}

export interface WorkbenchTeachingPort {
  initialSource(boardId: Id, language: Language): Sources
  openExperiment(ref: AssetRef): Promise<void>
  course?: { draft: CourseDraft; chapterId: Id }
  saveCourse?: (draft: CourseDraft) => Promise<VersionAck>
  criteria?: {
    read(): readonly Criterion[]
    update(items: Criterion[]): void
  }
}

/** 项目标题、提交状态与保存状态。状态信号可用 createWorkbenchSignal 创建。 */
export interface WorkbenchProjectPort {
  readonly id: Id
  readonly title: string
  readonly context?: string
  readonly status: ReadonlySignal<'editable' | 'submitted'>
  readonly saveStatus: ReadonlySignal<SaveStatus>
}

export interface WorkbenchIdentity {
  readonly name: string
}

export interface WorkbenchGuide {
  readonly title?: string
  readonly steps: readonly CourseStep[]
}

export interface DiagnosticOpenEvent {
  diagnostic: Diagnostic
  stale: boolean
  location: string | null
}

export interface WorkbenchOptions {
  engine: WorkbenchEnginePort
  view: WorkbenchViewPort
  run: WorkbenchRunPort
  teaching: WorkbenchTeachingPort
  policy: EffectivePolicy
  definitions: readonly DeviceDefinition[]
  project: WorkbenchProjectPort
  identity: WorkbenchIdentity
  guide?: WorkbenchGuide
  theme?: ThemeName
}
