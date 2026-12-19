import type { TextProgram } from '@edu/contracts'
import { createDiagnostic, type ArduinoDiagnostic } from './diagnostics'

export interface SketchInclude {
  readonly file: string
  readonly line: number
  readonly header: string
  readonly quoted: boolean
}

export interface SketchSource {
  readonly virtualPath: string
  readonly originalPath: string
  readonly language: 'c' | 'c++'
}

export interface PreprocessedSketch {
  readonly entry: string
  readonly entryDir: string
  readonly files: Readonly<Record<string, string>>
  readonly combined: { readonly virtualPath: string; readonly content: string } | null
  readonly sources: readonly SketchSource[]
  readonly includes: readonly SketchInclude[]
  readonly includeDirs: readonly string[]
  readonly diagnostics: readonly ArduinoDiagnostic[]
}

interface InoFile {
  readonly path: string
  readonly content: string
  readonly startOffset: number
}

const C_EXTENSIONS = new Set(['.c'])
const CPP_EXTENSIONS = new Set(['.cc', '.cpp', '.cxx'])

export function preprocessSketch(program: TextProgram, userRoot: string): PreprocessedSketch {
  const validation = normalizeSketchFiles(program)
  if (validation.diagnostics.length > 0) {
    return {
      entry: validation.entry,
      entryDir: dirname(validation.entry),
      files: validation.files,
      combined: null,
      sources: [],
      includes: [],
      includeDirs: [],
      diagnostics: validation.diagnostics,
    }
  }
  const { entry, files } = validation
  const entryDir = dirname(entry)
  const entryExtension = extension(entry)
  const diagnostics: ArduinoDiagnostic[] = []

  if (entryExtension !== '.ino' && !CPP_EXTENSIONS.has(entryExtension) && !C_EXTENSIONS.has(entryExtension)) {
    diagnostics.push(createDiagnostic({
      severity: 'error',
      category: 'sketch',
      message: `入口文件 ${entry} 必须是 .ino、.c 或 .cpp 文件`,
      file: entry,
      line: 1,
    }))
  }

  const includes = scanIncludes(files)
  const includeDirs = [userRoot]
  if (entryDir.length > 0) {
    includeDirs.push(`${userRoot}/${entryDir}`)
  }

  const sources: SketchSource[] = []
  let combined: { virtualPath: string; content: string } | null = null

  if (entryExtension === '.ino') {
    const inoFiles = collectInoFiles(files, entry, entryDir)
    const combinedPath = uniqueCombinedPath(files, entryDir)
    const virtualPath = `${userRoot}/${combinedPath}`
    const combinedContent = buildCombinedSketch(inoFiles, userRoot)
    combined = { virtualPath, content: combinedContent.content }
    diagnostics.push(...combinedContent.diagnostics)
  }

  const sourceEntries = Object.entries(files)
    .filter(([path]) => {
      const ext = extension(path)
      return C_EXTENSIONS.has(ext) || CPP_EXTENSIONS.has(ext)
    })
    .sort(([left], [right]) => comparePaths(left, right))

  for (const [path] of sourceEntries) {
    sources.push({
      virtualPath: `${userRoot}/${path}`,
      originalPath: path,
      language: C_EXTENSIONS.has(extension(path)) ? 'c' : 'c++',
    })
  }

  return {
    entry,
    entryDir,
    files,
    combined,
    sources,
    includes,
    includeDirs,
    diagnostics,
  }
}

