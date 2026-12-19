import type {
  AssetEntry,
  AssetRef,
  CourseEdition,
  DeviceDefinition,
  EntitlementSet,
  Id,
  ProductId,
} from '@edu/contracts'
import type { ActorContext, ProjectsDb } from './types'

export interface AccessCheck {
  allowed: boolean
  accessUntil: string | null
  missingProducts: ProductId[]
  missingCourses: Id[]
  missingServices: string[]
}

export interface ProjectsIdentityPort {
  requireClassManagement(classId: Id): Promise<void>
}

export interface ProjectsEntitlementsPort {
  checkAccess(required: EntitlementSet): Promise<AccessCheck>
}

export interface ProjectsCatalogPort {
  loadEdition(courseId: Id, version: string): Promise<CourseEdition>
  resolveAssets(refs: AssetRef[]): Promise<AssetEntry[]>
  resolveDeviceDefinitions(refs: AssetRef[]): Promise<DeviceDefinition[]>
}

export interface ProjectsStoragePort {
  putObject(input: {
    readonly key: string
    readonly body: Uint8Array
    readonly contentType: string
    readonly contentDisposition: string
  }): Promise<{ readonly key: string; readonly digest: string }>
  createDownloadUrl(key: string, expiresInSeconds: number): Promise<string>
}

export interface ProjectsPorts {
  identity: ProjectsIdentityPort
  entitlements: ProjectsEntitlementsPort
  catalog: ProjectsCatalogPort
  storage: ProjectsStoragePort
  now?: () => Date
}

export type { ActorContext, ProjectsDb }
