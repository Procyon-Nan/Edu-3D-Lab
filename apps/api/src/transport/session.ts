export type SessionScope = 'platform' | 'school'

export const PLATFORM_SESSION_COOKIE = 'edu_platform_session'
export const SCHOOL_SESSION_COOKIE = 'edu_school_session'

export function sessionCookieName(scope: SessionScope): string {
  return scope === 'platform' ? PLATFORM_SESSION_COOKIE : SCHOOL_SESSION_COOKIE
}

export function readCookie(header: string | undefined, name: string): string {
  if (header === undefined) return ''
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() !== name) continue
    const raw = part.slice(separator + 1).trim()
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  return ''
}

export function serializeSessionCookie(name: string, token: string, secure: boolean): string {
  return serializeCookie(name, encodeURIComponent(token), secure, false)
}

export function serializeClearedSessionCookie(name: string, secure: boolean): string {
  return serializeCookie(name, '', secure, true)
}

function serializeCookie(name: string, value: string, secure: boolean, clear: boolean): string {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax']
  if (clear) {
    parts.push('Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT')
  }
  if (secure) {
    parts.push('Secure')
  }
  return parts.join('; ')
}