function normalizeSketchFiles(program: TextProgram): {
  entry: string
  files: Record<string, string>
  diagnostics: ArduinoDiagnostic[]
} {
  const diagnostics: ArduinoDiagnostic[] = []
  const files: Record<string, string> = {}
  const entry = normalizeRelativePath(program.entry)

  if (entry === null) {
    diagnostics.push(createDiagnostic({
      severity: 'error',
      category: 'sketch',
      message: `入口路径 ${JSON.stringify(program.entry)} 必须是项目内的相对路径`,
    }))
  }

  for (const [rawPath, content] of Object.entries(program.files)) {
    const path = normalizeRelativePath(rawPath)
    if (path === null) {
      diagnostics.push(createDiagnostic({
        severity: 'error',
        category: 'sketch',
        message: `文件路径 ${JSON.stringify(rawPath)} 必须是项目内的相对路径`,
      }))
      continue
    }
    if (files[path] !== undefined) {
      diagnostics.push(createDiagnostic({
        severity: 'error',
        category: 'sketch',
        message: `文件路径 ${path} 在正规化后重复`,
        file: path,
      }))
      continue
    }
    files[path] = content
  }

  if (entry !== null && files[entry] === undefined) {
    diagnostics.push(createDiagnostic({
      severity: 'error',
      category: 'sketch',
      message: `入口文件 ${entry} 不存在于程序文件中`,
      file: entry,
    }))
  }

  if (Object.keys(files).length === 0) {
    diagnostics.push(createDiagnostic({
      severity: 'error',
      category: 'sketch',
      message: 'Arduino 程序没有源文件',
    }))
  }

  return { entry: entry ?? program.entry, files, diagnostics }
}

function normalizeRelativePath(rawPath: string): string | null {
  if (rawPath.length === 0) {
    return null
  }
  const unified = rawPath.replaceAll('\\', '/')
  if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) {
    return null
  }
  const segments = unified.split('/')
  const normalized: string[] = []
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      return null
    }
    normalized.push(segment)
  }
  return normalized.join('/')
}

function dirname(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? '' : path.slice(0, slash)
}

function extension(path: string): string {
  const slash = path.lastIndexOf('/')
  const name = slash < 0 ? path : path.slice(slash + 1)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot).toLowerCase()
}

function collectInoFiles(
  files: Readonly<Record<string, string>>,
  entry: string,
  entryDir: string,
): InoFile[] {
  const names = Object.keys(files)
    .filter((path) => dirname(path) === entryDir && extension(path) === '.ino')
  const others = names.filter((path) => path !== entry).sort(comparePaths)
  const ordered = [entry, ...others]
  const result: InoFile[] = []
  let offset = 0
  for (const path of ordered) {
    const content = files[path]
    if (content === undefined) {
      continue
    }
    result.push({ path, content, startOffset: offset })
    offset += content.length + 1
  }
  return result
}

function uniqueCombinedPath(files: Readonly<Record<string, string>>, entryDir: string): string {
  let name = '__arduino_sketch__.cpp'
  for (;;) {
    const candidate = entryDir.length > 0 ? `${entryDir}/${name}` : name
    if (files[candidate] === undefined) {
      return candidate
    }
    name = `_${name}`
  }
}

function buildCombinedSketch(
  inoFiles: readonly InoFile[],
  userRoot: string,
): { content: string; diagnostics: ArduinoDiagnostic[] } {
  const diagnostics: ArduinoDiagnostic[] = []
  if (inoFiles.length === 0) {
    diagnostics.push(createDiagnostic({
      severity: 'error',
      category: 'sketch',
      message: '找不到主草图 .ino 文件',
    }))
    return { content: '#include <Arduino.h>\n', diagnostics }
  }
  const combinedRaw = inoFiles.map((file) => file.content).join('\n')
  const analysis = analyzeFunctions(combinedRaw, inoFiles)

  const parts: string[] = ['#include <Arduino.h>']
  for (const file of inoFiles) {
    const virtualPath = `${userRoot}/${file.path}`
    parts.push(`#line 1 "${virtualPath}"`)
    if (analysis.insertionFile === file.path) {
      const before = file.content.slice(0, analysis.insertionOffset)
      const restoredLine = countLines(before) + 1
      parts.push(before)
      if (analysis.prototypes.length > 0) {
        parts.push(analysis.prototypes.join('\n'))
      }
      parts.push(`#line ${restoredLine} "${virtualPath}"`)
      parts.push(file.content.slice(analysis.insertionOffset))
    } else {
      parts.push(file.content)
    }
  }
  return { content: `${parts.join('\n')}\n`, diagnostics }
}

