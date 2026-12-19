import { PRODUCT_IDS } from '@edu/contracts'
import type { AssetRef, EntitlementSet, Id, ProductId } from '@edu/contracts'
import { missingEntitlementError } from './errors'
import type {
  ActorContext,
  CatalogAccessCheck,
  CatalogAccessChecker,
  CatalogQueryable,
} from './types'

function requirementKey(required: EntitlementSet): string {
  return JSON.stringify([
    [...new Set(required.products)].sort(),
    [...new Set(required.courses)].sort(),
    [...new Set(required.services)].sort(),
  ])
}

function mergeMissing(
  checks: readonly CatalogAccessCheck[],
  extra: { missingProducts?: readonly ProductId[]; missingCourses?: readonly Id[] } = {},
): CatalogAccessCheck {
  const products = new Set<ProductId>(extra.missingProducts ?? [])
  const courses = new Set<Id>(extra.missingCourses ?? [])
  const services = new Set<string>()
  for (const check of checks) {
    for (const item of check.missingProducts) products.add(item)
    for (const item of check.missingCourses) courses.add(item)
    for (const item of check.missingServices) services.add(item)
  }
  return {
    allowed: false,
    accessUntil: null,
    missingProducts: [...products],
    missingCourses: [...courses],
    missingServices: [...services],
  }
}

export class AccessEvaluator {
  readonly #db: CatalogQueryable
  readonly #checker: CatalogAccessChecker
  readonly #cache = new Map<string, CatalogAccessCheck>()

  constructor(db: CatalogQueryable, checker: CatalogAccessChecker) {
    this.#db = db
    this.#checker = checker
  }

  async check(actor: ActorContext, required: EntitlementSet): Promise<CatalogAccessCheck> {
    const key = requirementKey(required)
    const cached = this.#cache.get(key)
    if (cached !== undefined) return cached
    const result = await this.#checker(actor, required, this.#db)
    const normalized: CatalogAccessCheck = {
      allowed: result.allowed,
      accessUntil: result.accessUntil,
      missingProducts: [...result.missingProducts],
      missingCourses: [...result.missingCourses],
      missingServices: [...result.missingServices],
    }
    this.#cache.set(key, normalized)
    return normalized
  }

  async require(actor: ActorContext, required: EntitlementSet): Promise<CatalogAccessCheck> {
    const result = await this.check(actor, required)
    if (!result.allowed) {
      throw missingEntitlementError(result)
    }
    return result
  }

  async requireCourse(actor: ActorContext, courseId: Id): Promise<CatalogAccessCheck> {
    return this.require(actor, { products: [], courses: [courseId], services: [] })
  }

  async anyProduct(actor: ActorContext): Promise<CatalogAccessCheck | null> {
    for (const product of PRODUCT_IDS) {
      const result = await this.check(actor, { products: [product], courses: [], services: [] })
      if (result.allowed) return result
    }
    return null
  }

  async allowedCourses(actor: ActorContext, courseIds: readonly Id[]): Promise<Set<Id>> {
    const allowed = new Set<Id>()
    for (const courseId of [...new Set(courseIds)].sort()) {
      const result = await this.check(actor, { products: [], courses: [courseId], services: [] })
      if (result.allowed) allowed.add(courseId)
    }
    return allowed
  }

  async courseIdsForAsset(assetId: Id, version: string): Promise<Id[]> {
    const result = await this.#db.query<{ course_id: Id }>(
      `SELECT DISTINCT course_id
       FROM lab_course_edition_asset
       WHERE asset_id = $1 AND asset_version = $2
       ORDER BY course_id`,
      [assetId, version],
    )
    return result.rows.map((row) => row.course_id)
  }

  async assetAccess(actor: ActorContext, ref: AssetRef): Promise<CatalogAccessCheck> {
    const courseEdition = await this.#db.query<{ course_id: Id }>(
      `SELECT course_id
       FROM lab_course_edition
       WHERE course_id = $1 AND version = $2`,
      [ref.assetId, ref.version],
    )
    if (courseEdition.rows.length > 0) {
      return this.requireCourse(actor, ref.assetId)
    }

    const referencingCourses = await this.courseIdsForAsset(ref.assetId, ref.version)
    const failedChecks: CatalogAccessCheck[] = []
    for (const courseId of referencingCourses) {
      const result = await this.check(actor, {
        products: [],
        courses: [courseId],
        services: [],
      })
      if (result.allowed) return result
      failedChecks.push(result)
    }
    for (const product of PRODUCT_IDS) {
      const result = await this.check(actor, {
        products: [product],
        courses: [],
        services: [],
      })
      if (result.allowed) return result
      failedChecks.push(result)
    }
    throw missingEntitlementError(
      mergeMissing(failedChecks, {
        missingProducts: PRODUCT_IDS,
        missingCourses: referencingCourses,
      }),
    )
  }
}
