import type { Depth, Diagnostic, Language, RunState } from '@edu/contracts'

export const RUN_STATE_LABELS: Record<RunState, string> = {
  idle: '待运行',
  preparing: '准备中',
  ready: '就绪',
  running: '运行中',
  paused: '已暂停',
  stopped: '已停止',
  failed: '运行失败',
  disposed: '已关闭',
}

export const LANGUAGE_LABELS: Record<Language, string> = {
  blocks: 'MicroBlocks',
  micropython: 'MicroPython',
  arduino: 'Arduino C++',
}

export const DEPTH_LABELS: Record<Depth, string> = {
  basic: '基础仿真',
  standard: '标准仿真',
  advanced: '进阶仿真',
}

export const DIAGNOSTIC_DOMAIN_LABELS: Record<Diagnostic['domain'], string> = {
  program: '程序',
  circuit: '电路',
  physics: '物理',
  scheduler: '调度',
}

export function isEditableRunState(state: RunState): boolean {
  return state === 'idle' || state === 'ready' || state === 'stopped'
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
