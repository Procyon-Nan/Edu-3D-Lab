import type { ApiRoutes } from '@edu/contracts'
import {
  parseClassImport,
  parseCourseDraft,
  parseDeviceDraft,
  parseDraftWrite,
  parseExperimentTemplate,
  parseGradeWrite,
  parseGrantPeriodWrite,
  parseGrantRequest,
  parseProjectWrite,
  parseSubmitProject,
  parseToolResult,
  parseTurnRequest,
} from '@edu/contracts'
import {
  accountUpdate,
  accountsImport,
  agentConversationsQuery,
  assignmentsQuery,
  conversationCreate,
  courseOpen,
  courseVersionQuery,
  credentials,
  deviceAssetUpload,
  deviceAssetsQuery,
  modelAssignmentsWrite,
  modelProviderCreate,
  modelProviderUpdate,
  noInput,
  pageQuery,
  platformAccountCreate,
  platformAccountRoles,
  projectsQuery,
  projectCreate,
  projectCopy,
  reportQuery,
  reportUpload,
  reviewRequest,
  revisionRequest,
  schoolLogin,
  templatePublish,
  tenantCreate,
  type InputParser,
} from '../validation/input'

export type RouteKey = keyof ApiRoutes
export type SuccessStatus = 200 | 201 | 202 | 204

export interface RouteSpec<K extends RouteKey> {
  readonly parse: InputParser<ApiRoutes[K]['input']>
  readonly status: SuccessStatus
  readonly stream?: boolean
}

export type ApiRouteTable = {
  readonly [K in RouteKey]: RouteSpec<K>
}

export const API_ROUTES: ApiRouteTable = {
  'GET /platform/setup': { parse: noInput, status: 200 },
  'POST /platform/setup': { parse: credentials, status: 201 },
  'GET /platform/accounts': { parse: pageQuery, status: 200 },
  'POST /platform/accounts': { parse: platformAccountCreate, status: 201 },
  'PUT /platform/accounts/:id/roles': { parse: platformAccountRoles, status: 200 },
  'GET /platform/tenants': { parse: pageQuery, status: 200 },
  'POST /platform/tenants': { parse: tenantCreate, status: 201 },
  'GET /accounts': { parse: pageQuery, status: 200 },
  'POST /accounts/import': { parse: accountsImport, status: 201 },
  'PUT /accounts/:id': { parse: accountUpdate, status: 200 },
  'POST /platform/session': { parse: credentials, status: 200 },
  'GET /platform/session': { parse: noInput, status: 200 },
  'DELETE /platform/session': { parse: noInput, status: 204 },
  'GET /platform/ai/providers': { parse: noInput, status: 200 },
  'POST /platform/ai/providers': { parse: modelProviderCreate, status: 201 },
  'PUT /platform/ai/providers/:id': { parse: modelProviderUpdate, status: 200 },
  'GET /platform/ai/models': { parse: noInput, status: 200 },
  'PUT /platform/ai/models': { parse: modelAssignmentsWrite, status: 200 },
  'GET /platform/tenants/:tenantId/grants': { parse: pageQuery, status: 200 },
  'POST /platform/tenants/:tenantId/grants': {
    parse: ({ body }) => parseGrantRequest(body),
    status: 201,
  },
  'PUT /platform/tenants/:tenantId/grants/:grantId/period': {
    parse: ({ body }) => parseGrantPeriodWrite(body),
    status: 200,
  },
  'GET /platform/device-assets': { parse: deviceAssetsQuery, status: 200 },
  'GET /platform/device-assets/:id/versions/:version': { parse: noInput, status: 200 },
  'POST /platform/device-assets': { parse: deviceAssetUpload, status: 201 },
  'GET /platform/devices': { parse: pageQuery, status: 200 },
  'POST /platform/devices': { parse: ({ body }) => parseDeviceDraft(body), status: 201 },
  'GET /platform/devices/:id': { parse: noInput, status: 200 },
  'PUT /platform/devices/:id': {
    parse: ({ body }) => parseDraftWrite(body, parseDeviceDraft),
    status: 200,
  },
  'POST /platform/devices/:id/publish': { parse: revisionRequest, status: 202 },
  'GET /platform/device-publications/:id': { parse: noInput, status: 200 },
  'GET /platform/courses': { parse: pageQuery, status: 200 },
  'GET /platform/courses/:id': { parse: noInput, status: 200 },
  'POST /platform/courses': { parse: ({ body }) => parseCourseDraft(body), status: 201 },
  'PUT /platform/courses/:id': {
    parse: ({ body }) => parseDraftWrite(body, parseCourseDraft),
    status: 200,
  },
  'POST /platform/courses/:id/publish': { parse: revisionRequest, status: 201 },
  'POST /session': { parse: schoolLogin, status: 200 },
  'GET /session': { parse: noInput, status: 200 },
  'DELETE /session': { parse: noInput, status: 204 },
  'GET /entitlements': { parse: noInput, status: 200 },
  'GET /classes': { parse: pageQuery, status: 200 },
  'GET /classes/:id/members': { parse: pageQuery, status: 200 },
  'DELETE /classes/:id/teachers/:memberId': { parse: noInput, status: 204 },
  'POST /classes/import': { parse: ({ body }) => parseClassImport(body), status: 201 },
  'GET /assignments': { parse: assignmentsQuery, status: 200 },
  'GET /assignments/:id/projects': { parse: pageQuery, status: 200 },
  'GET /templates': { parse: pageQuery, status: 200 },
  'GET /templates/:id': { parse: noInput, status: 200 },
  'POST /templates': { parse: ({ body }) => parseExperimentTemplate(body), status: 201 },
  'PUT /templates/:id': {
    parse: ({ body }) => parseDraftWrite(body, parseExperimentTemplate),
    status: 200,
  },
  'POST /templates/:id/publish': { parse: templatePublish, status: 201 },
  'GET /devices': { parse: pageQuery, status: 200 },
  'GET /courses': { parse: pageQuery, status: 200 },
  'GET /courses/:id': { parse: courseVersionQuery, status: 200 },
  'POST /courses/:id/chapters/:chapterId/open': { parse: courseOpen, status: 200 },
  'GET /assets/:id/versions/:version': { parse: noInput, status: 200 },
  'GET /projects': { parse: projectsQuery, status: 200 },
  'POST /projects': { parse: projectCreate, status: 201 },
  'GET /projects/:id': { parse: noInput, status: 200 },
  'PUT /projects/:id': { parse: ({ body }) => parseProjectWrite(body), status: 200 },
  'POST /projects/:id/report': { parse: reportUpload, status: 201 },
  'GET /projects/:id/report': { parse: reportQuery, status: 200 },
  'POST /projects/:id/submit': { parse: ({ body }) => parseSubmitProject(body), status: 200 },
  'POST /projects/:id/copy': { parse: projectCopy, status: 201 },
  'POST /projects/:id/review': { parse: reviewRequest, status: 202 },
  'GET /reviews/:id': { parse: noInput, status: 200 },
  'PUT /projects/:id/grade': { parse: ({ body }) => parseGradeWrite(body), status: 200 },
  'GET /projects/:id/grade': { parse: noInput, status: 200 },
  'GET /agent/conversations': { parse: agentConversationsQuery, status: 200 },
  'POST /agent/conversations': { parse: conversationCreate, status: 201 },
  'GET /agent/conversations/:id/turns': { parse: pageQuery, status: 200 },
  'DELETE /agent/conversations/:id': { parse: noInput, status: 204 },
  'POST /agent/turns': {
    parse: ({ body }) => parseTurnRequest(body),
    status: 200,
    stream: true,
  },
  'POST /agent/turns/:id/results': {
    parse: ({ body }) => parseToolResult(body),
    status: 204,
  },
  'POST /agent/turns/:id/cancel': { parse: noInput, status: 200 },
}

