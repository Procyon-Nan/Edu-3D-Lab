import type {
  AssetEntry,
  AssetKind,
  AssetRef,
  CourseDraft,
  CourseEdition,
  DeviceAsset,
  DeviceDraft,
  DevicePublication,
  DraftWrite,
  Id,
  Page,
  PageQuery,
  ResourceSummary,
  VersionAck,
} from '@edu/contracts'
import {
  AccessEvaluator,
} from './access'
import {
  createDeviceDraft,
  getDeviceDraft,
  getDevicePublication,
  listDevices,
  listPublishedDevices,
  requestDevicePublication,
  updateDeviceDraft,
} from './assets/devices'
import {
  listDeviceAssets,
  readDeviceAssetDelivery,
  uploadDeviceAsset,
} from './assets/platform-assets'
import { loadAssetRecords, resolveAssetGraph } from './assets/store'
import { parseDeviceDefinitionValue } from './validation'
import { setTenantContext } from './db'
import {
  createCourseDraft,
  getCourseDraft,
  listCourseDrafts,
  listPublishedCourses,
  loadAuthorizedEdition,
  publishCourseEdition,
  updateCourseDraft,
} from './editions/courses'
import {
  getAssetVersionDelivery,
} from './delivery/assets'
import {
  forbiddenError,
  unauthenticatedError,
} from './errors'
import {
  chapterStepPassages,
  lookupDevicePassages,
  searchKnowledgeHits,
} from './knowledge/search'
import type {
  ActorContext,
  CatalogActor,
  CatalogBoundSession,
  CatalogPorts,
  CatalogQueryable,
  PlatformActorContext,
  UploadDeviceAssetInput,
} from './types'

function isPlatformActor(actor: CatalogActor): actor is PlatformActorContext {
  return 'platformAccountId' in actor
}

function requirePlatformActor(actor: CatalogActor): PlatformActorContext {
  if (!isPlatformActor(actor)) {
    throw unauthenticatedError('需要平台会话')
  }
  return actor
}

function requireSchoolActor(actor: CatalogActor): ActorContext {
  if (isPlatformActor(actor)) {
    throw unauthenticatedError('需要院校会话')
  }
  return actor
}

function requirePlatformRole(actor: CatalogActor, role: string): PlatformActorContext {
  const platformActor = requirePlatformActor(actor)
  if (!platformActor.roles.some((item) => item === role)) {
    throw forbiddenError(`缺少平台角色 ${role}`)
  }
  return platformActor
}

