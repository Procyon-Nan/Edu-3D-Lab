import type { PoolClient } from 'pg'
import {
  createIdentityService, type ActorContext, type PlatformActorContext, type IdentityService
} from '@edu/server-identity'
import { EntitlementsService } from '@edu/server-entitlements'
import type { TransactionManager } from '../../platform'
import type { RequestContext } from './http'

export interface Scope {
  db: PoolClient
  identity: IdentityService
  grants: EntitlementsService
}

export type SchoolScope = Scope & { actor: ActorContext }
export type PlatformScope = Scope & { actor: PlatformActorContext }

export function bindServices(db: PoolClient): Scope {
  return { db, identity: createIdentityService(db), grants: new EntitlementsService(db) }
}

export function createRequests(transactions: TransactionManager) {
  function transaction<T>(work: (scope: Scope) => Promise<T>) {
    return transactions.withPlatformContext(db => work(bindServices(db)))
  }

  function school<T>(context: RequestContext, work: (scope: SchoolScope) => Promise<T>) {
    return transaction(async scope => {
      // 身份服务先从会话确定院校，再将租户设置绑定到当前事务。
      const actor = await scope.identity.resolveActor(context)
      return work({ ...scope, actor })
    })
  }

  function platform<T>(context: RequestContext, work: (scope: PlatformScope) => Promise<T>) {
    return transaction(async scope => {
      const actor = await scope.identity.resolvePlatformActor(context)
      return work({ ...scope, actor })
    })
  }

  return { transaction, school, platform }
}

export type Requests = ReturnType<typeof createRequests>
