import type { Diagnostic, Id } from '@edu/contracts'

export type FailureKind = 'python' | 'peripheral' | 'interpreter'

export interface FailureLocation {
  file?: string
  line?: number
}

export interface ParsedFailure extends FailureLocation {
  kind: FailureKind
  message: string
}

interface PythonErrorLike {
  name: 'PythonError'
  type?: string
  message: string
}

interface TracebackFrame {
  file: string
  line: number
}

function isPythonError(error: unknown): error is PythonErrorLike {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const candidate = error as { name?: unknown; message?: unknown }
  return candidate.name === 'PythonError' && typeof candidate.message === 'string'
}

export function errorSummary(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  return String(error)
}

function resolveUserFile(rawFile: string, userFiles: ReadonlySet<string>): string | null {
  if (rawFile.startsWith('/user/')) {
    const relative = rawFile.slice('/user/'.length)
    if (userFiles.has(relative)) {
      return relative
    }
  }
  if (userFiles.has(rawFile)) {
    return rawFile
  }
  return null
}

function parseTraceback(message: string): {
  frames: TracebackFrame[]
  summary: string
} {
  const lines = message.split(/\r?\n/)
  const frames: TracebackFrame[] = []
  let lastFrameLine = -1
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^\s*File "([^"]*)", line (\d+)/.exec(lines[index])
    if (match !== null) {
      frames.push({ file: match[1], line: Number(match[2]) })
      lastFrameLine = index
    }
  }
  const summary = lines
    .slice(lastFrameLine + 1)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n')
  if (summary.length > 0) {
    return { frames, summary }
  }
  return { frames, summary: message.trim() }
}

function extractJsExceptionMessage(summary: string): string | null {
  const prefix = 'JsException:'
  if (!summary.startsWith(prefix)) {
    return null
  }
  const quoted = /'([^']*)'/g
  let last: string | null = null
  for (const match of summary.matchAll(quoted)) {
    last = match[1]
  }
  return last
}

function classifyPythonFailure(
  error: PythonErrorLike,
  userFiles: ReadonlySet<string>,
): ParsedFailure {
  const { frames, summary } = parseTraceback(error.message)
  let location: FailureLocation = {}
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const file = resolveUserFile(frames[index].file, userFiles)
    if (file !== null) {
      location = { file, line: frames[index].line }
      break
    }
  }

  const jsMessage = extractJsExceptionMessage(summary)
  if (jsMessage !== null) {
    return {
      kind: 'peripheral',
      message: /^peripheral error/i.test(jsMessage) ? jsMessage : `Peripheral error: ${jsMessage}`,
      ...location,
    }
  }

  if (/peripheral error/i.test(summary)) {
    const withoutPrefix = summary.replace(/^OSError:\s*/, '')
    const message = /^peripheral error/i.test(withoutPrefix)
      ? `Peripheral error${withoutPrefix.slice('peripheral error'.length)}`
      : withoutPrefix
    return { kind: 'peripheral', message, ...location }
  }

  return {
    kind: 'python',
    message: summary.length > 0 ? summary : error.type ?? 'Python error',
    ...location,
  }
}

/**
 * 将官方解释器的 PythonError 或运行期故障归类，并定位到用户源文件。
 * 用户源文件写入解释器的 /user 虚拟目录，诊断中的 file 为 TextProgram.files 的相对路径。
 */
export function parseRuntimeFailure(
  error: unknown,
  userFiles: ReadonlySet<string>,
): ParsedFailure {
  if (isPythonError(error)) {
    return classifyPythonFailure(error, userFiles)
  }
  const detail = errorSummary(error)
  return {
    kind: 'interpreter',
    message: detail.startsWith('Interpreter failure')
      ? detail
      : `Interpreter failure: ${detail}`,
  }
}

export function createDiagnostic(
  id: Id,
  failure: ParsedFailure,
  editSeq: number,
  target?: NonNullable<Diagnostic['target']>,
): Diagnostic {
  const hasLocation = failure.file !== undefined || failure.line !== undefined
  const source = hasLocation
    ? {
        editSeq,
        ...(failure.file !== undefined ? { file: failure.file } : {}),
        ...(failure.line !== undefined ? { line: failure.line } : {}),
      }
    : undefined
  return {
    id,
    domain: 'program',
    message: failure.message,
    ...(source !== undefined ? { source } : {}),
    ...(target !== undefined ? { target } : {}),
  }
}

export function createPrepareDiagnostic(id: Id, message: string): Diagnostic {
  return { id, domain: 'program', message }
}