export function createCatalog(
  db: CatalogQueryable,
  actor: CatalogActor,
  ports: CatalogPorts,
): CatalogBoundSession {
  const storage = ports.storage
  const now = ports.now ?? (() => new Date())
  const access = new AccessEvaluator(db, ports.access)

  async function resolveAssets(refs: AssetRef[]): Promise<AssetEntry[]> {
    if (isPlatformActor(actor)) {
      const canSeeUnpublished = actor.roles.includes('device-author')
      const canSeePublished = actor.roles.includes('content-author')
      if (!canSeeUnpublished && !canSeePublished) {
        throw forbiddenError('缺少平台资产访问角色')
      }
      const graph = await resolveAssetGraph(db, refs, {
        publishedOnly: !canSeeUnpublished,
      })
      return graph.entries
    }
    await setTenantContext(db, actor.tenantId)
    return (await resolveAssetGraph(db, refs, { publishedOnly: true })).entries
  }

  async function loadEdition(courseId: Id, version: string): Promise<CourseEdition> {
    return loadAuthorizedEdition(db, access, actor, courseId, version)
  }

  async function lookupDevice(ref: AssetRef, portId?: Id) {
    const schoolActor = requireSchoolActor(actor)
    await setTenantContext(db, schoolActor.tenantId)
    return lookupDevicePassages(db, access, schoolActor, ref, portId)
  }

  async function readCourse(
    courseId: Id,
    version: string,
    chapterId: Id,
    stepId?: Id,
  ) {
    const schoolActor = requireSchoolActor(actor)
    await setTenantContext(db, schoolActor.tenantId)
    const edition = await loadAuthorizedEdition(db, access, schoolActor, courseId, version)
    return chapterStepPassages(edition, chapterId, stepId)
  }

  async function searchKnowledge(query: string, refs: AssetRef[]) {
    const schoolActor = requireSchoolActor(actor)
    await setTenantContext(db, schoolActor.tenantId)
    return searchKnowledgeHits(db, access, schoolActor, query, refs)
  }

  async function listDeviceAssetPage(
    query: PageQuery & { kind: AssetKind },
  ): Promise<Page<DeviceAsset>> {
    const platformActor = requirePlatformActor(actor)
    const canSeeAll = platformActor.roles.some((role) => role === 'device-author')
    const canSeePublished = platformActor.roles.some((role) => role === 'content-author')
    if (!canSeeAll && !canSeePublished) {
      throw forbiddenError('缺少平台资产访问角色')
    }
    return listDeviceAssets(db, query, !canSeeAll && canSeePublished)
  }

  async function getDeviceAssetDelivery(assetId: Id, version: string) {
    const platformActor = requirePlatformActor(actor)
    const canSeeAll = platformActor.roles.some((role) => role === 'device-author')
    const canSeePublished = platformActor.roles.some((role) => role === 'content-author')
    if (!canSeeAll && !canSeePublished) {
      throw forbiddenError('缺少平台资产访问角色')
    }
    return readDeviceAssetDelivery(db, storage, assetId, version, !canSeeAll && canSeePublished)
  }

  async function uploadAsset(input: UploadDeviceAssetInput): Promise<DeviceAsset> {
    const platformActor = requirePlatformRole(actor, 'device-author')
    return uploadDeviceAsset(db, storage, platformActor, input)
  }

  async function listDevicePage(page?: PageQuery) {
    requirePlatformRole(actor, 'device-author')
    return listDevices(db, page)
  }

  async function saveDeviceDraftMethod(draft: DeviceDraft): Promise<VersionAck> {
    const platformActor = requirePlatformRole(actor, 'device-author')
    return createDeviceDraft(db, platformActor, draft)
  }

  async function readDeviceDraft(deviceId: Id) {
    requirePlatformRole(actor, 'device-author')
    return getDeviceDraft(db, deviceId)
  }

  async function updateDeviceDraftMethod(
    deviceId: Id,
    write: DraftWrite<DeviceDraft>,
  ): Promise<VersionAck> {
    const platformActor = requirePlatformRole(actor, 'device-author')
    return updateDeviceDraft(db, platformActor, deviceId, write)
  }

  async function requestPublication(
    deviceId: Id,
    input: { expectedRevision: number; requestId: Id },
  ) {
    const platformActor = requirePlatformRole(actor, 'device-author')
    return requestDevicePublication(db, platformActor, deviceId, input)
  }

  async function readDevicePublication(jobId: Id): Promise<DevicePublication> {
    requirePlatformRole(actor, 'device-author')
    return getDevicePublication(db, jobId)
  }

  async function listCourseDraftPage(page?: PageQuery): Promise<Page<ResourceSummary>> {
    requirePlatformRole(actor, 'content-author')
    return listCourseDrafts(db, page)
  }

  async function readCourseDraft(courseId: Id) {
    requirePlatformRole(actor, 'content-author')
    return getCourseDraft(db, courseId)
  }

  async function createCourseDraftMethod(draft: CourseDraft): Promise<VersionAck> {
    const platformActor = requirePlatformRole(actor, 'content-author')
    return createCourseDraft(db, platformActor, draft)
  }

  async function updateCourseDraftMethod(
    courseId: Id,
    write: DraftWrite<CourseDraft>,
  ): Promise<VersionAck> {
    const platformActor = requirePlatformRole(actor, 'content-author')
    return updateCourseDraft(db, platformActor, courseId, write)
  }

  async function publishCourseMethod(
    courseId: Id,
    input: { expectedRevision: number; requestId: Id },
  ): Promise<CourseEdition> {
    const platformActor = requirePlatformRole(actor, 'content-author')
    return publishCourseEdition(db, platformActor, courseId, input, {
      storage,
      now: ports.now,
    })
  }

  return {
    actor,
    resolveAssets,
    loadEdition,
    lookupDevice,
    readCourse,
    searchKnowledge,
    listDeviceAssets: listDeviceAssetPage,
    getDeviceAsset: getDeviceAssetDelivery,
    uploadDeviceAsset: uploadAsset,
    listDevices: listDevicePage,
    async listPublishedDevices(page) {
      const school = requireSchoolActor(actor)
      await setTenantContext(db, school.tenantId)
      if (!await access.anyProduct(school)) throw forbiddenError('院校未开通可用产品')
      return listPublishedDevices(db, page)
    },
    async resolveDeviceDefinitions(refs) {
      const records = await loadAssetRecords(db, refs)
      return [...records.values()]
        .filter(record => record.kind === 'device' && record.publishedAt !== null)
        .map(record => parseDeviceDefinitionValue(record.content))
    },
    createDeviceDraft: saveDeviceDraftMethod,
    getDeviceDraft: readDeviceDraft,
    updateDeviceDraft: updateDeviceDraftMethod,
    requestDevicePublication: requestPublication,
    getDevicePublication: readDevicePublication,
    listCourseDrafts: listCourseDraftPage,
    getCourseDraft: readCourseDraft,
    createCourseDraft: createCourseDraftMethod,
    updateCourseDraft: updateCourseDraftMethod,
    publishCourse: publishCourseMethod,
    listCourses: (page?: PageQuery) => listPublishedCourses(db, access, actor, page),
    getAssetVersion: (assetId: Id, version: string) =>
      getAssetVersionDelivery(db, access, storage, actor, assetId, version, now),
  }
}
