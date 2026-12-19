import {
  ASSET_KINDS,
  ContractError,
  PLATFORM_ROLES,
  SCHOOL_ROLES,
  parseAssistantTarget,
  parseConversationView,
  parseModelAssignmentsView,
  parseModelProviderConfig,
  parsePageQuery,
  parseProjectWrite,
  parseReportRef,
  type ApiRoutes,
  type ModelProviderConfig,
  type PageQuery,
  type SchoolRole,
} from '@edu/contracts'

export interface RequestPayload {
  readonly query: Record<string, unknown>
  readonly body: unknown
  readonly file: File | undefined
}

export type InputParser<T> = (payload: RequestPayload) => T

function joinPath(base: string, key: string): string {
  return base === '' ? key : `${base}.${key}`
}

function indexPath(base: string, index: number): string {
  return `${base}[${index}]`
}

function fail(path: string, message: string): never {
  throw new ContractError('INVALID_INPUT', message, path === '' ? undefined : path)
}

function expectObject(value: unknown, path = ''): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(path, '必须是对象')
  }
  return value as Record<string, unknown>
}

function expectArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) {
    fail(path, '必须是数组')
  }
  return value
}

function expectString(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    fail(path, '必须是字符串')
  }
  return value
}

function expectBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') {
    fail(path, '必须是布尔值')
  }
  return value
}

function expectNonNegativeInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail(path, '必须是整数')
  }
  if (value < 0) {
    fail(path, '必须是非负整数')
  }
  return value
}

function expectEnum<T extends string>(value: unknown, path: string, values: readonly T[]): T {
  const text = expectString(value, path)
  if (!(values as readonly string[]).includes(text)) {
    fail(path, `必须是以下值之一：${values.join(' | ')}`)
  }
  return text as T
}

function expectKeys(
  object: Record<string, unknown>,
  required: readonly string[],
  allowed: readonly string[],
  path = '',
): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      fail(joinPath(path, key), '不允许的字段')
    }
  }
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(object, key)) {
      fail(joinPath(path, key), '缺少必填字段')
    }
  }
}

function expectRoleList<T extends string>(value: unknown, path: string, allowed: readonly T[]): T[] {
  return expectArray(value, path).map((item, index) =>
    expectEnum(item, indexPath(path, index), allowed),
  )
}

function parseCredentials(value: unknown, path = ''): { loginId: string; password: string } {
  const object = expectObject(value, path)
  expectKeys(object, ['loginId', 'password'], ['loginId', 'password'], path)
  return {
    loginId: expectString(object.loginId, joinPath(path, 'loginId')),
    password: expectString(object.password, joinPath(path, 'password')),
  }
}

function expectFile(file: File | undefined): File {
  if (file === undefined) {
    fail('file', '缺少上传文件')
  }
  return file
}

export function noInput(): undefined {
  return undefined
}

export function credentials({ body }: RequestPayload): ApiRoutes['POST /platform/setup']['input'] {
  return parseCredentials(body)
}

export function schoolLogin({ body }: RequestPayload): ApiRoutes['POST /session']['input'] {
  const object = expectObject(body)
  expectKeys(
    object,
    ['schoolCode', 'loginId', 'password'],
    ['schoolCode', 'loginId', 'password'],
  )
  return {
    schoolCode: expectString(object.schoolCode, 'schoolCode'),
    loginId: expectString(object.loginId, 'loginId'),
    password: expectString(object.password, 'password'),
  }
}

export function platformAccountCreate({
  body,
}: RequestPayload): ApiRoutes['POST /platform/accounts']['input'] {
  const object = expectObject(body)
  expectKeys(object, ['loginId', 'password', 'roles'], ['loginId', 'password', 'roles'])
  return {
    loginId: expectString(object.loginId, 'loginId'),
    password: expectString(object.password, 'password'),
    roles: expectRoleList(object.roles, 'roles', PLATFORM_ROLES),
  }
}

export function platformAccountRoles({
  body,
}: RequestPayload): ApiRoutes['PUT /platform/accounts/:id/roles']['input'] {
  const object = expectObject(body)
  expectKeys(object, ['roles'], ['roles'])
  return { roles: expectRoleList(object.roles, 'roles', PLATFORM_ROLES) }
}

export function tenantCreate({ body }: RequestPayload): ApiRoutes['POST /platform/tenants']['input'] {
  const object = expectObject(body)
  expectKeys(object, ['schoolCode', 'name', 'admin'], ['schoolCode', 'name', 'admin'])
  return {
    schoolCode: expectString(object.schoolCode, 'schoolCode'),
    name: expectString(object.name, 'name'),
    admin: parseCredentials(object.admin, 'admin'),
  }
}

