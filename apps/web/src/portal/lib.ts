import { onBeforeUnmount, ref, type Ref } from 'vue'
import type {
  ApiRoutes,
  AssignmentPolicy,
  Criterion,
  CriterionCheck,
  Depth,
  EntitlementSet,
  ExperimentDesign,
  GrantItem,
  Language,
  Page,
  PageQuery,
  ProductId,
  ProjectSummary,
  SchoolRole,
} from '@edu/contracts'
import { courseEditions } from '@edu/assets'
import type { StarterMeta } from '../starters'
import { ApiError, errorMessage } from '../api'
import circuitImg from '../art/circuit.webp'
import robotImg from '../art/robot.webp'
import blocksImg from '../art/blocks.webp'
import espImg from '../art/esp.webp'
import industrialImg from '../art/industrial.webp'
import bookImg from '../art/book.webp'
import roverImg from '../art/rover.webp'

export const ART = {
  rover: roverImg,
  circuit: circuitImg,
  robot: robotImg,
  blocks: blocksImg,
  esp: espImg,
  industrial: industrialImg,
  book: bookImg,
}

export function courseCover(course: Pick<CourseRow, 'courseId' | 'title'>) {
  const edition = courseEditions.find((item) => item.courseId === course.courseId)
  const products = new Set(edition?.chapters[0]?.design.products ?? [])
  if (products.has('industrial-lab')) return ART.industrial
  if (products.has('circuit-lab')) return ART.circuit
  if (products.has('robot-lab')) return ART.rover
  if (products.has('microblocks-lab')) return ART.blocks
  if (products.has('esp32-lab')) return ART.esp
  if (course.title.includes('机械臂') || course.title.includes('分拣') || course.title.includes('工业')) {
    return ART.industrial
  }
  if (course.title.includes('循迹') || course.title.includes('小车')) return ART.rover
  if (course.title.includes('ESP32') || course.title.includes('调光') || course.title.includes('电路')) {
    return ART.circuit
  }
  if (course.title.includes('MicroBlocks') || course.title.includes('积木')) return ART.blocks
  return ART.book
}

export interface ProductMeta {
  id: ProductId
  label: string
  description: string
  image: string
  starterId?: string
}

export const PRODUCT_META: Record<ProductId, ProductMeta> = {
  'circuit-lab': {
    id: 'circuit-lab',
    label: '电路实验室',
    description: '搭建电路、连接元件，测量电流与电压。',
    image: circuitImg,
    starterId: 'circuit',
  },
  'robot-lab': {
    id: 'robot-lab',
    label: '机器人实验室',
    description: '装配机器人结构与传动，开展运动与传感器仿真。',
    image: robotImg,
    starterId: 'robot',
  },
  'microblocks-lab': {
    id: 'microblocks-lab',
    label: 'MicroBlocks',
    description: '使用积木编程控制虚拟硬件。',
    image: blocksImg,
    starterId: 'robot',
  },
  'esp32-lab': {
    id: 'esp32-lab',
    label: 'ESP32 实验室',
    description: '虚拟接线、运行程序并观察采样曲线。',
    image: espImg,
    starterId: 'circuit',
  },
  'industrial-lab': {
    id: 'industrial-lab',
    label: '工业实验室',
    description: '仿真工业设备、机械结构与工艺过程。',
    image: industrialImg,
    starterId: 'industrial',
  },
  course: {
    id: 'course',
    label: '3D 数字教材',
    description: '交互式三维教材与结构认知。',
    image: bookImg,
  },
}

export const PRODUCT_ORDER: readonly ProductId[] = [
  'circuit-lab',
  'robot-lab',
  'microblocks-lab',
  'esp32-lab',
  'industrial-lab',
  'course',
]

export type MembershipDraft = { loginId: string; relation: 'student' | 'teacher' }
export type AssignmentRow = ApiRoutes['GET /assignments']['output']['items'][number]
export type AssignmentProjectRow = ApiRoutes['GET /assignments/:id/projects']['output']['items'][number]
export type CourseRow = ApiRoutes['GET /courses']['output']['items'][number]

