export const EDITOR_URL = new URL(
  '../../vendor/microblocks-editor/editor.html',
  import.meta.url,
).href

export const EDITOR_CHANNEL = 'edu-microblocks'

export type EditorTheme = 'light' | 'dark'

export interface ProjectTextError {
  readonly message: string
  readonly line?: number
}

export interface ProjectValidationResult {
  readonly ok: boolean
  readonly hasUserCode: boolean
  readonly code: string
  readonly errors: readonly ProjectTextError[]
}

export type EditorCommand = 'import' | 'export' | 'new' | 'restore'
