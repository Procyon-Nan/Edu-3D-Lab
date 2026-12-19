import type { Endpoint, Id } from '@edu/contracts'
import { RuntimeProtocolError } from './protocol'

export type PinMode = 'input' | 'output'

export interface PinSnapshot {
  readonly endpoint: Endpoint
  readonly mode: PinMode
  readonly output: number | null
  readonly input: number | null
}

export interface BusSnapshot {
  readonly endpoint: Endpoint
  readonly tx: number[]
  readonly rx: number[]
}

export interface TimerSnapshot {
  readonly id: Id
  readonly wakeAt: number
}

export interface BoardSnapshot {
  readonly boardId: Id
  readonly runId: Id | null
  readonly pins: PinSnapshot[]
  readonly buses: BusSnapshot[]
  readonly timers: TimerSnapshot[]
}

interface PinState {
  readonly endpoint: Endpoint
  readonly mode: PinMode
  readonly output: number | null
  readonly input: number | null
}

interface BusState {
  readonly endpoint: Endpoint
  readonly tx: number[]
  readonly rx: number[]
}

function endpointKey(endpoint: Endpoint): string {
  return JSON.stringify([endpoint.deviceId, endpoint.partPath, endpoint.portId])
}

function copyEndpoint(endpoint: Endpoint): Endpoint {
  return {
    deviceId: endpoint.deviceId,
    partPath: [...endpoint.partPath],
    portId: endpoint.portId,
  }
}

/**
 * 单块虚拟板的运行状态。引脚模式、总线缓冲区与定时器均按实例隔离，
 * 每次运行开始时重置，停止时清空。
 */
export class Board {
  private activeRunId: Id | null = null
  private pins = new Map<string, PinState>()
  private buses = new Map<string, BusState>()
  private timers = new Map<Id, number>()

  constructor(readonly boardId: Id) {}

  get runId(): Id | null {
    return this.activeRunId
  }

  beginRun(runId: Id): void {
    if (this.activeRunId !== null) {
      throw new RuntimeProtocolError(
        `板 ${this.boardId} 已绑定运行 ${this.activeRunId}，不能同时绑定 ${runId}`,
      )
    }
    this.resetState()
    this.activeRunId = runId
  }

  endRun(): void {
    this.resetState()
    this.activeRunId = null
  }

  applyRead(endpoint: Endpoint, value: number): void {
    const key = endpointKey(endpoint)
    const previous = this.pins.get(key)
    this.pins.set(key, {
      endpoint: copyEndpoint(endpoint),
      mode: 'input',
      output: previous ? previous.output : null,
      input: value,
    })
  }

  applyWrite(endpoint: Endpoint, value: number): void {
    const key = endpointKey(endpoint)
    const previous = this.pins.get(key)
    this.pins.set(key, {
      endpoint: copyEndpoint(endpoint),
      mode: 'output',
      output: value,
      input: previous ? previous.input : null,
    })
  }

  applyTransfer(endpoint: Endpoint, bytes: readonly number[], received: readonly number[]): void {
    const key = endpointKey(endpoint)
    this.buses.set(key, {
      endpoint: copyEndpoint(endpoint),
      tx: [...bytes],
      rx: [...received],
    })
  }

  scheduleTimer(id: Id, wakeAt: number): void {
    this.timers.set(id, wakeAt)
  }

  clearTimer(id: Id): void {
    this.timers.delete(id)
  }

  snapshot(): BoardSnapshot {
    return {
      boardId: this.boardId,
      runId: this.activeRunId,
      pins: [...this.pins.values()].map((pin) => ({
        endpoint: copyEndpoint(pin.endpoint),
        mode: pin.mode,
        output: pin.output,
        input: pin.input,
      })),
      buses: [...this.buses.values()].map((bus) => ({
        endpoint: copyEndpoint(bus.endpoint),
        tx: [...bus.tx],
        rx: [...bus.rx],
      })),
      timers: [...this.timers.entries()].map(([id, wakeAt]) => ({ id, wakeAt })),
    }
  }

  private resetState(): void {
    this.pins = new Map()
    this.buses = new Map()
    this.timers = new Map()
  }
}