interface FunctionAnalysis {
  readonly prototypes: readonly string[]
  readonly insertionFile: string | null
  readonly insertionOffset: number
}

function analyzeFunctions(combinedRaw: string, inoFiles: readonly InoFile[]): FunctionAnalysis {
  const masked = maskSource(combinedRaw)
  const prototypes: string[] = []
  const seen = new Set<string>()
  let insertionGlobalOffset: number | null = null
  let depth = 0
  let segmentStart = 0
  let index = 0

  while (index < masked.length) {
    const char = masked[index]
    if (char === '{') {
      if (depth === 0) {
        const candidate = extractFunctionCandidate(masked, segmentStart, index)
        if (candidate !== null) {
          if (insertionGlobalOffset === null) {
            insertionGlobalOffset = candidate.startOffset
          }
          if (!seen.has(candidate.prototype)) {
            seen.add(candidate.prototype)
            prototypes.push(candidate.prototype)
          }
        }
      }
      depth += 1
      index += 1
      continue
    }
    if (char === '}') {
      if (depth > 0) {
        depth -= 1
      }
      if (depth === 0) {
        segmentStart = index + 1
      }
      index += 1
      continue
    }
    if (char === ';' && depth === 0) {
      segmentStart = index + 1
    }
    index += 1
  }

  if (insertionGlobalOffset === null) {
    return { prototypes, insertionFile: null, insertionOffset: 0 }
  }
  let insertionFile: string | null = null
  let insertionOffset = 0
  for (const file of inoFiles) {
    const fileEnd = file.startOffset + file.content.length
    if (insertionGlobalOffset >= file.startOffset && insertionGlobalOffset <= fileEnd) {
      insertionFile = file.path
      insertionOffset = Math.min(
        insertionGlobalOffset - file.startOffset,
        file.content.length,
      )
      break
    }
  }
  return { prototypes, insertionFile, insertionOffset }
}

function extractFunctionCandidate(
  masked: string,
  segmentStart: number,
  braceIndex: number,
): { prototype: string; startOffset: number } | null {
  const rawSegment = masked.slice(segmentStart, braceIndex)
  const trimmedEnd = rawSegment.trimEnd()
  if (!trimmedEnd.endsWith(')')) {
    return null
  }
  if (trimmedEnd.trim().length === 0) {
    return null
  }
  const leading = rawSegment.length - rawSegment.trimStart().length
  const closeParen = rawSegment.lastIndexOf(')')
  let parenDepth = 0
  let openParen = -1
  for (let cursor = closeParen; cursor >= 0; cursor -= 1) {
    const char = rawSegment[cursor]
    if (char === ')') {
      parenDepth += 1
    } else if (char === '(') {
      parenDepth -= 1
      if (parenDepth === 0) {
        openParen = cursor
        break
      }
    }
  }
  if (openParen < 0) {
    return null
  }
  const prefix = rawSegment.slice(0, openParen).trim()
  if (prefix.length === 0) {
    return null
  }
  const nameMatch = /([A-Za-z_]\w*)$/.exec(prefix)
  if (nameMatch === null) {
    return null
  }
  const name = nameMatch[1]!
  if (isReservedName(name)) {
    return null
  }
  const returnPart = prefix.slice(0, nameMatch.index).trim()
  if (returnPart.length === 0) {
    return null
  }
  if (containsDisallowedKeyword(returnPart) || returnPart.includes('=') || returnPart.includes('[')) {
    return null
  }
  if (/\boperator\s*$/.test(prefix.slice(0, nameMatch.index))) {
    return null
  }
  const parameterText = stripDefaultArguments(rawSegment.slice(openParen + 1, closeParen))
  const normalizedPrefix = normalizeWhitespace(`${returnPart} ${name}`)
  const normalizedParams = normalizeWhitespace(parameterText)
  const prototype = `${normalizedPrefix}(${normalizedParams});`
  const startOffset = segmentStart + leading
  return { prototype, startOffset }
}