export function accountsImport({
  body,
}: RequestPayload): ApiRoutes['POST /accounts/import']['input'] {
  const object = expectObject(body)
  expectKeys(object, ['accounts'], ['accounts'])
  const items = expectArray(object.accounts, 'accounts')
  return {
    accounts: items.map((item, index) => {
      const path = indexPath('accounts', index)
      const entry = expectObject(item, path)
      expectKeys(entry, ['loginId', 'password', 'roles'], ['loginId', 'password', 'roles'], path)
      return {
        loginId: expectString(entry.loginId, joinPath(path, 'loginId')),
        password: expectString(entry.password, joinPath(path, 'password')),
        roles: expectRoleList(entry.roles, joinPath(path, 'roles'), SCHOOL_ROLES) as SchoolRole[],
      }
    }),
  }
}

export function accountUpdate({ body }: RequestPayload): ApiRoutes['PUT /accounts/:id']['input'] {
  const object = expectObject(body)
  expectKeys(
    object,
    ['loginId', 'enabled', 'roles'],
    ['loginId', 'enabled', 'roles', 'password'],
  )
  const input: ApiRoutes['PUT /accounts/:id']['input'] = {
    loginId: expectString(object.loginId, 'loginId'),
    enabled: expectBoolean(object.enabled, 'enabled'),
    roles: expectRoleList(object.roles, 'roles', SCHOOL_ROLES) as SchoolRole[],
  }
  if (Object.prototype.hasOwnProperty.call(object, 'password')) {
    input.password = expectString(object.password, 'password')
  }
  return input
}

function parseProviderFields(object: Record<string, unknown>): ModelProviderConfig {
  return parseModelProviderConfig({
    name: object.name,
    baseUrl: object.baseUrl,
    modelIds: object.modelIds,
  })
}

export function modelProviderCreate({
  body,
}: RequestPayload): ApiRoutes['POST /platform/ai/providers']['input'] {
  const object = expectObject(body)
  expectKeys(
    object,
    ['name', 'baseUrl', 'modelIds', 'apiKey'],
    ['name', 'baseUrl', 'modelIds', 'apiKey'],
  )
  return {
    ...parseProviderFields(object),
    apiKey: expectString(object.apiKey, 'apiKey'),
  }
}

export function modelProviderUpdate({
  body,
}: RequestPayload): ApiRoutes['PUT /platform/ai/providers/:id']['input'] {
  const object = expectObject(body)
  expectKeys(
    object,
    ['name', 'baseUrl', 'modelIds', 'expectedRevision'],
    ['name', 'baseUrl', 'modelIds', 'expectedRevision', 'apiKey'],
  )
  const input: ApiRoutes['PUT /platform/ai/providers/:id']['input'] = {
    ...parseProviderFields(object),
    expectedRevision: expectNonNegativeInteger(object.expectedRevision, 'expectedRevision'),
  }
  if (Object.prototype.hasOwnProperty.call(object, 'apiKey')) {
    input.apiKey = expectString(object.apiKey, 'apiKey')
  }
  return input
}

export function modelAssignmentsWrite({
  body,
}: RequestPayload): ApiRoutes['PUT /platform/ai/models']['input'] {
  const object = expectObject(body)
  expectKeys(object, ['expectedRevision', 'assignments'], ['expectedRevision', 'assignments'])
  const view = parseModelAssignmentsView({ revision: 0, assignments: object.assignments })
  if (view.assignments === null) {
    fail('assignments', '必须是对象')
  }
  return {
    expectedRevision: expectNonNegativeInteger(object.expectedRevision, 'expectedRevision'),
    assignments: view.assignments,
  }
}

export function revisionRequest({
  body,
}: RequestPayload): ApiRoutes['POST /platform/courses/:id/publish']['input'] {
  const object = expectObject(body)
  expectKeys(object, ['expectedRevision', 'requestId'], ['expectedRevision', 'requestId'])
  return {
    expectedRevision: expectNonNegativeInteger(object.expectedRevision, 'expectedRevision'),
    requestId: expectString(object.requestId, 'requestId'),
  }
}

export function templatePublish({
  body,
}: RequestPayload): ApiRoutes['POST /templates/:id/publish']['input'] {
  const object = expectObject(body)
  expectKeys(
    object,
    ['classId', 'expectedRevision', 'requestId'],
    ['classId', 'expectedRevision', 'requestId'],
  )
  return {
    classId: expectString(object.classId, 'classId'),
    expectedRevision: expectNonNegativeInteger(object.expectedRevision, 'expectedRevision'),
    requestId: expectString(object.requestId, 'requestId'),
  }
}

export function deviceAssetUpload({
  body,
  file,
}: RequestPayload): ApiRoutes['POST /platform/device-assets']['input'] {
  const object = body === undefined ? {} : expectObject(body)
  expectKeys(object, ['kind', 'title'], ['kind', 'title'])
  return {
    kind: expectEnum(object.kind, 'kind', ['visual'] as const),
    title: expectString(object.title, 'title'),
    file: expectFile(file),
  }
}

export function reportUpload({
  file,
}: RequestPayload): ApiRoutes['POST /projects/:id/report']['input'] {
  return { file: expectFile(file) }
}

