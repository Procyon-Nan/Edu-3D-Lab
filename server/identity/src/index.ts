export { canPublishDevice } from './platform';
export { createIdentityService } from './service';
export { IdentityError } from './errors';
export type {
  IdentityErrorInit,
  IdentityErrorStatus,
  IdentityFieldError,
} from './errors';
export type { IdentitySqlClient, IdentitySqlResult } from './db';
export type {
  ActorContext,
  CreatePlatformAccountInput,
  CreateSchoolAccountInput,
  IdentityService,
  PlatformAccountView,
  PlatformActorContext,
  PlatformRole,
  PlatformSessionResult,
  SchoolSessionResult,
  SchoolSessionView,
  SessionRef,
  UpdatePlatformAccountInput,
} from './types';