export const LAB_PRODUCTS: readonly ProductId[] = PRODUCT_ORDER.filter((id) => id !== 'course')

export const LANGUAGE_PRODUCTS: Record<Language, readonly ProductId[]> = {
  blocks: ['esp32-lab', 'microblocks-lab'],
  micropython: ['esp32-lab'],
  arduino: ['esp32-lab'],
}

export function starterRequiredProducts(starter: Pick<StarterMeta, 'design'>): ProductId[] {
  const required = new Set(starter.design.products)
  for (const program of starter.design.programs) {
    for (const product of LANGUAGE_PRODUCTS[program.activeLanguage]) required.add(product)
  }
  return PRODUCT_ORDER.filter((id) => required.has(id))
}

export function starterAllowed(
  starter: Pick<StarterMeta, 'design'>,
  entitled: readonly ProductId[],
): boolean {
  return starterRequiredProducts(starter).every((id) => entitled.includes(id))
}

export function normalizeLabSelection(
  selected: readonly ProductId[],
  entitled: readonly ProductId[],
): ProductId[] {
  const enabled = new Set<ProductId>()
  for (const id of LAB_PRODUCTS) {
    if (!selected.includes(id) || !entitled.includes(id)) continue
    if (id === 'microblocks-lab' && !entitled.includes('esp32-lab')) continue
    enabled.add(id)
  }
  if (enabled.has('microblocks-lab')) enabled.add('esp32-lab')
  return LAB_PRODUCTS.filter((id) => enabled.has(id))
}

export function initialLabSelection(
  entitled: readonly ProductId[],
  initialProductId: ProductId | null = null,
): ProductId[] {
  const isSelectable = (id: ProductId) =>
    entitled.includes(id) && (id !== 'microblocks-lab' || entitled.includes('esp32-lab'))
  if (
    initialProductId !== null &&
    LAB_PRODUCTS.includes(initialProductId) &&
    isSelectable(initialProductId)
  ) {
    return normalizeLabSelection([initialProductId], entitled)
  }
  const fallback = LAB_PRODUCTS.find(isSelectable)
  return fallback ? normalizeLabSelection([fallback], entitled) : []
}

export function labSelectionPreview(
  selected: readonly ProductId[],
  entitled: readonly ProductId[],
): ProductMeta | null {
  const id =
    selected[0] ??
    LAB_PRODUCTS.find(
      (item) =>
        entitled.includes(item) &&
        (item !== 'microblocks-lab' || entitled.includes('esp32-lab')),
    ) ??
    LAB_PRODUCTS.find((item) => entitled.includes(item))
  return id ? PRODUCT_META[id] : null
}

export function allowedAssignmentLanguages(
  designProducts: readonly ProductId[],
  entitledProducts: readonly ProductId[],
): AssignmentPolicy['language'][] {
  const enabled = new Set(
    designProducts.filter((id) => entitledProducts.includes(id)),
  )
  const options: AssignmentPolicy['language'][] = ['free']
  if (enabled.has('esp32-lab') && enabled.has('microblocks-lab')) options.push('blocks')
  if (enabled.has('esp32-lab')) options.push('micropython', 'arduino')
  return options
}

export function createBlankDesign(
  depth: Depth,
  products: readonly ProductId[],
): ExperimentDesign {
  return {
    schemaVersion: 1,
    depth,
    products: [...products],
    devices: [],
    connections: [],
    programs: [],
    initial: { environment: {}, deviceState: {} },
    assets: [],
  }
}

export const ROLE_LABELS: Record<SchoolRole, string> = {
  student: '学生',
  teacher: '教师',
  'school-admin': '院校管理员',
}

export const ROLE_ORDER: readonly SchoolRole[] = ['student', 'teacher', 'school-admin']

