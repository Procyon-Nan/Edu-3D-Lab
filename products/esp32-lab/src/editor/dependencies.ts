import type { TextProgram } from '@edu/contracts'
import type { TextLanguage } from '../languages/languages'

export interface DependencyInfo {
  name: string
  kind: 'project' | 'external'
  line: number
  resolvedFile: string | null
}

export interface LocalIssue {
  line: number
  severity: 'error' | 'warning'
  message: string
}

export interface DependencyReport {
  dependencies: DependencyInfo[]
  issues: LocalIssue[]
}

const INCLUDE_PATTERN = /^\s*#\s*include\s*([<"])([^>"]+)[>"]/
const PY_IMPORT_PATTERN = /^\s*import\s+(.+?)\s*(?:#.*)?$/
const PY_FROM_PATTERN = /^\s*from\s+([.\w]+)\s+import\s+(.+?)\s*(?:#.*)?$/

function updateTripleQuoteState(line: string, current: string | null): string | null {
  let state = current
  let rest = line
  while (true) {
    if (state === null) {
      const doubleIndex = rest.indexOf('"""')
      const singleIndex = rest.indexOf("'''")
      if (doubleIndex < 0 && singleIndex < 0) return null
      if (doubleIndex >= 0 && (singleIndex < 0 || doubleIndex < singleIndex)) {
        state = '"""'
        rest = rest.slice(doubleIndex + 3)
      } else {
        state = "'''"
        rest = rest.slice(singleIndex + 3)
      }
    } else {
      const closing = rest.indexOf(state)
      if (closing < 0) return state
      rest = rest.slice(closing + state.length)
      state = null
    }
  }
}

function pythonModuleMap(program: TextProgram): Map<string, string> {
  const modules = new Map<string, string>()
  for (const fileName of Object.keys(program.files)) {
    if (!fileName.endsWith('.py')) continue
    const withoutExt = fileName.slice(0, -3)
    if (withoutExt.endsWith('/__init__')) {
      modules.set(withoutExt.slice(0, -'/__init__'.length).replace(/\//g, '.'), fileName)
    } else {
      modules.set(withoutExt.replace(/\//g, '.'), fileName)
      const base = withoutExt.split('/').pop()
      if (base && !modules.has(base)) modules.set(base, fileName)
    }
  }
  return modules
}

function analyzePython(program: TextProgram, fileName: string): DependencyReport {
  const text = program.files[fileName]
  if (text === undefined) return { dependencies: [], issues: [] }
  const modules = pythonModuleMap(program)
  const dependencies = new Map<string, DependencyInfo>()
  const issues: LocalIssue[] = []
  let triple: string | null = null

  const addDependency = (name: string, line: number, resolvedFile: string | null): void => {
    const key = `${name}:${resolvedFile ?? ''}`
    if (dependencies.has(key)) return
    dependencies.set(key, {
      name,
      kind: resolvedFile !== null ? 'project' : 'external',
      line,
      resolvedFile,
    })
  }

  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const lineNumber = index + 1
    const wasInTriple = triple !== null
    triple = updateTripleQuoteState(line, triple)
    if (wasInTriple) continue

    const importMatch = PY_IMPORT_PATTERN.exec(line)
    if (importMatch) {
      const items = (importMatch[1] ?? '').split(',')
      for (const rawItem of items) {
        const item = rawItem.trim().replace(/\s+as\s+[A-Za-z_]\w*$/, '')
        const moduleName = item.split(/\s+/)[0] ?? ''
        if (moduleName.length === 0) continue
        const top = moduleName.split('.')[0] ?? moduleName
        const resolved = modules.get(moduleName) ?? modules.get(top) ?? null
        addDependency(moduleName, lineNumber, resolved)
      }
      continue
    }

    const fromMatch = PY_FROM_PATTERN.exec(line)
    if (fromMatch) {
      const rawModule = fromMatch[1] ?? ''
      const imported = fromMatch[2] ?? ''
      if (rawModule.startsWith('.')) {
        const base = rawModule.replace(/^\.+/, '')
        if (base.length > 0) {
          const resolved = modules.get(base) ?? modules.get(base.split('.')[0] ?? base) ?? null
          addDependency(rawModule, lineNumber, resolved)
          if (resolved === null) {
            issues.push({ line: lineNumber, severity: 'error', message: `找不到本地模块 "${base}"` })
          }
        } else {
          const names = imported
            .split(',')
            .map((part) => part.trim().replace(/\s+as\s+[A-Za-z_]\w*$/, ''))
            .filter((name) => name.length > 0)
          for (const name of names) {
            const resolved = modules.get(name) ?? null
            addDependency(rawModule, lineNumber, resolved)
            if (resolved === null) {
              issues.push({ line: lineNumber, severity: 'error', message: `找不到本地模块 "${name}"` })
            }
          }
        }
        continue
      }
      const resolved = modules.get(rawModule) ?? modules.get(rawModule.split('.')[0] ?? rawModule) ?? null
      addDependency(rawModule, lineNumber, resolved)
    }
  }

  return {
    dependencies: [...dependencies.values()].sort((a, b) => a.line - b.line),
    issues,
  }
}

function analyzeArduino(program: TextProgram, fileName: string): DependencyReport {
  const text = program.files[fileName]
  if (text === undefined) return { dependencies: [], issues: [] }
  const dependencies = new Map<string, DependencyInfo>()
  const issues: LocalIssue[] = []
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const match = INCLUDE_PATTERN.exec(line)
    if (!match) continue
    const delimiter = match[1]
    const name = match[2] ?? ''
    const lineNumber = index + 1
    if (name.length === 0) continue
    const resolvedFile = program.files[name] !== undefined ? name : null
    const key = `${name}:${resolvedFile ?? ''}`
    if (!dependencies.has(key)) {
      dependencies.set(key, {
        name,
        kind: resolvedFile !== null ? 'project' : 'external',
        line: lineNumber,
        resolvedFile,
      })
    }
    if (delimiter === '"' && resolvedFile === null) {
      issues.push({
        line: lineNumber,
        severity: 'error',
        message: `找不到本地头文件 "${name}"`,
      })
    }
  }
  return {
    dependencies: [...dependencies.values()].sort((a, b) => a.line - b.line),
    issues,
  }
}

export function analyzeDependencies(
  program: TextProgram,
  fileName: string,
  language: TextLanguage,
): DependencyReport {
  if (language === 'micropython') return analyzePython(program, fileName)
  return analyzeArduino(program, fileName)
}
