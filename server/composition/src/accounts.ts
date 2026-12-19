import { listPublishedCourseIds } from '@edu/server-catalog'
import { DEFAULT_CATALOG, EntitlementsService } from '@edu/server-entitlements'
import type { PlatformSessionView, SessionView } from '@edu/contracts'
import type { PlatformSessionResult } from '@edu/server-identity'
import type { ApiHandlers, RequestContext } from './http'
import type { Requests, SchoolScope } from './requests'

function startSession(context: RequestContext, result: PlatformSessionResult) {
  context.setSession(result.sessionToken)
  return result.session
}

function platformView({ platformAccountId, roles }: PlatformSessionView) {
  return { platformAccountId, roles }
}

async function schoolView({ actor, grants, identity }: Pick<SchoolScope, 'actor' | 'grants' | 'identity'>): Promise<SessionView> {
  const { products, services } = await grants.getEffectiveEntitlements(actor)
  const profile = await identity.sessionProfile(actor)
  const { accountId, memberId, tenantId, roles } = actor
  return { accountId, memberId, tenantId, roles: [...roles], ...profile, products, services }
}

export function accountHandlers({ transaction, platform, school }: Requests) {
  return {
    'GET /platform/setup': () => transaction(({ identity }) => identity.getPlatformSetup()),
    'POST /platform/setup': async (ctx, body) => startSession(ctx,
      await transaction(({ identity }) => identity.setupPlatformAccount(body))
    ),
    'POST /platform/session': async (ctx, { loginId, password }) => startSession(ctx,
      await transaction(({ identity }) => identity.loginPlatform(loginId, password))
    ),
    'GET /platform/session': ctx => transaction(({ identity }) => identity.getPlatformSession(ctx.token)),
    'DELETE /platform/session': async ctx => {
      await transaction(({ identity }) => identity.logoutPlatform(ctx.token))
      ctx.setSession(null)
    },
    'GET /platform/accounts': (ctx, query) => platform(ctx, async ({ actor, identity }) => {
      const page = await identity.listPlatformAccounts(actor, query)
      return { ...page, items: page.items.map(account => ({
        ...platformView(account), loginId: account.loginId
      })) }
    }),
    'POST /platform/accounts': (ctx, body) => platform(ctx, async ({ actor, identity }) =>
      platformView(await identity.createPlatformAccount(actor, body))
    ),
    'PUT /platform/accounts/:id/roles': (ctx, body) => platform(ctx, async ({ actor, identity }) =>
      platformView(await identity.updatePlatformAccount(actor, ctx.params.id, body))
    ),
    'GET /platform/tenants': (ctx, query) => platform(ctx, ({ actor, identity }) =>
      identity.listTenants(actor, query)
    ),
    'POST /platform/tenants': (ctx, body) => platform(ctx, ({ actor, identity }) =>
      identity.createTenant(actor, body)
    ),
    'GET /platform/tenants/:tenantId/grants': (ctx, query) => platform(ctx, ({ actor, grants }) =>
      grants.listGrants(actor, ctx.params.tenantId, query)
    ),
    'POST /platform/tenants/:tenantId/grants': (ctx, body) => platform(ctx, async ({ actor, db }) => {
      const catalog = { ...DEFAULT_CATALOG, courses: await listPublishedCourseIds(db) }
      return new EntitlementsService(db, { catalog }).openGrants(actor, ctx.params.tenantId, body)
    }),
    'PUT /platform/tenants/:tenantId/grants/:grantId/period': (ctx, body) => platform(ctx, ({ actor, grants }) =>
      grants.updateGrantPeriod(actor, ctx.params.tenantId, ctx.params.grantId, body)
    ),
    'POST /session': async (ctx, { schoolCode, loginId, password }) => {
      const result = await transaction(async ({ identity, grants }) => {
        const { session, sessionToken } = await identity.login(schoolCode, loginId, password)
        const actor = { ...session, requestId: ctx.requestId }
        return { sessionToken, view: await schoolView({ actor, grants, identity }) }
      })
      ctx.setSession(result.sessionToken)
      return result.view
    },
    'GET /session': ctx => school(ctx, schoolView),
    'DELETE /session': async ctx => {
      await transaction(({ identity }) => identity.logoutSchool(ctx.token))
      ctx.setSession(null)
    },
    'GET /entitlements': ctx => school(ctx, ({ actor, grants }) => grants.getSchoolEntitlements(actor)),
    'GET /accounts': (ctx, query) => school(ctx, ({ actor, identity }) => identity.listAccounts(actor, query)),
    'POST /accounts/import': (ctx, body) => school(ctx, ({ actor, identity }) => identity.importAccounts(actor, body)),
    'PUT /accounts/:id': (ctx, body) => school(ctx, ({ actor, identity }) =>
      identity.updateAccount(actor, ctx.params.id, body)
    ),
    'GET /classes/:id/members': (ctx, query) => school(ctx, ({ actor, identity }) =>
      identity.listClassMembers(actor, ctx.params.id, query)
    ),
    'DELETE /classes/:id/teachers/:memberId': ctx => school(ctx, ({ actor, identity }) =>
      identity.revokeTeaching(actor, ctx.params.id, ctx.params.memberId)
    ),
    'GET /classes': (ctx, query) => school(ctx, ({ actor, identity }) => identity.listClasses(actor, query)),
    'POST /classes/import': (ctx, body) => school(ctx, ({ actor, identity }) =>
      identity.importClasses(actor, body)
    )
  } satisfies Partial<ApiHandlers>
}