export const DEPTH_LABELS: Record<Depth, string> = {
  basic: '基础',
  standard: '标准',
  advanced: '进阶',
}

export const LANGUAGE_LABELS: Record<Language | 'free', string> = {
  free: '不限语言',
  blocks: '积木',
  micropython: 'MicroPython',
  arduino: 'Arduino',
}

export const ASSISTANT_MODE_LABELS: Record<AssignmentPolicy['assistantMode'], string> = {
  off: '关闭',
  guide: '仅指导',
  full: '完整（可指导与操作）',
}

export const CRITERION_KIND_LABELS: Record<Criterion['kind'], string> = {
  manual: '人工评价',
  design: '设计检查',
  simulation: '仿真测评',
}

export const OPERATOR_LABELS: Record<CriterionCheck['operator'], string> = {
  is: '等于',
  lte: '不大于',
  gte: '不小于',
  within: '容差范围内',
}

export const PROJECT_STATUS_LABELS: Record<ProjectSummary['status'], string> = {
  editable: '可编辑',
  submitted: '已提交',
}

export function productLabel(id: ProductId) {
  return PRODUCT_META[id].label
}

export function productNames(ids: readonly ProductId[]) {
  return ids.map(productLabel).join('、')
}

export function roleLabel(role: string) {
  return (ROLE_LABELS as Record<string, string>)[role] ?? role
}

export function primaryRoleLabel(roles: readonly string[]) {
  if (roles.includes('school-admin')) return ROLE_LABELS['school-admin']
  if (roles.includes('teacher')) return ROLE_LABELS.teacher
  if (roles.includes('student')) return ROLE_LABELS.student
  return roles.map(roleLabel).join('、')
}

export function avatarChar(roles: readonly string[]) {
  const label = primaryRoleLabel(roles)
  return label.slice(0, 1)
}

