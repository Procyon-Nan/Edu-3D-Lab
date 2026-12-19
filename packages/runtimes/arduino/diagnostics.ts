import type { Diagnostic, Id } from '@edu/contracts'

export type ArduinoDiagnosticSeverity = 'error' | 'warning' | 'note'
export type ArduinoDiagnosticCategory = 'sketch' | 'library' | 'compile' | 'link' | 'runtime'

export interface ArduinoDiagnostic {
  readonly severity: ArduinoDiagnosticSeverity
  readonly category: ArduinoDiagnosticCategory
  readonly message: string
  readonly file?: string
  readonly line?: number
  readonly column?: number
  readonly library?: string
}

export interface ArduinoDiagnosticInput {
  readonly severity: ArduinoDiagnosticSeverity
  readonly category: ArduinoDiagnosticCategory
  readonly message: string
  readonly file?: string
  readonly line?: number
  readonly column?: number
  readonly library?: string
}

export function createDiagnostic(input: ArduinoDiagnosticInput): ArduinoDiagnostic {
  return {
    severity: input.severity,
    category: input.category,
    message: input.message,
    ...(input.file !== undefined ? { file: input.file } : {}),
    ...(input.line !== undefined ? { line: input.line } : {}),
    ...(input.column !== undefined ? { column: input.column } : {}),
    ...(input.library !== undefined ? { library: input.library } : {}),
  }
}

export function isProgramDiagnostic(value: unknown): value is Diagnostic {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.domain === 'string' &&
    typeof candidate.message === 'string'
  )
}

export function formatArduinoDiagnostic(diagnostic: ArduinoDiagnostic): string {
  const location = formatLocation(diagnostic)
  return location.length > 0
    ? `${location}: ${diagnostic.severity}: ${diagnostic.message}`
    : `${diagnostic.severity}: ${diagnostic.message}`
}

function formatLocation(diagnostic: ArduinoDiagnostic): string {
  if (diagnostic.file !== undefined) {
    const line = diagnostic.line !== undefined ? `:${diagnostic.line}` : ''
    const column = diagnostic.column !== undefined ? `:${diagnostic.column}` : ''
    return `${diagnostic.file}${line}${column}`
  }
  if (diagnostic.library !== undefined) {
    return `library ${diagnostic.library}`
  }
  return ''
}

export function hasErrorDiagnostics(diagnostics: readonly ArduinoDiagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error')
}

export function toProgramDiagnostic(
  boardId: Id,
  diagnostics: readonly ArduinoDiagnostic[],
  editSeq?: number,
): Diagnostic {
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error')
  const selected = errors.length > 0 ? errors : diagnostics
  const message = selected.map(formatArduinoDiagnostic).join('\n')
  const located = selected.find((diagnostic) => diagnostic.file !== undefined)
  const source = editSeq !== undefined && located !== undefined
    ? {
        editSeq,
        file: located.file!,
        ...(located.line !== undefined ? { line: located.line } : {}),
      }
    : undefined
  return {
    id: `arduino:${boardId}:${fnv1a(message)}`,
    domain: 'program',
    message,
    target: { deviceId: boardId, partPath: [] },
    ...(source !== undefined ? { source } : {}),
  }
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}
