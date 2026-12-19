import { PRODUCT_IDS } from '@edu/contracts'
import type { EntitlementSet, GrantItem, ProductId } from '@edu/contracts'

export { PRODUCT_IDS }

export const COURSE_IDS: readonly string[] = ['course-line-follower']

export const SERVICE_IDS: readonly string[] = ['ai-review']

export interface EntitlementsCatalog {
  readonly products: readonly ProductId[]
  readonly courses: readonly string[]
  readonly services: readonly string[]
  readonly bundles: Readonly<Record<string, EntitlementSet>>
}

const PRODUCT_ORDER = new Map(PRODUCT_IDS.map((id, index) => [id, index]))

function compareProducts(left: ProductId, right: ProductId): number {
  const leftIndex = PRODUCT_ORDER.get(left) ?? PRODUCT_IDS.length
  const rightIndex = PRODUCT_ORDER.get(right) ?? PRODUCT_IDS.length
  if (leftIndex !== rightIndex) {
    return leftIndex - rightIndex
  }
  return left.localeCompare(right)
}

export function normalizeEntitlementSet(input: EntitlementSet): EntitlementSet {
  const products = [...new Set(input.products)].sort(compareProducts)
  const courses = [...new Set(input.courses)].sort()
  const services = [...new Set(input.services)].sort()
  return { products, courses, services }
}

export const BUNDLE_CATALOG: Readonly<Record<string, EntitlementSet>> = {
  'robot-training': normalizeEntitlementSet({
    products: ['robot-lab', 'esp32-lab', 'microblocks-lab', 'circuit-lab'],
    courses: ['course-line-follower'],
    services: [],
  }),
}

export const DEFAULT_CATALOG: EntitlementsCatalog = {
  products: PRODUCT_IDS,
  courses: COURSE_IDS,
  services: SERVICE_IDS,
  bundles: BUNDLE_CATALOG,
}

export function resolveGrantItem(
  item: GrantItem,
  catalog: EntitlementsCatalog = DEFAULT_CATALOG,
): EntitlementSet | null {
  if (item.kind === 'product') {
    if (!catalog.products.includes(item.id)) {
      return null
    }
    return normalizeEntitlementSet({ products: [item.id], courses: [], services: [] })
  }
  if (item.kind === 'course') {
    if (!catalog.courses.includes(item.id)) {
      return null
    }
    return normalizeEntitlementSet({ products: [], courses: [item.id], services: [] })
  }
  if (item.kind === 'service') {
    if (!catalog.services.includes(item.id)) {
      return null
    }
    return normalizeEntitlementSet({ products: [], courses: [], services: [item.id] })
  }
  if (!Object.hasOwn(catalog.bundles, item.id)) {
    return null
  }
  return normalizeEntitlementSet(catalog.bundles[item.id])
}
