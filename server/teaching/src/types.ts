import type {
  ApiRoutes,
  AssetEntry,
  AssetRef,
  AssessmentSummary,
  CourseEdition,
  DeviceDefinition,
  EntitlementSet,
  ExperimentDesign,
  Id,
  Page,
  PageQuery,
  ProductId,
  ProjectRecord,
} from '@edu/contracts'

export interface ActorContext {
  tenantId: Id
  accountId: Id
  memberId: Id
  roles: readonly string[]
  requestId: Id
}

export interface AccessCheck {
  allowed: boolean
  accessUntil: string | null
  missingProducts: ProductId[]
  missingCourses: Id[]
  missingServices: string[]
}

export interface TeachingQueryResult {
  rows: unknown[]
  rowCount: number | null
}

export interface TeachingDb {
  query(text: string, values?: unknown[]): Promise<TeachingQueryResult>
}

export interface TeachingIdentityPort {
  requireClassManagement(classId: Id): Promise<void>
  listManagedClassIds(): Promise<Id[]>
}

export interface TeachingEntitlementsPort {
  checkAccess(required: EntitlementSet): Promise<AccessCheck>
}

export interface TeachingCatalogPort {
  resolveAssets(refs: AssetRef[]): Promise<AssetEntry[]>
  resolveDeviceDefinitions(refs: AssetRef[]): Promise<DeviceDefinition[]>
  loadEdition(courseId: Id, version: string): Promise<CourseEdition>
}

export interface AssignmentProjectBrief {
  projectId: Id
  status: ProjectRecord['status']
  submittedAt?: string
}

export interface AssignmentProjectItem extends AssignmentProjectBrief {
  memberId: Id
}

export interface OwnerAssignmentProject {
  assignmentId: Id
  projectId: Id
}

export interface GradedProjectRecord {
  projectId: Id
  ownerId: Id
  revision: number
  status: ProjectRecord['status']
  assignmentId?: Id
  design: ExperimentDesign
  assessment?: AssessmentSummary
  submittedAt?: string
}

export interface TeachingProjectsPort {
  listAssignmentProjects(
    assignmentId: Id,
    query: PageQuery,
  ): Promise<Page<AssignmentProjectItem>>
  findAssignmentProject(assignmentId: Id, ownerId: Id): Promise<AssignmentProjectBrief | null>
  listOwnerAssignmentProjects(ownerId: Id): Promise<OwnerAssignmentProject[]>
  readProject(projectId: Id): Promise<GradedProjectRecord | null>
}

export interface TeachingPorts {
  identity: TeachingIdentityPort
  entitlements: TeachingEntitlementsPort
  catalog: TeachingCatalogPort
  projects: TeachingProjectsPort
}

export interface TeachingOptions {
  clock?: () => Date
}

export type PublishAssignmentInput = ApiRoutes['POST /templates/:id/publish']['input']
export type AssignmentListPage = ApiRoutes['GET /assignments']['output']
export type AssignmentListItem = AssignmentListPage['items'][number]
export type AssignmentProjectPage = Page<AssignmentProjectItem>
export type TemplateListView = ApiRoutes['GET /templates']['output']
export type TemplateDetailView = ApiRoutes['GET /templates/:id']['output']
export type TemplateWriteInput = ApiRoutes['PUT /templates/:id']['input']
export type TemplateCreateInput = ApiRoutes['POST /templates']['input']
