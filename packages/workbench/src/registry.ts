import type {
  AssetRef,
  ChangeSet,
  DeviceDefinition,
  EditCommand,
  EffectivePolicy,
  ExperimentDesign,
  Id,
  MeasurementWindow,
  Network,
  ProductId,
  RunState,
  Target,
} from '@edu/contracts'
import type {
  DiagnosticOpenEvent,
  Dispose,
  ReadonlySignal,
  WorkbenchProjectPort,
  WorkbenchRunPort,
  WorkbenchSignal,
  WorkbenchTeachingPort,
  WorkbenchViewPort,
} from './host'
import type { ThemeName } from '@edu/ui'

export type ToolSlot = 'library' | 'editor' | 'inspector' | 'debug' | 'guide'

export interface ToolDescriptor {
  id: string
  title: string
  slot: ToolSlot
  mount(host: HTMLElement): Dispose
}

export interface WorkbenchDefinitions {
  list(): readonly DeviceDefinition[]
  get(ref: AssetRef): DeviceDefinition | undefined
}

export interface WorkbenchLifecycle {
  readonly disposed: boolean
  onDispose(listener: () => void): Dispose
}

export interface WorkbenchThemeSignal extends WorkbenchSignal<ThemeName> {}

export interface WorkbenchContext {
  readonly project: WorkbenchProjectPort
  readonly design: {
    read(): ExperimentDesign
    subscribe(listener: (change: ChangeSet) => void): Dispose
    undo(): void
    redo(): void
    dispatch(command: EditCommand): ChangeSet
    dispatchBatch(commands: readonly EditCommand[]): ChangeSet
  }
  readonly run: Pick<WorkbenchRunPort, 'control' | 'interact' | 'subscribe'> & {
    state(): RunState
    topology(): Promise<Network>
  }
  readonly view: Pick<WorkbenchViewPort, 'pick' | 'previewAssembly' | 'highlight' | 'getViewPose' | 'presentStep'> & {
    select(target: Target | null): void
  }
  readonly tools: { register(descriptor: ToolDescriptor): Dispose }
  readonly measurements: {
    read(channelIds: Id[]): Promise<MeasurementWindow[]>
    window(channelId: Id): MeasurementWindow
    setProbes(channelIds: Id[]): Promise<void>
  }
  readonly teaching: WorkbenchTeachingPort
  readonly policy: EffectivePolicy
  readonly definitions: WorkbenchDefinitions
  readonly selection: ReadonlySignal<Target | null>
  readonly lifecycle: WorkbenchLifecycle
  readonly theme: WorkbenchThemeSignal
  readonly diagnostics: {
    subscribe(listener: (event: DiagnosticOpenEvent) => void): Dispose
  }
}

export interface ProductModule {
  id: ProductId
  title: string
  tools: string[]
  activate(ctx: WorkbenchContext): Dispose
}
