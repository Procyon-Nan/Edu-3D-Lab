import type { BoardProgram } from '@edu/contracts'
import {
  compileBoardieProgram,
  type BoardieCompileIssue,
  type BoardieUnit,
} from '@edu/runtimes'

export interface BlocksCompileResult {
  readonly ok: boolean
  readonly unit: BoardieUnit | null
  readonly issues: readonly BoardieCompileIssue[]
  readonly empty: boolean
}

export function isNoRunnableIssue(issue: BoardieCompileIssue): boolean {
  return issue.message.includes('没有可执行的脚本')
}

export async function compileBlocksUbp(
  boardId: string,
  ubpBase64: string,
): Promise<BlocksCompileResult> {
  const source: BoardProgram = {
    boardId,
    activeLanguage: 'blocks',
    sources: { blocks: { ubp: ubpBase64 } },
  }
  try {
    const outcome = await compileBoardieProgram(source)
    if (outcome.ok) {
      return { ok: true, unit: outcome.unit, issues: [], empty: false }
    }
    const empty =
      outcome.diagnostics.length > 0 && outcome.diagnostics.every(isNoRunnableIssue)
    return {
      ok: false,
      unit: null,
      issues: empty ? [] : outcome.diagnostics,
      empty,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      unit: null,
      issues: [{ message: `无法加载 Boardie 编译器：${message}` }],
      empty: false,
    }
  }
}
