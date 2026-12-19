import { ARDUINO_ASYNCIFY_IMPORTS } from './imports'

export async function applyArduinoAsyncify(linkedWasm: Uint8Array): Promise<Uint8Array> {
  const { default: binaryen } = await import('binaryen')
  binaryen.clearPassArguments()
  binaryen.setPassArgument('asyncify-imports', ARDUINO_ASYNCIFY_IMPORTS.join(','))
  const module = binaryen.readBinary(linkedWasm)
  try {
    module.runPasses(['asyncify'])
    return module.emitBinary()
  } finally {
    module.dispose()
    binaryen.clearPassArguments()
  }
}
