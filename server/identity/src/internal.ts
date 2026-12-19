import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Id } from '@edu/contracts';
import type { IdentitySqlClient } from './db';

export async function setTenantContext(db: IdentitySqlClient, tenantId: Id): Promise<void> {
  await db.query(`SELECT set_config('lab.tenant_id', $1, true)`, [tenantId]);
}

export function newId(): Id {
  return randomUUID();
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function createSessionToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashSessionToken(token) };
}

export function requireRow<Row>(rows: Row[], description: string): Row {
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`Expected ${description} row`);
  }
  return row;
}

export function isUniqueViolationOn(error: unknown, constraint: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const databaseError = error as { code?: unknown; constraint?: unknown };
  return databaseError.code === '23505' && databaseError.constraint === constraint;
}
