import type { ApiFailure, Id, ProductId } from '@edu/contracts'
import { ContractError } from '@edu/contracts'
import { HttpException } from '@nestjs/common'
import type { Response } from 'express'

export interface ErrorResponse {
  readonly status: number
  readonly failure: ApiFailure
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function contractResponse(error: ContractError, requestId: string): ErrorResponse {
  const failure: ApiFailure = {
    code: error.code,
    message: error.message,
    requestId,
  }
  if (error.field !== undefined) {
    failure.field = error.field
  }
  return { status: 422, failure }
}

function httpExceptionResponse(error: HttpException, requestId: string): ErrorResponse {
  const status = error.getStatus()
  const response = error.getResponse()
  let message = error.message
  if (typeof response === 'string') {
    message = response
  } else if (isRecord(response)) {
    const value = response.message
    if (typeof value === 'string') {
      message = value
    } else if (Array.isArray(value) && value.every((item): item is string => typeof item === 'string')) {
      message = value.join('; ')
    }
  }
  const code = new Map([[400, 'BAD_REQUEST'], [413, 'PAYLOAD_TOO_LARGE']]).get(status) ?? 'HTTP_ERROR'
  return { status, failure: { code, message, requestId } }
}

function parserResponse(error: Record<string, unknown>, requestId: string): ErrorResponse | undefined {
  if (error.type === 'entity.parse.failed') {
    return {
      status: 400,
      failure: { code: 'INVALID_JSON', message: '请求正文不是有效的 JSON', requestId },
    }
  }
  if (error.type === 'entity.too.large') {
    return {
      status: 413,
      failure: { code: 'PAYLOAD_TOO_LARGE', message: '请求正文超过大小限制', requestId },
    }
  }
  return undefined
}

function domainResponse(error: Record<string, unknown>, requestId: string): ErrorResponse | undefined {
  const { status, code, message } = error
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status > 599) {
    return undefined
  }
  if (typeof code !== 'string' || typeof message !== 'string') {
    return undefined
  }
  const failure: ApiFailure = { code, message, requestId }
  if (typeof error.field === 'string') {
    failure.field = error.field
  }
  if (Array.isArray(error.errors)) {
    failure.errors = error.errors as NonNullable<ApiFailure['errors']>
  }
  if (typeof error.currentRevision === 'number') {
    failure.currentRevision = error.currentRevision
  }
  if (Array.isArray(error.missingProducts)) {
    failure.missingProducts = error.missingProducts as ProductId[]
  }
  if (Array.isArray(error.missingCourses)) {
    failure.missingCourses = error.missingCourses as Id[]
  }
  if (Array.isArray(error.missingServices)) {
    failure.missingServices = error.missingServices as string[]
  }
  return { status, failure }
}

export function mapError(error: unknown, requestId: string): ErrorResponse {
  if (error instanceof ContractError) {
    return contractResponse(error, requestId)
  }
  if (error instanceof HttpException) {
    return httpExceptionResponse(error, requestId)
  }
  if (isRecord(error)) {
    const parser = parserResponse(error, requestId)
    if (parser !== undefined) {
      return parser
    }
    const domain = domainResponse(error, requestId)
    if (domain !== undefined) {
      return domain
    }
  }
  return {
    status: 500,
    failure: { code: 'INTERNAL_ERROR', message: '服务器内部错误', requestId },
  }
}

export function writeFailure(
  res: Response,
  requestId: string,
  status: number,
  failure: ApiFailure,
): void {
  if (res.headersSent) {
    if (!res.writableEnded) {
      res.end()
    }
    return
  }
  res.setHeader('X-Request-Id', requestId)
  res.status(status).json(failure)
}

export function sendFailure(res: Response, requestId: string, error: unknown): void {
  const { status, failure } = mapError(error, requestId)
  const detail =
    status >= 500 && error instanceof Error
      ? (error.stack ?? error.message)
      : `${failure.code}: ${failure.message}`
  console.error(`[api] requestId=${requestId} status=${status} ${detail}`)
  writeFailure(res, requestId, status, failure)
}
