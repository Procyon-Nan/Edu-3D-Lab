import type { QueryResultRow } from 'pg'
import type {
  AssetEntry,
  AssetKind,
  AssetRef,
  CourseDraft,
  CourseEdition,
  DeviceAsset,
  DeviceDefinition,
  DeviceDraft,
  DevicePublication,
  DraftWrite,
  EntitlementSet,
  ExperimentDesign,
  Id,
  Page,
  PageQuery,
  PlatformSessionView,
  ProductId,
  ResourceSummary,
  VersionAck,
} from '@edu/contracts'

export interface CatalogQueryResult<Row = Record<string, unknown>> {
  rows: Row[]
  rowCount: number | null
}

export interface CatalogQueryable {
  query<Row extends QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<CatalogQueryResult<Row>>
}

export interface PlatformActorContext extends PlatformSessionView {
  readonly requestId: Id
}

export interface ActorContext {
  readonly tenantId: Id
  readonly accountId: Id
  readonly memberId: Id
  readonly roles: readonly string[]
  readonly requestId: Id
}

export type CatalogActor = ActorContext | PlatformActorContext

export interface CatalogAccessCheck {
  readonly allowed: boolean
  readonly accessUntil: string | null
  readonly missingProducts: ProductId[]
  readonly missingCourses: Id[]
  readonly missingServices: string[]
}

export type CatalogAccessChecker = (
  actor: ActorContext,
  required: EntitlementSet,
  db: CatalogQueryable,
) => Promise<CatalogAccessCheck>

export interface CatalogPutObjectInput {
  readonly key: string
  readonly body: Uint8Array
  readonly contentType: string
  readonly metadata?: Readonly<Record<string, string>>
}

export interface CatalogStoredObject {
  readonly key: string
  readonly digest: string
  readonly byteLength: number
}

export interface CatalogObjectHead {
  readonly contentLength: number
  readonly contentType?: string
  readonly metadata?: Readonly<Record<string, string>>
}

export interface CatalogStorage {
  putObject(input: CatalogPutObjectInput): Promise<CatalogStoredObject>
  headObject(key: string): Promise<CatalogObjectHead | null>
  createDownloadUrl(key: string, expiresInSeconds: number): Promise<string>
}

export interface CatalogPorts {
  readonly access: CatalogAccessChecker
  readonly storage?: CatalogStorage
  readonly now?: () => Date
}

export interface DevicePublicationJob {
  readonly jobId: Id
  readonly kind: 'device-publication'
}

export interface KnowledgeAssetSource {
  readonly kind: 'asset'
  readonly ref: AssetRef
  readonly portId?: Id
}

export interface KnowledgeCourseSource {
  readonly kind: 'course'
  readonly courseId: Id
  readonly version: string
  readonly chapterId: Id
  readonly stepId?: Id
}

export type KnowledgeSource = KnowledgeAssetSource | KnowledgeCourseSource

export interface KnowledgePassage {
  title: string
  text: string
  source: KnowledgeSource
}

export interface KnowledgeSearchHit extends KnowledgePassage {
  location: { headingPath: string[]; passageId: Id }
}

export interface UploadDeviceAssetInput {
  readonly kind: 'visual'
  readonly title: string
  readonly file: Uint8Array
}

export interface CatalogDeviceListEntry extends ResourceSummary {
  readonly published?: AssetRef
}

export interface CatalogDeviceView extends VersionAck {
  readonly content: DeviceDraft
  readonly published?: AssetRef
}

export interface CatalogCourseDraftView extends VersionAck {
  readonly content: CourseDraft
}

export interface CatalogCourseSummary {
  readonly courseId: Id
  readonly title: string
  readonly version: string
}

export interface CatalogAssetDelivery extends AssetEntry {
  readonly url: string
}

export interface CatalogDeviceAssetDelivery extends DeviceAsset {
  readonly url: string
}

export interface CatalogDevicePublicationInput {
  readonly expectedRevision: number
  readonly requestId: Id
}

