import { PLATFORM_ROLES, SCHOOL_ROLES } from '@edu/contracts';
import type { SchoolRole } from '@edu/contracts';
import type { IdentityFieldError } from './errors';
import type { PlatformRole } from './types';

export function requireNonEmptyString(value: unknown, field: string, errors: IdentityFieldError[]): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    errors.push({ field, message: '不能为空' });
    return null;
  }
  return value;
}

export function readOptionalString(value: unknown, field: string, errors: IdentityFieldError[]): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    errors.push({ field, message: '必须为字符串' });
    return undefined;
  }
  return value;
}

export function requireBoolean(value: unknown, field: string, errors: IdentityFieldError[]): boolean | null {
  if (typeof value !== 'boolean') {
    errors.push({ field, message: '必须为布尔值' });
    return null;
  }
  return value;
}

export function readSchoolRoles(value: unknown, field: string, errors: IdentityFieldError[]): SchoolRole[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({ field, message: '至少选择一个角色' });
    return null;
  }
  const roles: SchoolRole[] = [];
  let valid = true;
  value.forEach((item, index) => {
    if (typeof item !== 'string' || !(SCHOOL_ROLES as readonly string[]).includes(item)) {
      errors.push({ field: `${field}[${index}]`, message: '角色无效' });
      valid = false;
      return;
    }
    const role = item as SchoolRole;
    if (!roles.includes(role)) roles.push(role);
  });
  return valid ? roles : null;
}

export function readPlatformRoles(value: unknown, field: string, errors: IdentityFieldError[]): PlatformRole[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({ field, message: '至少选择一个角色' });
    return null;
  }
  const roles: PlatformRole[] = [];
  let valid = true;
  value.forEach((item, index) => {
    if (typeof item !== 'string' || !(PLATFORM_ROLES as readonly string[]).includes(item)) {
      errors.push({ field: `${field}[${index}]`, message: '角色无效' });
      valid = false;
      return;
    }
    const role = item as PlatformRole;
    if (!roles.includes(role)) roles.push(role);
  });
  return valid ? roles : null;
}
