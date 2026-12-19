import type { BoardIO } from '../src/protocol'
import type { BoardRequest, Endpoint } from '@edu/contracts'

export const ARDUINO_ASYNCIFY_IMPORTS = [
  'arduino.read',
  'arduino.write',
  'arduino.sleep',
  'arduino.serial_transfer',
  'arduino.transfer',
  'arduino.boundary',
  'wasi_snapshot_preview1.fd_write',
] as const

export interface ArduinoWasmExports {
  readonly memory: WebAssembly.Memory
  __wasm_call_ctors(): void
  arduino_run(): void
  arduino_asyncify_stack(): number
  arduino_asyncify_stack_size(): number
  arduino_asyncify_data(): number
  asyncify_get_state(): number
  asyncify_start_unwind(data: number): void
  asyncify_stop_unwind(): void
  asyncify_start_rewind(data: number): void
  asyncify_stop_rewind(): void
}

export class ArduinoProgramExit extends Error {
  constructor(readonly code: number) {
    super(`Arduino 程序调用退出，退出码 ${code}`)
    this.name = 'ArduinoProgramExit'
  }
}

export type ArduinoBus = 'I2C' | 'SPI'

export interface ArduinoImportBridge {
  board(): BoardIO
  wasm(): ArduinoWasmExports
  pinEndpoint(pin: number): Endpoint
  busEndpoint(bus: ArduinoBus, id: number): Endpoint
  serialEndpoint(port: number): Endpoint
  emitOutput(bytes: readonly number[], stream: 'stdout' | 'stderr'): boolean
  budgetExceeded(): boolean
  recordIo(request: BoardRequest, promise: Promise<unknown>): void
  recordSleep(wakeAt: number, promise: Promise<void>): void
  recordBoundary(): void
  resetBudget(): void
  takeReply(): unknown
}

const WASI_ENOSYS = 52

export function createArduinoImports(bridge: ArduinoImportBridge): WebAssembly.Imports {
  return {
    arduino: {
      now: (): number => bridge.board().now(),
      read: (pin: number, kind: number): number => {
        const exports = bridge.wasm()
        if (exports.asyncify_get_state() === 2) {
          exports.asyncify_stop_rewind()
          return bridge.takeReply() as number
        }
        const endpoint = bridge.pinEndpoint(pin)
        const mode = kind === 0 ? 'digital' : 'analog'
        const request: BoardRequest = { kind: 'read', endpoint, mode }
        const reading = bridge.board().read(endpoint, mode)
        bridge.recordIo(request, mode === 'analog' ? reading.then(ratio => Math.round(ratio * 4095)) : reading)
        exports.asyncify_start_unwind(exports.arduino_asyncify_data())
        return 0
      },
      write: (pin: number, pwmHz: number, value: number): void => {
        const exports = bridge.wasm()
        if (exports.asyncify_get_state() === 2) {
          exports.asyncify_stop_rewind()
          bridge.takeReply()
          return
        }
        const endpoint = bridge.pinEndpoint(pin)
        const request: BoardRequest = { kind: 'write', endpoint, value }
        if (pwmHz > 0) request.pwmHz = pwmHz
        bridge.recordIo(request, bridge.board().write(endpoint, value, request.pwmHz))
        exports.asyncify_start_unwind(exports.arduino_asyncify_data())
      },
      sleep: (seconds: number): void => {
        const exports = bridge.wasm()
        if (exports.asyncify_get_state() === 2) {
          exports.asyncify_stop_rewind()
          bridge.takeReply()
          return
        }
        const board = bridge.board()
        const wakeAt = board.now() + seconds
        bridge.recordSleep(wakeAt, board.sleepUntil(wakeAt))
        exports.asyncify_start_unwind(exports.arduino_asyncify_data())
      },
      serial_transfer: (
        port: number,
        txPointer: number,
        txLength: number,
        rxPointer: number,
        rxMax: number,
      ): number => {
        const exports = bridge.wasm()
        if (exports.asyncify_get_state() === 2) {
          exports.asyncify_stop_rewind()
          const received = bridge.takeReply() as number[]
          const count = Math.min(received.length, Math.max(0, rxMax))
          if (count > 0) {
            new Uint8Array(exports.memory.buffer, rxPointer, count).set(received.slice(0, count))
          }
          return count
        }
        const bytes = Array.from(new Uint8Array(exports.memory.buffer, txPointer, txLength))
        if (bridge.emitOutput(bytes, 'stdout')) {
          return 0
        }
        const endpoint = bridge.serialEndpoint(port)
        const request: BoardRequest = { kind: 'transfer', endpoint, bytes }
        bridge.recordIo(request, bridge.board().transfer(endpoint, bytes))
        exports.asyncify_start_unwind(exports.arduino_asyncify_data())
        return 0
      },
      transfer: (
        bus: number,
        id: number,
        txPointer: number,
        txLength: number,
        rxPointer: number,
        rxMax: number,
      ): number => {
        const exports = bridge.wasm()
        if (exports.asyncify_get_state() === 2) {
          exports.asyncify_stop_rewind()
          const received = bridge.takeReply() as number[]
          const count = Math.min(received.length, Math.max(0, rxMax))
          if (count > 0) {
            new Uint8Array(exports.memory.buffer, rxPointer, count).set(received.slice(0, count))
          }
          return count
        }
        const endpoint = bridge.busEndpoint(bus === 0 ? 'I2C' : 'SPI', id)
        const bytes = Array.from(new Uint8Array(exports.memory.buffer, txPointer, txLength))
        const request: BoardRequest = { kind: 'transfer', endpoint, bytes }
        bridge.recordIo(request, bridge.board().transfer(endpoint, bytes))
        exports.asyncify_start_unwind(exports.arduino_asyncify_data())
        return 0
      },
      boundary: (): void => {
        const exports = bridge.wasm()
        if (exports.asyncify_get_state() === 2) {
          exports.asyncify_stop_rewind()
          bridge.takeReply()
          bridge.resetBudget()
          return
        }
        if (bridge.budgetExceeded()) {
          bridge.recordBoundary()
          exports.asyncify_start_unwind(exports.arduino_asyncify_data())
        }
      },
    },
    wasi_snapshot_preview1: createWasiImports(bridge),
  }
}

