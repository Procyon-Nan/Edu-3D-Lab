export type EngineErrorCode =
  | 'DISPOSED'
  | 'READ_ONLY'
  | 'RUN_STATE'
  | 'HARDWARE_LOCKED'
  | 'LANGUAGE_LOCKED'
  | 'ASSISTANT_FORBIDDEN'
  | 'INVALID_COMMAND'
  | 'TARGET_NOT_FOUND'
  | 'DUPLICATE_ID'
  | 'NOTHING_TO_UNDO'
  | 'NOTHING_TO_REDO'

export class EngineError extends Error {
  readonly code: EngineErrorCode

  constructor(code: EngineErrorCode, message: string) {
    super(message)
    this.name = 'EngineError'
    this.code = code
  }
}
