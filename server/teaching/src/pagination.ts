import { validationMessage } from './errors'

export interface PageWindow {
  cursor: string | undefined
  limit: number
}

export function parsePageWindow(input: { cursor?: string; limit?: number }): PageWindow {
  let cursor: string | undefined
  if (input.cursor !== undefined) {
    if (typeof input.cursor !== 'string' || input.cursor.length === 0) {
      throw validationMessage('cursor', '游标必须是字符串')
    }
    cursor = input.cursor
  }
  let limit = 50
  if (input.limit !== undefined) {
    if (!Number.isInteger(input.limit) || input.limit < 1) {
      throw validationMessage('limit', 'limit 必须是正整数')
    }
    limit = input.limit
  }
  return { cursor, limit }
}

export function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

export function decodeCursor(cursor: string): unknown {
  try {
    const text = Buffer.from(cursor, 'base64url').toString('utf8')
    return JSON.parse(text) as unknown
  } catch {
    throw validationMessage('cursor', '游标格式无效')
  }
}

export interface AssignmentCursorKey {
  publishedAt: string
  assignmentId: string
}

export interface TemplateCursorKey {
  updatedAt: string
  templateId: string
}

export function decodeAssignmentCursor(cursor: string): AssignmentCursorKey {
  const value = decodeCursor(cursor)
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as Record<string, unknown>).publishedAt !== 'string' ||
    typeof (value as Record<string, unknown>).assignmentId !== 'string'
  ) {
    throw validationMessage('cursor', '游标格式无效')
  }
  const record = value as Record<string, unknown>
  const publishedAt = record.publishedAt as string
  if (Number.isNaN(Date.parse(publishedAt))) {
    throw validationMessage('cursor', '游标格式无效')
  }
  return {
    publishedAt,
    assignmentId: record.assignmentId as string,
  }
}

export function decodeTemplateCursor(cursor: string): TemplateCursorKey {
  const value = decodeCursor(cursor)
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as Record<string, unknown>).updatedAt !== 'string' ||
    typeof (value as Record<string, unknown>).templateId !== 'string'
  ) {
    throw validationMessage('cursor', '游标格式无效')
  }
  const record = value as Record<string, unknown>
  const updatedAt = record.updatedAt as string
  if (Number.isNaN(Date.parse(updatedAt))) {
    throw validationMessage('cursor', '游标格式无效')
  }
  return {
    updatedAt,
    templateId: record.templateId as string,
  }
}
