import type {
  CourseStep,
  Diagnostic,
  ExperimentDesign,
  Id,
  ProductId,
  Reading,
  RunAck,
  RunAction,
  RunState,
  Sample,
  Target,
} from '@edu/contracts'
import type { SaveStatus, ThemeName } from '@edu/ui'
import type { DiagnosticOpenEvent, Dispose } from './host'
import type { ProductModule, ToolDescriptor, ToolSlot, WorkbenchContext } from './registry'
import type { SceneTreeNode } from './tree'

export type { SceneTreeNode }

export interface ConsoleLogEntry {
  kind: 'log'
  boardId: Id
  time: number
  text: string
}

export interface DiagnosticEntry {
  kind: 'diagnostic'
  diagnostic: Diagnostic
  time: number
}

export interface RegisteredTool {
  id: string
  title: string
  slot: ToolSlot
  descriptor: ToolDescriptor
  productId: ProductId | null
}

export interface TimeRange {
  start: number
  end: number
}

export interface ToastMessage {
  message: string
  tone: 'info' | 'error'
}

export interface WorkbenchState {
  design: ExperimentDesign
  editSeq: number
  tree: SceneTreeNode[]
  selection: Target | null
  runState: RunState
  runId: Id | null
  tick: number
  time: number
  signalTime: number
  lastRun: boolean
  lastRunTime: number
  signals: readonly Reading[]
  channelIds: Id[]
  channelUnits: Readonly<Record<Id, string>>
  selectedChannels: Id[]
  coverage: TimeRange | null
  dataVersion: number
  logs: ConsoleLogEntry[]
  diagnostics: DiagnosticEntry[]
  viewError: string | null
  viewReady: boolean
  note: string
  theme: ThemeName
  saveStatus: SaveStatus
  projectStatus: 'editable' | 'submitted'
  projectTitle: string
  contextLabel: string | null
  identityName: string
  tools: RegisteredTool[]
  activeTools: Record<ToolSlot, string | null>
  guideTitle: string | null
  guideSteps: readonly CourseStep[]
  activeProductIds: ProductId[]
  toast: ToastMessage | null
}

export interface WorkbenchProps {
  instance: WorkbenchInstance
  showBack?: boolean
}

export interface WorkbenchInstance {
  readonly ctx: WorkbenchContext
  readonly state: WorkbenchState
  activate(product: ProductModule): Dispose
  deactivate(productId: ProductId): void
  setActiveTool(slot: ToolSlot, toolId: string): void
  mountTool(toolId: string, host: HTMLElement): void
  unmountTool(toolId: string, host?: HTMLElement): void
  select(target: Target | null): void
  openDiagnostic(event: DiagnosticOpenEvent): void
  control(action: RunAction): Promise<RunAck>
  undo(): void
  redo(): void
  setTheme(theme: ThemeName): void
  setViewCameraMode(mode: 'orbit' | 'pan'): void
  zoomView(factor: number): void
  setViewPreset(preset: 'top' | 'front' | 'side' | 'reset'): void
  resetView(): void
  setVisible(target: Target, visible: boolean): void
  applyGuideStep(step: CourseStep | null): void
  loadView(): Promise<void>
  exportCsv(): Promise<void>
  downloadFile(filename: string, blob: Blob): void
  getChannelSamples(channelId: Id): readonly Sample[]
  setSelectedChannels(ids: readonly Id[]): void
  saveNote(note: string): void
  notify(message: string, tone?: 'info' | 'error'): void
  dispose(): void
}
