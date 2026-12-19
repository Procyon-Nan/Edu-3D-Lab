export { default as Workbench } from './shell/Workbench.vue'
export { createWorkbench } from './session'
export { parameterLabel, parameterDisplay } from './parameters'
export { createWorkbenchSignal } from './signal'
export { buildChannelCatalog, describeChannel, recommendDefaultChannels } from './debug/signal-labels'

export type {
  AssemblyPreview,
  DiagnosticOpenEvent,
  Dispose,
  PickHit,
  ReadonlySignal,
  UserEditContext,
  WorkbenchEnginePort,
  WorkbenchGuide,
  WorkbenchIdentity,
  WorkbenchOptions,
  WorkbenchProjectPort,
  WorkbenchRunPort,
  WorkbenchSignal,
  WorkbenchTeachingPort,
  WorkbenchViewPort,
} from './host'

export type {
  ProductModule,
  ToolDescriptor,
  ToolSlot,
  WorkbenchContext,
  WorkbenchDefinitions,
  WorkbenchLifecycle,
  WorkbenchThemeSignal,
} from './registry'

export type {
  ConsoleLogEntry,
  DiagnosticEntry,
  RegisteredTool,
  SceneTreeNode,
  TimeRange,
  ToastMessage,
  WorkbenchInstance,
  WorkbenchProps,
  WorkbenchState,
} from './state'
