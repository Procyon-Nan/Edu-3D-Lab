import type { Page, PageQuery } from '@edu/contracts';
import { validationError } from './errors';

export interface PageWindow {
  cursor: string | null;
  limit: number;
}

const DEFAULT_LIMIT = 50;

export function readPageWindow(query: PageQuery | undefined): PageWindow {
  const source = query ?? {};
  let limit = DEFAULT_LIMIT;
  if (source.limit !== undefined) {
    if (!Number.isInteger(source.limit) || source.limit < 1) {
      throw validationError([{ field: 'limit', message: '每页数量必须为正整数' }]);
    }
    limit = source.limit;
  }
  let cursor: string | null = null;
  if (source.cursor !== undefined) {
    cursor = decodeCursor(source.cursor);
  }
  return { cursor, limit };
}

function decodeCursor(cursor: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw validationError([{ field: 'cursor', message: '分页游标无效' }]);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw validationError([{ field: 'cursor', message: '分页游标无效' }]);
  }
  const key = (parsed as { k?: unknown }).k;
  if (typeof key !== 'string' || key.length === 0) {
    throw validationError([{ field: 'cursor', message: '分页游标无效' }]);
  }
  return key;
}

export function buildPage<T>(items: T[], nextKey: string | null): Page<T> {
  if (nextKey === null) return { items };
  return {
    items,
    nextCursor: Buffer.from(JSON.stringify({ k: nextKey }), 'utf8').toString('base64url'),
  };
}