const RESERVED_NAMES = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'else', 'do', 'return', 'sizeof',
  'alignof', 'decltype', 'static_assert', 'namespace', 'class', 'struct',
  'union', 'enum', 'typedef', 'using', 'template', 'operator', 'new', 'delete',
])

function isReservedName(name: string): boolean {
  return RESERVED_NAMES.has(name)
}

function containsDisallowedKeyword(text: string): boolean {
  return /\b(if|for|while|switch|catch|class|struct|union|enum|namespace|typedef|using|template|extern|return|new|delete)\b/.test(text)
}

function stripDefaultArguments(parameters: string): string {
  let result = ''
  let depth = 0
  let skipping = false
  for (let index = 0; index < parameters.length; index += 1) {
    const char = parameters[index]!
    if (skipping) {
      if (depth === 0 && char === ',') {
        skipping = false
        result += char
      } else if (char === '(' || char === '[' || char === '{') {
        depth += 1
      } else if (char === ')' || char === ']' || char === '}') {
        depth = Math.max(0, depth - 1)
      }
      continue
    }
    if (depth === 0 && char === '=') {
      skipping = true
      continue
    }
    if (char === '(' || char === '[' || char === '{') {
      depth += 1
    } else if (char === ')' || char === ']' || char === '}') {
      depth = Math.max(0, depth - 1)
    }
    result += char
  }
  return result
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function maskSource(source: string): string {
  const chars = new Array<string>(source.length)
  let index = 0
  while (index < source.length) {
    const char = source[index]!
    const next = source[index + 1]
    if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') {
        chars[index] = ' '
        index += 1
      }
      continue
    }
    if (char === '/' && next === '*') {
      chars[index] = ' '
      chars[index + 1] = ' '
      index += 2
      while (index < source.length) {
        if (source[index] === '*' && source[index + 1] === '/') {
          chars[index] = ' '
          chars[index + 1] = ' '
          index += 2
          break
        }
        chars[index] = source[index] === '\n' ? '\n' : ' '
        index += 1
      }
      continue
    }
    if (char === '"' || char === "'") {
      const quote = char
      chars[index] = ' '
      index += 1
      while (index < source.length) {
        const current = source[index]!
        if (current === '\n') {
          chars[index] = '\n'
          index += 1
          break
        }
        if (current === '\\') {
          chars[index] = ' '
          if (index + 1 < source.length) {
            chars[index + 1] = source[index + 1] === '\n' ? '\n' : ' '
            index += 2
            continue
          }
          index += 1
          continue
        }
        chars[index] = ' '
        index += 1
        if (current === quote) {
          break
        }
      }
      continue
    }
    chars[index] = char
    index += 1
  }
  let masked = chars.join('')
  const lines = masked.split('\n')
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    if (/^\s*#/.test(lines[lineIndex]!)) {
      lines[lineIndex] = ' '.repeat(lines[lineIndex]!.length)
    }
  }
  masked = lines.join('\n')
  return masked
}

function scanIncludes(files: Readonly<Record<string, string>>): SketchInclude[] {
  const includes: SketchInclude[] = []
  const names = Object.keys(files).sort((left, right) => left.localeCompare(right))
  for (const path of names) {
    const content = files[path]!
    const lines = content.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      const match = /^\s*#\s*include\s*([<"])([^>"]+)[>"]/.exec(lines[index]!)
      if (match === null) {
        continue
      }
      includes.push({
        file: path,
        line: index + 1,
        header: match[2]!,
        quoted: match[1] === '"',
      })
    }
  }
  return includes
}

function comparePaths(left: string, right: string): number {
  if (left < right) {
    return -1
  }
  if (left > right) {
    return 1
  }
  return 0
}

function countLines(text: string): number {
  let count = 0
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') {
      count += 1
    }
  }
  return count
}