function createWasiImports(bridge: ArduinoImportBridge): Record<string, WebAssembly.ImportValue> {
  return {
    fd_write: (
      _fd: number,
      iovs: number,
      iovsLength: number,
      nwritten: number,
    ): number => {
      const exports = bridge.wasm()
      if (exports.asyncify_get_state() === 2) {
        exports.asyncify_stop_rewind()
        bridge.takeReply()
        return 0
      }
      const view = new DataView(exports.memory.buffer)
      const bytes: number[] = []
      for (let index = 0; index < iovsLength; index += 1) {
        const pointer = view.getUint32(iovs + index * 8, true)
        const length = view.getUint32(iovs + index * 8 + 4, true)
        const chunk = new Uint8Array(exports.memory.buffer, pointer, length)
        for (const byte of chunk) {
          bytes.push(byte)
        }
      }
      new DataView(exports.memory.buffer).setUint32(nwritten, bytes.length, true)
      if (bytes.length === 0) {
        return 0
      }
      const stream = _fd === 2 ? 'stderr' : 'stdout'
      if (bridge.emitOutput(bytes, stream)) {
        return 0
      }
      const endpoint = bridge.serialEndpoint(0)
      const request: BoardRequest = { kind: 'transfer', endpoint, bytes }
      bridge.recordIo(request, bridge.board().transfer(endpoint, bytes))
      exports.asyncify_start_unwind(exports.arduino_asyncify_data())
      return 0
    },
    fd_read: (_fd: number, _iovs: number, _iovsLength: number, nread: number): number => {
      new DataView(bridge.wasm().memory.buffer).setUint32(nread, 0, true)
      return 0
    },
    fd_close: (_fd: number): number => 0,
    fd_seek: (
      _fd: number,
      _offset: bigint,
      _whence: number,
      _newOffset: number,
    ): number => WASI_ENOSYS,
    fd_fdstat_get: (_fd: number, statPointer: number): number => {
      const view = new DataView(bridge.wasm().memory.buffer)
      new Uint8Array(view.buffer, statPointer, 24).fill(0)
      view.setUint8(statPointer, 2)
      view.setBigUint64(statPointer + 8, 0xffffffffffffffffn, true)
      view.setBigUint64(statPointer + 16, 0xffffffffffffffffn, true)
      return 0
    },
    fd_prestat_get: (_fd: number, _pointer: number): number => 8,
    fd_prestat_dir_name: (_fd: number, _pointer: number, _length: number): number => 8,
    environ_sizes_get: (countPointer: number, sizePointer: number): number => {
      const view = new DataView(bridge.wasm().memory.buffer)
      view.setUint32(countPointer, 0, true)
      view.setUint32(sizePointer, 0, true)
      return 0
    },
    environ_get: (_environ: number, _buffer: number): number => 0,
    args_sizes_get: (countPointer: number, sizePointer: number): number => {
      const view = new DataView(bridge.wasm().memory.buffer)
      view.setUint32(countPointer, 0, true)
      view.setUint32(sizePointer, 0, true)
      return 0
    },
    args_get: (_argv: number, _buffer: number): number => 0,
    clock_time_get: (_clockId: number, _precision: bigint, timePointer: number): number => {
      const nanoseconds = BigInt(Math.max(0, Math.floor(bridge.board().now() * 1_000_000_000)))
      new DataView(bridge.wasm().memory.buffer).setBigUint64(timePointer, nanoseconds, true)
      return 0
    },
    clock_res_get: (_clockId: number, resolutionPointer: number): number => {
      new DataView(bridge.wasm().memory.buffer).setBigUint64(resolutionPointer, 1000n, true)
      return 0
    },
    random_get: (bufferPointer: number, length: number): number => {
      const bytes = new Uint8Array(bridge.wasm().memory.buffer, bufferPointer, length)
      for (let offset = 0; offset < bytes.length; offset += 65536) {
        const end = Math.min(bytes.length, offset + 65536)
        crypto.getRandomValues(bytes.subarray(offset, end))
      }
      return 0
    },
    sched_yield: (): number => 0,
    proc_exit: (code: number): never => {
      throw new ArduinoProgramExit(code)
    },
    poll_oneoff: (
      _subscriptions: number,
      _events: number,
      _subscriptionCount: number,
      _eventCount: number,
    ): number => WASI_ENOSYS,
    path_open: (
      _fd: number,
      _dirFlags: number,
      _path: number,
      _pathLength: number,
      _openFlags: number,
      _rightsBase: bigint,
      _rightsInheriting: bigint,
      _fdFlags: number,
      _openedFd: number,
    ): number => WASI_ENOSYS,
  }
}
