export {
  BUNDLE_CATALOG,
  COURSE_IDS,
  DEFAULT_CATALOG,
  PRODUCT_IDS,
  SERVICE_IDS,
  normalizeEntitlementSet,
  resolveGrantItem,
} from './bundles'
export type { EntitlementsCatalog } from './bundles'
export { computeAccess, loadAccessIntervals } from './access'
export type { AccessInterval } from './access'
export { EntitlementsError, validationError, forbiddenError, unauthenticatedError } from './errors'
export type { ValidationIssue, EntitlementsErrorDetails } from './errors'
export { EntitlementsService, createEntitlements } from './service'
export type {
  EntitlementsOptions,
  PlatformEntitlements,
  SchoolActorEntitlements,
} from './service'
export type {
  AccessResult,
  ActorContext,
  EntitlementsDb,
  EntitlementsQueryResult,
  PlatformActorContext,
  Requirements,
} from './types'
