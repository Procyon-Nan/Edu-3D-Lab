import type { ToolCall, ToolOutput } from '@edu/contracts'
import {
  applyDesignEdit,
  applyProgramEdit,
  controlRun,
} from './edit'
import {
  highlightTarget,
  inspectRun,
  inspectScene,
  readProgram,
  readSignals,
} from './read'
import type { ToolAccess, ToolSession } from './types'

export type ToolName = ToolCall['tool']

type ToolCallOf<K extends ToolName> = Extract<ToolCall, { tool: K }>

type ToolHandler<K extends ToolName> = (
  call: ToolCallOf<K>,
  session: ToolSession,
) => Promise<ToolOutput[K]>

interface ToolBinding<K extends ToolName> {
  readonly access: ToolAccess
  readonly run: ToolHandler<K>
}

type ToolRegistry = {
  readonly [K in ToolName]: ToolBinding<K>
}

export const toolRegistry: ToolRegistry = {
  'scene.inspect': { access: 'read', run: inspectScene },
  'run.inspect': { access: 'read', run: inspectRun },
  'signals.read': { access: 'read', run: readSignals },
  'program.read': { access: 'read', run: readProgram },
  'view.highlight': { access: 'read', run: highlightTarget },
  'design.edit': { access: 'write', run: applyDesignEdit },
  'program.edit': { access: 'write', run: applyProgramEdit },
  'run.control': { access: 'run', run: controlRun },
}

export function runRegisteredTool(
  call: ToolCall,
  session: ToolSession,
): Promise<ToolOutput[ToolName]> {
  switch (call.tool) {
    case 'scene.inspect':
      return toolRegistry['scene.inspect'].run(call, session)
    case 'run.inspect':
      return toolRegistry['run.inspect'].run(call, session)
    case 'signals.read':
      return toolRegistry['signals.read'].run(call, session)
    case 'program.read':
      return toolRegistry['program.read'].run(call, session)
    case 'view.highlight':
      return toolRegistry['view.highlight'].run(call, session)
    case 'design.edit':
      return toolRegistry['design.edit'].run(call, session)
    case 'program.edit':
      return toolRegistry['program.edit'].run(call, session)
    case 'run.control':
      return toolRegistry['run.control'].run(call, session)
  }
}
