import type { BoardRequest, Endpoint, Id } from '@edu/contracts'

export const BOARDIE_ANALOG_MAX = 1023
/** 官方 MicroBlocks 通用 ESP32 固件 analogAttach() 使用的 LEDC 频率。 */
export const BOARDIE_PWM_HZ = 78125
export const BOARDIE_SERVO_HZ = 50
export const BOARDIE_SERVO_PERIOD_US = 20000
export const BOARDIE_SERVO_MAX_US = 5000

export type BoardieReadMode = 'digital' | 'analog'
export type BoardieWriteMode = 'digital' | 'pwm' | 'servo'
export type BoardieBus = 'i2c' | 'spi'

export type BoardiePinBoardRequest = Extract<BoardRequest, { kind: 'read' } | { kind: 'write' }>
export type BoardieTransferBoardRequest = Extract<BoardRequest, { kind: 'transfer' }>

export interface BoardiePinReadRequest {
  readonly kind: 'read'
  readonly pin: number
  readonly mode: BoardieReadMode
}

export interface BoardiePinWriteRequest {
  readonly kind: 'write'
  readonly pin: number
  readonly mode: BoardieWriteMode
  readonly value: number
}

export type BoardiePinRequest = BoardiePinReadRequest | BoardiePinWriteRequest

export interface BoardieTransferRequest {
  readonly kind: 'transfer'
  readonly bus: BoardieBus
  readonly bytes: readonly number[]
}

export type BoardieVmRequest = BoardiePinRequest | BoardieTransferRequest

/** 默认把 MicroBlocks 引脚号映射到资产定义的 ESP32 端口 ID（IO0…IO39）。 */
export function boardiePinPortId(pin: number): string {
  if (!Number.isInteger(pin) || pin < 0) {
    throw new RangeError(`无效的 MicroBlocks 引脚号：${pin}`)
  }
  return `IO${pin}`
}

export function boardiePinEndpoint(
  boardId: Id,
  pin: number,
  resolvePortId: (pin: number) => string = boardiePinPortId,
): Endpoint {
  return {
    deviceId: boardId,
    partPath: [],
    portId: resolvePortId(pin),
  }
}

export function boardieBusPortId(bus: BoardieBus): string {
  return bus === 'i2c' ? 'I2C0' : 'SPI0'
}

export function boardieBusEndpoint(boardId: Id, bus: BoardieBus): Endpoint {
  return {
    deviceId: boardId,
    partPath: [],
    portId: boardieBusPortId(bus),
  }
}

/** 将 BoardIO 的 0..1 模拟读数换算为 MicroBlocks 的 0..1023 ADC 计数。 */
export function boardieAnalogReplyToVm(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`模拟读数必须是有限数值：${value}`)
  }
  const normalized = Math.min(1, Math.max(0, value))
  return Math.round(normalized * BOARDIE_ANALOG_MAX)
}

export function boardiePinRequestToBoardRequest(
  boardId: Id,
  request: BoardiePinRequest,
  resolvePortId: (pin: number) => string = boardiePinPortId,
): BoardiePinBoardRequest {
  const endpoint = boardiePinEndpoint(boardId, request.pin, resolvePortId)
  if (request.kind === 'read') {
    return { kind: 'read', endpoint, mode: request.mode }
  }

  switch (request.mode) {
    case 'digital':
      return { kind: 'write', endpoint, value: request.value }
    case 'pwm': {
      if (!Number.isFinite(request.value)) {
        throw new RangeError(`PWM 输出值必须是有限数值：${request.value}`)
      }
      const clamped = Math.min(BOARDIE_ANALOG_MAX, Math.max(0, request.value))
      return {
        kind: 'write',
        endpoint,
        value: clamped / BOARDIE_ANALOG_MAX,
        pwmHz: BOARDIE_PWM_HZ,
      }
    }
    case 'servo': {
      if (!Number.isFinite(request.value)) {
        throw new RangeError(`舵机脉宽必须是有限数值：${request.value}`)
      }
      const usecs = Math.min(BOARDIE_SERVO_MAX_US, Math.max(0, request.value))
      if (usecs <= 0) {
        return { kind: 'write', endpoint, value: 0 }
      }
      return {
        kind: 'write',
        endpoint,
        value: usecs / BOARDIE_SERVO_PERIOD_US,
        pwmHz: BOARDIE_SERVO_HZ,
      }
    }
  }
}

export function boardieTransferRequestToBoardRequest(
  boardId: Id,
  request: BoardieTransferRequest,
): BoardieTransferBoardRequest {
  return {
    kind: 'transfer',
    endpoint: boardieBusEndpoint(boardId, request.bus),
    bytes: [...request.bytes],
  }
}

export function boardieVmRequestToBoardRequest(
  boardId: Id,
  request: BoardieVmRequest,
  resolvePortId: (pin: number) => string = boardiePinPortId,
): BoardRequest {
  if (request.kind === 'transfer') {
    return boardieTransferRequestToBoardRequest(boardId, request)
  }
  return boardiePinRequestToBoardRequest(boardId, request, resolvePortId)
}