export interface CatalogPublishCourseInput {
  readonly expectedRevision: number
  readonly requestId: Id
}

export interface OfficialAssetManifestEntry extends AssetEntry {
  readonly source?: string
  readonly title?: string
  readonly content?: unknown
  readonly objectKey?: string
  readonly contentType?: string
  readonly byteLength?: number
  readonly publisherPlatformAccountId?: Id
  readonly published?: boolean
}

export interface OfficialAssetImportInput {
  readonly manifest: readonly OfficialAssetManifestEntry[]
  readonly definitions?: readonly DeviceDefinition[]
  readonly scenes?: Readonly<Record<string, ExperimentDesign>>
  readonly courseEditions?: readonly CourseEdition[]
  readonly contents?: Readonly<Record<string, unknown>>
  readonly titles?: Readonly<Record<string, string>>
  readonly visualModels?: Readonly<Record<string, { readonly assetId: string }>>
  readonly materials?: readonly { readonly id: string }[]
  readonly displayConfig?: unknown
  readonly libraries?: readonly { readonly assetId: string }[]
  readonly behaviors?: readonly { readonly assetId: string; readonly payload: unknown }[]
  readonly electricals?: readonly { readonly assetId: string; readonly payload: unknown }[]
  readonly mechanicals?: readonly { readonly assetId: string; readonly payload: unknown }[]
  readonly publisherPlatformAccountId?: Id
}

export interface OfficialAssetImportResult {
  readonly assets: number
  readonly courses: number
  readonly documents: number
}

export interface CatalogBoundSession {
  readonly actor: CatalogActor
  resolveAssets(refs: AssetRef[]): Promise<AssetEntry[]>
  loadEdition(courseId: Id, version: string): Promise<CourseEdition>
  lookupDevice(ref: AssetRef, portId?: Id): Promise<KnowledgePassage[]>
  readCourse(
    courseId: Id,
    version: string,
    chapterId: Id,
    stepId?: Id,
  ): Promise<KnowledgePassage[]>
  searchKnowledge(query: string, refs: AssetRef[]): Promise<KnowledgeSearchHit[]>
  listDeviceAssets(
    query: PageQuery & { kind: AssetKind },
  ): Promise<Page<DeviceAsset>>
  getDeviceAsset(assetId: Id, version: string): Promise<CatalogDeviceAssetDelivery>
  uploadDeviceAsset(input: UploadDeviceAssetInput): Promise<DeviceAsset>
  listDevices(page?: PageQuery): Promise<Page<CatalogDeviceListEntry>>
  resolveDeviceDefinitions(refs: AssetRef[]): Promise<DeviceDefinition[]>
  createDeviceDraft(draft: DeviceDraft): Promise<VersionAck>
  getDeviceDraft(deviceId: Id): Promise<CatalogDeviceView>
  updateDeviceDraft(deviceId: Id, write: DraftWrite<DeviceDraft>): Promise<VersionAck>
  requestDevicePublication(
    deviceId: Id,
    input: CatalogDevicePublicationInput,
  ): Promise<{ jobId: Id }>
  getDevicePublication(jobId: Id): Promise<DevicePublication>
  listCourseDrafts(page?: PageQuery): Promise<Page<ResourceSummary>>
  getCourseDraft(courseId: Id): Promise<CatalogCourseDraftView>
  createCourseDraft(draft: CourseDraft): Promise<VersionAck>
  updateCourseDraft(courseId: Id, write: DraftWrite<CourseDraft>): Promise<VersionAck>
  publishCourse(courseId: Id, input: CatalogPublishCourseInput): Promise<CourseEdition>
  listPublishedDevices(page?: PageQuery): Promise<Page<DeviceDefinition>>
  listCourses(page?: PageQuery): Promise<Page<CatalogCourseSummary>>
  getAssetVersion(assetId: Id, version: string): Promise<CatalogAssetDelivery>
}