export interface MatchedRoute {
  readonly key: RouteKey
  readonly params: Record<string, string>
}

interface CompiledRoute {
  readonly key: RouteKey
  readonly method: string
  readonly pattern: RegExp
  readonly paramNames: string[]
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function compileRoute(key: RouteKey): CompiledRoute {
  const separator = key.indexOf(' ')
  const method = key.slice(0, separator)
  const path = key.slice(separator + 1)
  const paramNames: string[] = []
  let pattern = '^'
  for (const segment of path.split('/').slice(1)) {
    if (segment.startsWith(':')) {
      paramNames.push(segment.slice(1))
      pattern += '/([^/]+)'
    } else {
      pattern += `/${escapeRegExp(segment)}`
    }
  }
  pattern += '$'
  return { key, method, pattern: new RegExp(pattern), paramNames }
}

const COMPILED_ROUTES = (Object.keys(API_ROUTES) as RouteKey[]).map(compileRoute)

export function matchApiRoute(method: string, path: string): MatchedRoute | undefined {
  const upperMethod = method.toUpperCase()
  for (const route of COMPILED_ROUTES) {
    if (route.method !== upperMethod) continue
    const match = route.pattern.exec(path)
    if (match === null) continue
    const params: Record<string, string> = {}
    route.paramNames.forEach((name, index) => {
      params[name] = decodeURIComponent(match[index + 1] ?? '')
    })
    return { key: route.key, params }
  }
  return undefined
}

export function routeSessionScope(key: RouteKey): 'platform' | 'school' {
  const separator = key.indexOf(' ')
  return key.slice(separator + 1).startsWith('/platform/') ? 'platform' : 'school'
}
