export { createTeaching, requirementsForTemplate, TeachingService } from './service'
export {
  assetVersionMissingError,
  forbiddenError,
  fromContractError,
  idempotencyConflictError,
  missingEntitlementError,
  notFoundError,
  projectNotSubmittedError,
  revisionConflictError,
  TeachingError,
  validationError,
  validationMessage,
} from './errors'
export type { TeachingErrorDetails, ValidationIssue } from './errors'
export { assessmentPlanOf, evaluateGrading } from './grading'
export type { MeasurementResult } from './grading'
export {
  findMetricDefinition,
  validateTemplateAgainstDefinitions,
  validateTemplateForPublish,
} from './metrics'
export { METRIC_CATALOG } from '@edu/contracts'
export type { MetricDefinition, MetricKind, MetricTargetScope, MetricValueType } from '@edu/contracts'
export { setTenantContext } from './db'
export type {
  AccessCheck,
  ActorContext,
  AssignmentProjectBrief,
  AssignmentProjectItem,
  AssignmentListItem,
  AssignmentListPage,
  AssignmentProjectPage,
  GradedProjectRecord,
  OwnerAssignmentProject,
  PublishAssignmentInput,
  TeachingCatalogPort,
  TeachingDb,
  TeachingEntitlementsPort,
  TeachingIdentityPort,
  TeachingOptions,
  TeachingPorts,
  TeachingProjectsPort,
  TeachingQueryResult,
  TemplateCreateInput,
  TemplateDetailView,
  TemplateListView,
  TemplateWriteInput,
} from './types'
