import type { Language } from '@edu/contracts'
import { RuntimeHost } from './host'

export interface ProgramOptions {
  editSeq: number
  onOutput(text: string, stream: 'stdout' | 'stderr'): void
}

const arduinoOptions = { toolchainBaseUrl: '/toolchain/arduino/' }

export async function preloadLanguage(language: Language): Promise<void> {
  switch (language) {
    case 'arduino': {
      const { preloadArduinoToolchain } = await import('../arduino')
      await preloadArduinoToolchain(arduinoOptions)
      return
    }
    case 'blocks': {
      const { preloadBoardieResources } = await import('../boardie')
      await preloadBoardieResources()
      return
    }
    case 'micropython': {
      const { preloadMicroPythonResources } = await import('../micropython')
      await preloadMicroPythonResources()
    }
  }
}

const pinPortId = (pin: number) => `IO${pin}`

/** 每个语言 Worker 只加载当前开发板编程语言对应的工具链。 */
export async function createRuntimeHost(language: Language, { editSeq, onOutput }: ProgramOptions) {
  switch (language) {
    case 'arduino': {
      const { ArduinoAdapter } = await import('../arduino')
      return new RuntimeHost({ adapters: {
        arduino: () => new ArduinoAdapter({ pinPortId, editSeq, onOutput, ...arduinoOptions })
      } })
    }
    case 'blocks': {
      const { BoardieAdapter } = await import('../boardie')
      return new RuntimeHost({ adapters: {
        blocks: () => new BoardieAdapter({ editSeq, pinPortId, onOutput })
      } })
    }
    case 'micropython': {
      const { MicroPythonAdapter } = await import('../micropython')
      return new RuntimeHost({ adapters: {
        micropython: () => new MicroPythonAdapter({
          editSeq, pinPortId, onOutput
        })
      } })
    }
  }
}
