import type { Diagnostic, Id, Target } from '@edu/contracts'

export class SimulationDiagnosticError extends Error {
  readonly diagnostic: Diagnostic

  constructor(diagnostic: Diagnostic) {
    super(diagnostic.message)
    this.name = 'SimulationDiagnosticError'
    this.diagnostic = diagnostic
  }
}

export function isDiagnosticLike(value: unknown): value is Diagnostic {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.message === 'string' &&
    (candidate.domain === 'program' ||
      candidate.domain === 'circuit' ||
      candidate.domain === 'physics' ||
      candidate.domain === 'scheduler')
  )
}

export function diagnosticFromUnknown(
  error: unknown,
  options: {
    domain: Diagnostic['domain']
    id: Id
    message?: string
    target?: Target
  },
): Diagnostic {
  if (isDiagnosticLike(error)) {
    return {
      id: error.id,
      domain: error.domain,
      message: error.message,
      ...(error.target !== undefined ? { target: copyTarget(error.target) } : {}),
      ...(error.source !== undefined
        ? {
            source: {
              editSeq: error.source.editSeq,
              ...(error.source.file !== undefined ? { file: error.source.file } : {}),
              ...(error.source.line !== undefined ? { line: error.source.line } : {}),
              ...(error.source.blockId !== undefined ? { blockId: error.source.blockId } : {}),
            },
          }
        : {}),
    }
  }
  let message = options.message
  if (message === undefined) {
    if (error instanceof Error) message = error.message
    else message = String(error)
  }
  const diagnostic: Diagnostic = {
    id: options.id,
    domain: options.domain,
    message,
  }
  if (options.target !== undefined) {
    diagnostic.target = copyTarget(options.target)
  }
  return diagnostic
}

export function copyTarget(target: Target): Target {
  if (target.portId === undefined) {
    return { deviceId: target.deviceId, partPath: [...target.partPath] }
  }
  return { deviceId: target.deviceId, partPath: [...target.partPath], portId: target.portId }
}
