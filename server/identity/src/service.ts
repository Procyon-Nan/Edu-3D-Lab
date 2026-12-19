import { createSchoolAccountOperations } from './accounts';
import { createClassOperations } from './classes';
import type { IdentitySqlClient } from './db';
import { createPlatformOperations } from './platform';
import type { IdentityService } from './types';

export function createIdentityService(db: IdentitySqlClient): IdentityService {
  return {
    ...createPlatformOperations(db),
    ...createSchoolAccountOperations(db),
    ...createClassOperations(db),
  };
}
