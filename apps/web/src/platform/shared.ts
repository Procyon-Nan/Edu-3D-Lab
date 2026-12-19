import type {
  AssetRef,
  EntitlementSet,
  GrantItem,
  ModelPurpose,
  PlatformSessionView,
  ProductId,
} from '@edu/contracts'
import { courseEditions } from '@edu/assets'
import type { UiSelectOption } from '@edu/ui'

export type PlatformRole = PlatformSessionView['roles'][number]
export type GrantKind = GrantItem['kind']

export const ROLE_LABELS: Record<PlatformRole, string> = {
  operations: '运营',
  'content-author': '教研',
  'device-author': '设备制作',
}

export const ROLE_DESCRIPTIONS: Record<PlatformRole, string> = {
  operations: '管理院校开通、权益授权、平台账号与模型配置',
  'content-author': '编辑官方课程草稿并发布课程版本',
  'device-author': '上传设备资产、标定端口部件与行为并发布设备版本',
}

export const PRODUCT_IDS_ALL: readonly ProductId[] = [
  'circuit-lab',
  'robot-lab',
  'microblocks-lab',
  'esp32-lab',
  'industrial-lab',
  'course',
]

export const PRODUCT_LABELS: Record<ProductId, string> = {
  'circuit-lab': 'Edu-Circuit-Lab 电路实验室',
  'robot-lab': 'Edu-Robot-Lab 机器人实验室',
  'microblocks-lab': 'Edu-MicroBlocks-Lab 积木实验室',
  'esp32-lab': 'Edu-ESP32-Lab ESP32 实验室',
  'industrial-lab': 'Edu-Industrial-Lab 工业实验室',
  course: 'Edu-3D-Course 交互式教材',
}

export const PRODUCT_OPTIONS: readonly UiSelectOption<ProductId>[] = PRODUCT_IDS_ALL.map((id) => ({
  value: id,
  label: PRODUCT_LABELS[id],
}))

export const GRANT_KIND_LABELS: Record<GrantKind, string> = {
  product: '产品授权',
  course: '官方课程',
  service: '增值服务',
  bundle: '组合套餐',
}

export const GRANT_KIND_OPTIONS: readonly UiSelectOption<GrantKind>[] = [
  { value: 'product', label: GRANT_KIND_LABELS.product },
  { value: 'course', label: GRANT_KIND_LABELS.course },
  { value: 'service', label: GRANT_KIND_LABELS.service },
  { value: 'bundle', label: GRANT_KIND_LABELS.bundle },
]

export const SERVICE_LABELS: Record<string, string> = {
  'ai-review': 'AI 辅助批阅',
}

export const BUNDLE_LABELS: Record<string, string> = {
  'robot-training': '机器人实训套餐',
}

export const BASE_COURSE_LABELS: Record<string, string> = Object.fromEntries(
  courseEditions.map((edition) => [edition.courseId, edition.title]),
)

export function grantItemLabel(item: GrantItem): string {
  if (item.kind === 'product') {
    return PRODUCT_LABELS[item.id]
  }
  if (item.kind === 'course') {
    return BASE_COURSE_LABELS[item.id] ?? item.id
  }
  if (item.kind === 'service') {
    return SERVICE_LABELS[item.id] ?? item.id
  }
  return BUNDLE_LABELS[item.id] ?? item.id
}

export function grantItemSummary(item: GrantItem): string {
  return `${GRANT_KIND_LABELS[item.kind]} · ${grantItemLabel(item)}（${item.id}）`
}

export function entitlementLabels(rights: EntitlementSet): string[] {
  const labels: string[] = []
  for (const product of rights.products) {
    labels.push(PRODUCT_LABELS[product])
  }
  for (const course of rights.courses) {
    labels.push(`课程：${BASE_COURSE_LABELS[course] ?? course}`)
  }
  for (const service of rights.services) {
    labels.push(`服务：${SERVICE_LABELS[service] ?? service}`)
  }
  return labels
}

export const MODEL_PURPOSE_LABELS: Record<ModelPurpose, string> = {
  assistant: '实验助手',
  compaction: '上下文压缩',
  review: '辅助批阅',
}

export const MODEL_PURPOSE_HINTS: Record<ModelPurpose, string> = {
  assistant: '在线实验助手的对话与工具调用',
  compaction: '上下文达到阈值后的历史压缩',
  review: '作业已提交且开启 AI 批阅时的建议生成',
}

export const MODEL_PURPOSE_ORDER: readonly ModelPurpose[] = ['assistant', 'compaction', 'review']

export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

export function toLocalDateTimeInput(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function fromLocalDateTimeInput(value: string): string | null {
  if (!value) {
    return null
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return null
  }
  return date.toISOString()
}

export function defaultGrantPeriod(): { validFrom: string; validUntil: string } {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
  const end = new Date(start)
  end.setFullYear(end.getFullYear() + 1)
  return { validFrom: start.toISOString(), validUntil: end.toISOString() }
}

export function makeRequestId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`
}

export function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function nextLocalId(prefix: string, existing: Iterable<string>): string {
  const used = new Set(existing)
  let index = used.size + 1
  while (used.has(`${prefix}-${index}`)) {
    index += 1
  }
  return `${prefix}-${index}`
}

export function assetRefKey(ref: AssetRef): string {
  return `${ref.assetId}@${ref.version}`
}

export function parseAssetRefKey(key: string): AssetRef | null {
  const separator = key.lastIndexOf('@')
  if (separator <= 0 || separator === key.length - 1) {
    return null
  }
  return { assetId: key.slice(0, separator), version: key.slice(separator + 1) }
}

export function parseModelIds(text: string): string[] {
  const result: string[] = []
  for (const part of text.split(/[\n,，]+/)) {
    const value = part.trim()
    if (value && !result.includes(value)) {
      result.push(value)
    }
  }
  return result
}

export function parsePartPathInput(text: string): string[] {
  return text
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
}

export function encodeTextBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

export function decodeTextBase64(value: string): string {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new TextDecoder().decode(bytes)
}
