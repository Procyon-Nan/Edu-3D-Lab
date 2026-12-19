export {
  CatalogError,
  unauthenticatedError,
  forbiddenError,
  notFoundError,
  validationError,
  revisionConflictError,
  idempotencyConflictError,
  assetVersionMissingError,
  dependencyCycleError,
  dependencyConflictError,
  assetObjectUnreadableError,
  assetContentUnavailableError,
  missingEntitlementError,
} from './errors'
export type { CatalogErrorDetails, ValidationIssue } from './errors'

export { createCatalog } from './service'
export { listPublishedCourseIds } from './editions/courses'

export {
  importOfficialAssets,
} from './import/builtin'
export type { OfficialAssetImportOptions } from './import/builtin'

export {
  publishDeviceVersion,
  listPendingDevicePublicationJobs,
  markDevicePublicationJobSent,
} from './assets/devices'

export { AccessEvaluator } from './access'
export { nextVersion, resolveAssetGraph } from './assets/store'
export type { AssetRecord, ResolvedAssetGraph } from './assets/store'
export { contentDigest, sha256Hex, stableStringify } from './digest'

export {
  normalizeText,
  tokenizeQuery,
  tokenizeText,
} from './knowledge/tokenize'
export type { QueryToken, QueryTokenKind } from './knowledge/tokenize'
export { SEARCH_RESULT_LIMIT } from './knowledge/search'
export { DOWNLOAD_URL_TTL_SECONDS } from './delivery/assets'

export type {
  ActorContext,
  CatalogAccessCheck,
  CatalogAccessChecker,
  CatalogActor,
  CatalogAssetDelivery,
  CatalogBoundSession,
  CatalogCourseDraftView,
  CatalogCourseSummary,
  CatalogDeviceAssetDelivery,
  CatalogDeviceListEntry,
  CatalogDevicePublicationInput,
  CatalogDeviceView,
  CatalogPorts,
  CatalogPublishCourseInput,
  CatalogPutObjectInput,
  CatalogQueryResult,
  CatalogQueryable,
  CatalogStorage,
  CatalogStoredObject,
  DevicePublicationJob,
  KnowledgeAssetSource,
  KnowledgeCourseSource,
  KnowledgePassage,
  KnowledgeSearchHit,
  KnowledgeSource,
  OfficialAssetImportInput,
  OfficialAssetImportResult,
  OfficialAssetManifestEntry,
  PlatformActorContext,
  UploadDeviceAssetInput,
} from './types'
