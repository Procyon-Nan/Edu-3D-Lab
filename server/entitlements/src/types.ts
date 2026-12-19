import type { EntitlementSet, Id, ProductId } from '@edu/contracts'

export interface PlatformActorContext {
  platformAccountId: Id
  roles: readonly string[]
  requestId: Id
}

export interface ActorContext {
  tenantId: Id
  accountId: Id
  memberId: Id
  roles: readonly string[]
  requestId: Id
}

export type Requirements = EntitlementSet

export interface AccessResult {
  allowed: boolean
  accessUntil: string | null
  missingProducts: ProductId[]
  missingCourses: Id[]
  missingServices: string[]
}

export interface EntitlementsQueryResult {
  rows: readonly unknown[]
}

export interface EntitlementsDb {
  query(text: string, values?: unknown[]): Promise<EntitlementsQueryResult>
}
