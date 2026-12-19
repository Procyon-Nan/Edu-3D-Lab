declare module '@micropython/micropython-webassembly-browser/settrace/micropython.mjs' {
  export interface MicroPythonLoadOptions {
    pystack?: number
    heapsize?: number
    url?: string
    stdin?: () => number
    stdout?: (data: string | Uint8Array) => void
    stderr?: (data: string | Uint8Array) => void
    linebuffer?: boolean
  }

  export interface MicroPythonFileSystem {
    mkdirTree(path: string): void
    writeFile(path: string, data: string | Uint8Array): void
  }

  export interface MicroPythonRuntime {
    _module: unknown
    FS: MicroPythonFileSystem
    globals: {
      get(key: string): unknown
      set(key: string, value: unknown): void
      delete(key: string): void
    }
    registerJsModule(name: string, module: object): void
    pyimport(name: string): unknown
    runPython(code: string): unknown
    runPythonAsync(code: string): Promise<unknown>
  }

  export function loadMicroPython(options?: MicroPythonLoadOptions): Promise<MicroPythonRuntime>
}
