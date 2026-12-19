import type { ProductId } from '@edu/contracts'
import { ApiError, errorMessage } from '../api'
import { PRODUCT_NAMES } from './labels'

export interface SessionIssue {
  id: string
  title: string
  detail: string
  blocking: boolean
}

export interface ErrorSummary {
  message: string
  issues: SessionIssue[]
}

export function makeIssue(
  id: string,
  title: string,
  detail: string,
  blocking = true,
): SessionIssue {
  return { id, title, detail, blocking }
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401
}

export function redirectToLogin(): void {
  const next = `${location.pathname}${location.search}`
  location.assign(`/login?next=${encodeURIComponent(next)}`)
}

export function summarizeError(error: unknown): ErrorSummary {
  if (!(error instanceof ApiError)) {
    return { message: errorMessage(error), issues: [] }
  }
  const detail = error.detail
  const issues: SessionIssue[] = []
  if (detail.missingProducts && detail.missingProducts.length > 0) {
    for (const product of detail.missingProducts) {
      issues.push(
        makeIssue(
          `product:${product}`,
          `缺少产品授权：${PRODUCT_NAMES[product as ProductId] ?? product}`,
          `当前院校尚未开通产品 ${product} 的使用授权。`,
        ),
      )
    }
  }
  if (detail.missingCourses && detail.missingCourses.length > 0) {
    for (const course of detail.missingCourses) {
      issues.push(
        makeIssue(
          `course:${course}`,
          `缺少课程授权：${course}`,
          `当前院校尚未开通课程 ${course} 的使用授权。`,
        ),
      )
    }
  }
  if (detail.missingServices && detail.missingServices.length > 0) {
    for (const service of detail.missingServices) {
      issues.push(
        makeIssue(
          `service:${service}`,
          `缺少服务授权：${service}`,
          `当前院校尚未开通服务 ${service} 的使用授权。`,
        ),
      )
    }
  }
  if (detail.errors && detail.errors.length > 0) {
    for (const [index, item] of detail.errors.entries()) {
      issues.push(
        makeIssue(
          `field:${item.field}:${index}`,
          `输入字段无效：${item.field}`,
          item.message,
        ),
      )
    }
  } else if (detail.field) {
    issues.push(
      makeIssue(`field:${detail.field}`, `输入字段无效：${detail.field}`, detail.message),
    )
  }
  if (detail.currentRevision !== undefined) {
    issues.push(
      makeIssue(
        'revision',
        '云端修订已更新',
        `服务端当前修订为 ${detail.currentRevision}，本地内容已保留。`,
      ),
    )
  }
  return { message: detail.message, issues }
}
