import type { Diagnostic, ExperimentDesign } from '@edu/contracts'
import type { BoardInfo } from '../board/discover'
import type { LocalIssue } from './dependencies'

export interface DiagnosticRecord {
  diagnostic: Diagnostic
  time: number
  design: ExperimentDesign
  staleAtOpen: boolean | null
}

export interface DiagnosticRequest {
  nonce: number
  diagnostic: Diagnostic
  stale: boolean
  location: string | null
}

export type EditorIssueSeverity = 'error' | 'warning' | 'info'

export interface EditorIssue {
  id: string
  file: string
  line: number
  severity: EditorIssueSeverity
  message: string
  source: 'runtime' | 'local'
}

export function diagnosticLocation(diagnostic: Diagnostic): string | null {
  const source = diagnostic.source
  if (!source) return null
  if (source.file !== undefined) {
    return source.line !== undefined ? `${source.file}:${source.line}` : source.file
  }
  if (source.blockId !== undefined) return `积木块 ${source.blockId}`
  return null
}

export function isDiagnosticRecordStale(
  record: DiagnosticRecord,
  design: ExperimentDesign,
): boolean {
  if (record.staleAtOpen === true) return true
  return record.diagnostic.source !== undefined && record.design !== design
}

export function computeEditorIssues(
  records: readonly DiagnosticRecord[],
  design: ExperimentDesign,
  board: BoardInfo | null,
  activeFile: string | null,
  localIssues: readonly LocalIssue[],
): EditorIssue[] {
  if (activeFile === null || board === null) return []
  const issues: EditorIssue[] = []
  for (const issue of localIssues) {
    issues.push({
      id: `local:${issue.line}:${issue.message}`,
      file: activeFile,
      line: issue.line,
      severity: issue.severity,
      message: issue.message,
      source: 'local',
    })
  }
  for (const record of records) {
    const diagnostic = record.diagnostic
    if (isDiagnosticRecordStale(record, design)) continue
    const source = diagnostic.source
    if (!source || source.file !== activeFile) continue
    if (diagnostic.target && diagnostic.target.deviceId !== board.deviceId) continue
    issues.push({
      id: `runtime:${diagnostic.id}`,
      file: activeFile,
      line: source.line ?? 1,
      severity: 'error',
      message: diagnostic.message,
      source: 'runtime',
    })
  }
  return issues.sort((a, b) => a.line - b.line || a.message.localeCompare(b.message))
}

export function issueCounts(
  issues: readonly EditorIssue[],
): { errors: number; warnings: number } {
  let errors = 0
  let warnings = 0
  for (const issue of issues) {
    if (issue.severity === 'error') errors += 1
    else if (issue.severity === 'warning') warnings += 1
  }
  return { errors, warnings }
}
