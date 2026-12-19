import type {
  AssistantTarget,
  Id,
  MeasurementWindow,
  RunAck,
  RunAction,
  RunExcerpt,
  Target,
  TurnRequest,
} from '@edu/contracts'
import type { Engine } from '@edu/engine'

export type ToolMode = TurnRequest['mode']

export interface ToolSessionContext {
  sessionId: Id
  conversationId: Id
  target: AssistantTarget
  /**
   * 本轮用户选择的操作模式，由 Web 在轮次开始时更新。
   */
  mode: ToolMode
  /**
   * 当前身份以及项目、模板状态是否允许修改设计。
   */
  canEdit: boolean
}

export interface ToolRunPort {
  summary(): RunExcerpt
  control(action: RunAction): Promise<RunAck>
}

export interface ToolMeasurementPort {
  read(channelIds: Id[]): Promise<MeasurementWindow[]>
}

export interface ToolViewPort {
  highlight(target: Target): void | Promise<void>
}

export interface ToolSessionOptions {
  engine: Engine
  context: () => ToolSessionContext
  run: ToolRunPort
  measurements: ToolMeasurementPort
  view: ToolViewPort
}

export type ToolSession = ToolSessionOptions

export type ToolAccess = 'read' | 'run' | 'write'
