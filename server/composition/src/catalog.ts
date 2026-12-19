import type { EntitlementSet } from '@edu/contracts'
import { createCatalog } from '@edu/server-catalog'
import type { ApiHandlers, RequestContext } from './http'
import type { PlatformScope, Requests, SchoolScope } from './requests'
import type { Runtime } from './server'

export function schoolResources(scope: SchoolScope, runtime: Runtime, ctx?: RequestContext) {
  const { db, actor, grants } = scope
  let until: string | null = null
  async function checkAccess(required: EntitlementSet) {
    const access = await grants.checkAccess(actor, required)
    const deadline = access.accessUntil
    if (access.allowed && deadline && (!until || Date.parse(deadline) < Date.parse(until))) {
      until = deadline
      ctx?.setAccessUntil(until)
    }
    return access
  }
  const catalog = createCatalog(db, actor, {
    storage: runtime.storage,
    access: (_, required) => checkAccess(required)
  })
  return { catalog, entitlements: { checkAccess } }
}

export function catalogHandlers({ platform, school }: Requests, runtime: Runtime) {
  function author({ db, actor, grants }: PlatformScope) {
    return createCatalog(db, actor, {
      storage: runtime.storage,
      access: (member, required) => grants.checkAccess(member, required)
    })
  }

  return {
    'GET /platform/device-assets': (ctx, query) => platform(ctx, scope =>
      author(scope).listDeviceAssets(query)
    ),
    'GET /platform/device-assets/:id/versions/:version': ctx => platform(ctx, scope =>
      author(scope).getDeviceAsset(ctx.params.id, ctx.params.version)
    ),
    'POST /platform/device-assets': (ctx, { kind, title, file }) => platform(ctx, async scope =>
      author(scope).uploadDeviceAsset({
        kind, title, file: new Uint8Array(await file.arrayBuffer())
      })
    ),
    'GET /platform/devices': (ctx, query) => platform(ctx, scope => author(scope).listDevices(query)),
    'POST /platform/devices': (ctx, body) => platform(ctx, scope => author(scope).createDeviceDraft(body)),
    'GET /platform/devices/:id': ctx => platform(ctx, scope => author(scope).getDeviceDraft(ctx.params.id)),
    'PUT /platform/devices/:id': (ctx, body) => platform(ctx, scope =>
      author(scope).updateDeviceDraft(ctx.params.id, body)
    ),
    'POST /platform/devices/:id/publish': (ctx, body) => platform(ctx, scope =>
      author(scope).requestDevicePublication(ctx.params.id, body)
    ),
    'GET /platform/device-publications/:id': ctx => platform(ctx, scope =>
      author(scope).getDevicePublication(ctx.params.id)
    ),
    'GET /platform/courses': (ctx, query) => platform(ctx, scope => author(scope).listCourseDrafts(query)),
    'POST /platform/courses': (ctx, body) => platform(ctx, scope => author(scope).createCourseDraft(body)),
    'GET /platform/courses/:id': ctx => platform(ctx, scope => author(scope).getCourseDraft(ctx.params.id)),
    'PUT /platform/courses/:id': (ctx, body) => platform(ctx, scope =>
      author(scope).updateCourseDraft(ctx.params.id, body)
    ),
    'POST /platform/courses/:id/publish': (ctx, body) => platform(ctx, scope =>
      author(scope).publishCourse(ctx.params.id, body)
    ),
    'GET /devices': (ctx, query) => school(ctx, scope =>
      schoolResources(scope, runtime, ctx).catalog.listPublishedDevices(query)
    ),
    'GET /courses': (ctx, query) => school(ctx, scope =>
      schoolResources(scope, runtime, ctx).catalog.listCourses(query)
    ),
    'GET /courses/:id': (ctx, { version }) => school(ctx, scope =>
      schoolResources(scope, runtime, ctx).catalog.loadEdition(ctx.params.id, version)
    ),
    'GET /assets/:id/versions/:version': ctx => school(ctx, scope =>
      schoolResources(scope, runtime, ctx).catalog.getAssetVersion(ctx.params.id, ctx.params.version)
    )
  } satisfies Partial<ApiHandlers>
}
