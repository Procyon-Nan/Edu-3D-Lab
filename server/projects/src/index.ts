export { teachingProjects } from './teaching'
export { createProjects, REPORT_URL_TTL_SECONDS } from './service'
export type { ProjectsService } from './service'
export { computeDesignDigest } from './digest'
export { ProjectsError } from './errors'
export type { ProjectsErrorDetails, ValidationIssue } from './errors'
export type {
  ActorContext,
  ProjectsDb,
  ProjectsQueryResult,
} from './types'
export type {
  AccessCheck,
  ProjectsCatalogPort,
  ProjectsEntitlementsPort,
  ProjectsIdentityPort,
  ProjectsPorts,
  ProjectsStoragePort,
} from './ports'
