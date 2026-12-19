import type { Id } from '@edu/contracts'

export interface ActorContext {
  tenantId: Id
  accountId: Id
  memberId: Id
  roles: readonly string[]
  requestId: Id
}

export interface ProjectsQueryResult {
  rows: readonly unknown[]
  rowCount?: number | null
}

export interface ProjectsDb {
  query(text: string, params?: unknown[]): Promise<ProjectsQueryResult>
}
