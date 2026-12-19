import type {
  AssetEntry,
  BoardProgram,
  Diagnostic,
  Id,
  Language,
  ProgramSlice,
  SliceResult,
} from '@edu/contracts'

export interface LanguageLog {
  readonly boardId: Id
  readonly runId: Id
  readonly time: number
  readonly text: string
  readonly stream: 'stdout' | 'stderr'
}

export type LanguageRequest =
  | { readonly type: 'preload'; readonly requestId: string; readonly language: Language }
  | {
      readonly type: 'prepare'
      readonly requestId: string
      readonly source: BoardProgram
      readonly editSeq: number
      readonly assets: AssetEntry[]
    }
  | { readonly type: 'start'; readonly requestId: string; readonly runId: Id }
  | { readonly type: 'slice'; readonly requestId: string; readonly slice: ProgramSlice }
  | { readonly type: 'stop'; readonly requestId: string }
  | { readonly type: 'dispose'; readonly requestId: string }

export type LanguageResponse =
  | {
      readonly type: 'response'
      readonly requestId: string
      readonly ok: true
      readonly result?: SliceResult | null
    }
  | {
      readonly type: 'response'
      readonly requestId: string
      readonly ok: false
      readonly diagnostic: Diagnostic
    }

export interface LanguageLogMessage extends LanguageLog {
  readonly type: 'log'
}

export type LanguageMessage = LanguageRequest | LanguageResponse | LanguageLogMessage

export class LanguageHostCancelledError extends Error {
  constructor(message = '程序执行 Worker 已终止') {
    super(message)
    this.name = 'LanguageHostCancelledError'
  }
}

export class LanguageRequestError extends Error {
  readonly diagnostic: Diagnostic

  constructor(diagnostic: Diagnostic) {
    super(diagnostic.message)
    this.name = 'LanguageRequestError'
    this.diagnostic = diagnostic
  }
}

export interface LanguageProgramHost {
  readonly boardId: Id
  setLogListener(listener: ((log: LanguageLog) => void) | null): void
  preload(language: Language): Promise<void>
  prepare(source: BoardProgram, editSeq: number, assets: AssetEntry[]): Promise<void>
  start(runId: Id): Promise<void>
  runSlice(slice: ProgramSlice): Promise<SliceResult | null>
  stop(): void
  dispose(): void
}
