import { ContractError, type ContractErrorCode } from './errors'

export function joinPath(base: string, key: string): string {
  return base ? `${base}.${key}` : key
}

export function indexPath(base: string, index: number): string {
  return `${base}[${index}]`
}

export function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key)
}

export function setOwn(record: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

export function fail(code: ContractErrorCode, path: string, message: string): never {
  throw new ContractError(code, message, path || undefined)
}

export function expectObject(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('INVALID_INPUT', path, '必须是对象')
  }
  return value as Record<string, unknown>
}

export function expectArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) {
    fail('INVALID_INPUT', path, '必须是数组')
  }
  return value
}

export function expectString(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    fail('INVALID_INPUT', path, '必须是字符串')
  }
  return value
}

export function expectBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') {
    fail('INVALID_INPUT', path, '必须是布尔值')
  }
  return value
}

export function expectNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail('INVALID_INPUT', path, '必须是有限数值')
  }
  return value
}

export function expectInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail('INVALID_INPUT', path, '必须是整数')
  }
  return value
}

export function expectNonNegativeInteger(value: unknown, path: string): number {
  const result = expectInteger(value, path)
  if (result < 0) {
    fail('INVALID_INPUT', path, '必须是非负整数')
  }
  return result
}

export function expectLiteral<T extends string | number | boolean | null>(
  value: unknown,
  path: string,
  literal: T,
): T {
  if (value !== literal) {
    fail('INVALID_INPUT', path, `必须等于 ${JSON.stringify(literal)}`)
  }
  return literal
}

export function expectEnum<T extends string>(value: unknown, path: string, values: readonly T[]): T {
  const text = expectString(value, path)
  if (!(values as readonly string[]).includes(text)) {
    fail('INVALID_INPUT', path, `必须是以下值之一：${values.join(' | ')}`)
  }
  return text as T
}

export function expectStringArray(value: unknown, path: string): string[] {
  const items = expectArray(value, path)
  return items.map((item, index) => expectString(item, indexPath(path, index)))
}

export function expectByte(value: unknown, path: string): number {
  const byte = expectInteger(value, path)
  if (byte < 0 || byte > 255) {
    fail('INVALID_INPUT', path, '必须是 0 到 255 之间的整数')
  }
  return byte
}

export function expectBase64(value: unknown, path: string): string {
  const text = expectString(value, path)
  const padded = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)
  if (!padded) {
    fail('INVALID_INPUT', path, '必须是标准 Base64 字符串')
  }
  return text
}

export function expectTimestamp(value: unknown, path: string): string {
  const text = expectString(value, path)
  if (!isIsoTimestamp(text)) {
    fail('INVALID_INPUT', path, '必须是带时区的 ISO 8601 时间戳')
  }
  return text
}

const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|([+-])(\d{2}):(\d{2}))$/

function isIsoTimestamp(text: string): boolean {
  const match = TIMESTAMP_PATTERN.exec(text)
  if (!match) {
    return false
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = match[6] === undefined ? 0 : Number(match[6])
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return false
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return false
  }
  if (match[8] !== 'Z') {
    const offsetHour = Number(match[10])
    const offsetMinute = Number(match[11])
    if (offsetHour > 23 || offsetMinute > 59) {
      return false
    }
  }
  return true
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    return leap ? 29 : 28
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return 30
  }
  return 31
}

export function rejectUnknownKeys(
  object: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      fail('INVALID_INPUT', joinPath(path, key), '不允许的字段')
    }
  }
}

export function requireKeys(
  object: Record<string, unknown>,
  required: readonly string[],
  path: string,
): void {
  for (const key of required) {
    if (!hasOwn(object, key)) {
      fail('INVALID_INPUT', joinPath(path, key), '缺少必填字段')
    }
  }
}