export function formatDateTime(iso: string) {
  const date = new Date(iso)
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function formatTimeMs(ms: number) {
  return formatDateTime(new Date(ms).toISOString())
}

export function formatDuration(ms: number) {
  if (ms <= 0) return '已到期'
  if (ms < 60_000) return `${Math.max(1, Math.ceil(ms / 1000))} 秒`
  const totalMinutes = Math.floor(ms / 60_000)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`
  return `${Math.max(1, minutes)} 分钟`
}

export type CourseNameResolver = (courseId: string) => string | undefined

export function serviceLabel(id: string) {
  if (id === 'ai-review') return 'AI 辅助批阅'
  return '其他增值服务'
}

export function grantItemLabel(item: GrantItem, courseName?: CourseNameResolver) {
  switch (item.kind) {
    case 'product':
      return `产品 · ${productLabel(item.id)}`
    case 'course':
      return `课程 · ${courseName?.(item.id) ?? '课程资源'}`
    case 'service':
      return `服务 · ${serviceLabel(item.id)}`
    case 'bundle':
      return '套餐授权'
  }
}

export function rightsText(rights: EntitlementSet, courseName?: CourseNameResolver) {
  const parts: string[] = []
  if (rights.products.length > 0) parts.push(`产品：${productNames(rights.products)}`)
  if (rights.courses.length > 0) {
    const names = rights.courses.map((id) => courseName?.(id) ?? '课程资源')
    parts.push(`课程：${names.join('、')}`)
  }
  if (rights.services.length > 0) {
    parts.push(`服务：${rights.services.map(serviceLabel).join('、')}`)
  }
  return parts.length > 0 ? parts.join(' · ') : '无附加权益'
}

export function splitLines(text: string) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

export function splitPartPath(text: string) {
  return text
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

export function newId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`
}

export function reportApiError(cause: unknown): string {
  if (cause instanceof ApiError) {
    if (cause.status === 401) {
      const next = `${location.pathname}${location.search}`
      location.assign(`/login?next=${encodeURIComponent(next)}`)
      return '会话已失效，正在返回登录页。'
    }
    if (cause.detail.missingProducts && cause.detail.missingProducts.length > 0) {
      const names = cause.detail.missingProducts.map(productLabel).join('、')
      return `${cause.detail.message}（需要开通：${names}）`
    }
    if (cause.detail.missingCourses && cause.detail.missingCourses.length > 0) {
      return `${cause.detail.message}（需要开通对应课程资源）`
    }
    if (cause.detail.missingServices && cause.detail.missingServices.length > 0) {
      return `${cause.detail.message}（需要开通：${cause.detail.missingServices.map(serviceLabel).join('、')}）`
    }
    if (cause.detail.errors && cause.detail.errors.length > 0) {
      const details = cause.detail.errors.map((item) => item.message).join('；')
      return `${cause.detail.message}（${details}）`
    }
    if (cause.detail.currentRevision !== undefined) {
      return `${cause.detail.message}（当前修订 ${cause.detail.currentRevision}）`
    }
    return cause.detail.message
  }
  return errorMessage(cause)
}

export interface AccessPayload<T> {
  data: T
  accessUntil: number | null
}

export function earliestAccess(...values: Array<number | null | undefined>): number | null {
  let earliest: number | null = null
  for (const value of values) {
    if (value === null || value === undefined) continue
    if (earliest === null || value < earliest) earliest = value
  }
  return earliest
}

export function useAccessData<T>(loader: () => Promise<AccessPayload<T>>) {
  const data = ref<T | null>(null) as Ref<T | null>
  const loading = ref(false)
  const error = ref('')
  const accessUntil = ref<number | null>(null)
  const expired = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  let sequence = 0

  function clearTimer() {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  function expireIfDue() {
    const deadline = accessUntil.value
    if (deadline !== null && Date.now() >= deadline) {
      expired.value = true
      data.value = null
      clearTimer()
    }
  }

  function schedule() {
    clearTimer()
    const deadline = accessUntil.value
    if (deadline === null) return
    const delay = deadline - Date.now()
    if (delay <= 0) {
      expireIfDue()
      return
    }
    timer = setTimeout(() => {
      timer = undefined
      expireIfDue()
      if (!expired.value) schedule()
    }, Math.min(delay, 2_147_000_000))
  }

  async function load() {
    const token = ++sequence
    loading.value = true
    error.value = ''
    expired.value = false
    try {
      const result = await loader()
      if (token !== sequence) return
      data.value = result.data
      accessUntil.value = result.accessUntil
      expired.value = false
      schedule()
    } catch (cause) {
      if (token !== sequence) return
      error.value = reportApiError(cause)
    } finally {
      if (token === sequence) loading.value = false
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') expireIfDue()
  }

  document.addEventListener('visibilitychange', onVisibilityChange)
  onBeforeUnmount(() => {
    sequence += 1
    clearTimer()
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })

  function noteAccessUntil(until: number | null) {
    const deadline = earliestAccess(accessUntil.value, until)
    if (deadline === accessUntil.value) return
    accessUntil.value = deadline
    schedule()
  }

  return { data, loading, error, accessUntil, expired, load, noteAccessUntil }
}

export async function collectAll<T>(
  fetchPage: (query: PageQuery) => Promise<{ data: Page<T>; accessUntil: number | null }>,
): Promise<{ items: T[]; accessUntil: number | null }> {
  const items: T[] = []
  let accessUntil: number | null = null
  let cursor: string | undefined
  for (;;) {
    const query: PageQuery = { limit: 100 }
    if (cursor !== undefined) query.cursor = cursor
    const result = await fetchPage(query)
    items.push(...result.data.items)
    accessUntil = earliestAccess(accessUntil, result.accessUntil)
    if (result.data.nextCursor === undefined) break
    cursor = result.data.nextCursor
  }
  return { items, accessUntil }
}

export function useClock(intervalMs = 30_000) {
  const now = ref(Date.now())
  const timer = setInterval(() => {
    now.value = Date.now()
  }, intervalMs)
  onBeforeUnmount(() => clearInterval(timer))
  return now
}