function projectTitle(input: unknown): string {
  const title = expectString(input, 'title').trim()
  if (!title) fail('title', '请填写项目名称')
  return title
}

export function projectCopy({ body }: RequestPayload): ApiRoutes['POST /projects/:id/copy']['input'] {
  const object = expectObject(body)
  const keys = ['expectedRevision', 'requestId', 'title']
  expectKeys(object, keys, keys)
  return {
    title: projectTitle(object.title),
    expectedRevision: expectNonNegativeInteger(object.expectedRevision, 'expectedRevision'),
    requestId: expectString(object.requestId, 'requestId'),
  }
}

export function projectCreate({ body }: RequestPayload): ApiRoutes['POST /projects']['input'] {
  const object = expectObject(body)
  expectKeys(object, ['title', 'design'], ['title', 'design'])
  const write = parseProjectWrite({ expectedRevision: 0, design: object.design })
  return { title: projectTitle(object.title), design: write.design }
}

export function reviewRequest({
  body,
}: RequestPayload): ApiRoutes['POST /projects/:id/review']['input'] {
  const object = expectObject(body)
  expectKeys(object, ['requestId'], ['requestId'])
  return { requestId: expectString(object.requestId, 'requestId') }
}

export function conversationCreate({
  body,
}: RequestPayload): ApiRoutes['POST /agent/conversations']['input'] {
  const object = expectObject(body)
  expectKeys(object, ['target', 'requestId'], ['target', 'requestId'])
  const view = parseConversationView({
    conversationId: 'validation',
    target: object.target,
    title: '',
    updatedAt: '2000-01-01T00:00:00Z',
  })
  return {
    target: view.target,
    requestId: expectString(object.requestId, 'requestId'),
  }
}

export function pageQuery({ query }: RequestPayload): PageQuery {
  return parsePageQuery(query)
}

const PAGE_QUERY_KEYS = new Set(['cursor', 'limit'])

function splitPageQuery(
  query: Record<string, unknown>,
  extraKeys: readonly string[],
): { page: PageQuery; extra: Record<string, unknown> } {
  const allowed = new Set([...PAGE_QUERY_KEYS, ...extraKeys])
  for (const key of Object.keys(query)) {
    if (!allowed.has(key)) {
      fail(key, '不允许的字段')
    }
  }
  const pageInput: Record<string, unknown> = {}
  const extra: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(query)) {
    if (PAGE_QUERY_KEYS.has(key)) {
      pageInput[key] = value
    } else {
      extra[key] = value
    }
  }
  return { page: parsePageQuery(pageInput), extra }
}

export function deviceAssetsQuery({
  query,
}: RequestPayload): ApiRoutes['GET /platform/device-assets']['input'] {
  const { page, extra } = splitPageQuery(query, ['kind'])
  return { ...page, kind: expectEnum(extra.kind, 'kind', ASSET_KINDS) }
}

export function assignmentsQuery({
  query,
}: RequestPayload): ApiRoutes['GET /assignments']['input'] {
  const { page, extra } = splitPageQuery(query, ['classId'])
  const input: ApiRoutes['GET /assignments']['input'] = { ...page }
  if (Object.prototype.hasOwnProperty.call(extra, 'classId')) {
    input.classId = expectString(extra.classId, 'classId')
  }
  return input
}

const PROJECT_STATUS_VALUES = [
  'editable',
  'submitted',
] as const satisfies readonly ApiRoutes['GET /projects']['input']['status'][]

export function projectsQuery({
  query,
}: RequestPayload): ApiRoutes['GET /projects']['input'] {
  const { page, extra } = splitPageQuery(query, ['status'])
  const input: ApiRoutes['GET /projects']['input'] = { ...page }
  if (Object.prototype.hasOwnProperty.call(extra, 'status')) {
    input.status = expectEnum(extra.status, 'status', PROJECT_STATUS_VALUES)
  }
  return input
}

export function agentConversationsQuery({
  query,
}: RequestPayload): ApiRoutes['GET /agent/conversations']['input'] {
  const { page, extra } = splitPageQuery(query, ['kind', 'projectId', 'templateId'])
  const target = parseAssistantTarget(extra)
  if (target.kind === 'project') {
    return { ...page, kind: 'project', projectId: target.projectId }
  }
  return { ...page, kind: 'template', templateId: target.templateId }
}

export function courseVersionQuery({
  query,
}: RequestPayload): ApiRoutes['GET /courses/:id']['input'] {
  for (const key of Object.keys(query)) {
    if (key !== 'version') {
      fail(key, '不允许的字段')
    }
  }
  return { version: expectString(query.version, 'version') }
}

export function courseOpen({
  body,
}: RequestPayload): ApiRoutes['POST /courses/:id/chapters/:chapterId/open']['input'] {
  const object = expectObject(body)
  expectKeys(object, ['version'], ['version'])
  return { version: expectString(object.version, 'version') }
}

export function reportQuery({
  query,
}: RequestPayload): ApiRoutes['GET /projects/:id/report']['input'] {
  return parseReportRef(query)
}
