export type IdentityErrorStatus = 401 | 403 | 404 | 409 | 422;

export interface IdentityFieldError {
  field: string;
  message: string;
}

export interface IdentityErrorInit {
  status: IdentityErrorStatus;
  code: string;
  message: string;
  field?: string;
  errors?: IdentityFieldError[];
}

export class IdentityError extends Error {
  readonly status: IdentityErrorStatus;
  readonly code: string;
  readonly field?: string;
  readonly errors?: IdentityFieldError[];

  constructor(init: IdentityErrorInit) {
    super(init.message);
    this.name = 'IdentityError';
    this.status = init.status;
    this.code = init.code;
    if (init.field !== undefined) this.field = init.field;
    if (init.errors !== undefined) this.errors = init.errors;
  }
}

export function validationError(errors: IdentityFieldError[], message = '参数校验失败'): IdentityError {
  const init: IdentityErrorInit = { status: 422, code: 'VALIDATION_ERROR', message, errors };
  if (errors.length === 1) {
    const first = errors[0];
    if (first !== undefined) init.field = first.field;
  }
  return new IdentityError(init);
}

export function unauthenticated(message = '登录状态无效'): IdentityError {
  return new IdentityError({ status: 401, code: 'UNAUTHENTICATED', message });
}

export function invalidCredentials(): IdentityError {
  return new IdentityError({ status: 401, code: 'INVALID_CREDENTIALS', message: '登录编号或密码无效' });
}

export function forbidden(message = '无权执行此操作'): IdentityError {
  return new IdentityError({ status: 403, code: 'FORBIDDEN', message });
}

export function notFound(message = '目标不存在'): IdentityError {
  return new IdentityError({ status: 404, code: 'NOT_FOUND', message });
}

export function conflict(code: string, message: string): IdentityError {
  return new IdentityError({ status: 409, code, message });
}
