import type { Env } from '../types';

export const SESSION_COOKIE_NAME = 'bizops_session';

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(value);
      } catch {
        result[key] = value;
      }
    }
  }
  return result;
}

function shouldUseSecureCookie(requestUrl: string, env: Env): boolean {
  if (env.ENVIRONMENT === 'production') return true;
  try {
    return new URL(requestUrl).protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildSessionCookie(
  rawToken: string,
  maxAgeSeconds: number,
  requestUrl: string,
  env: Env,
): string {
  const sameSite = env.COOKIE_SAMESITE ?? 'Lax';
  const secure = shouldUseSecureCookie(requestUrl, env) || sameSite === 'None';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${sameSite}`,
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearSessionCookie(requestUrl: string, env: Env): string {
  const sameSite = env.COOKIE_SAMESITE ?? 'Lax';
  const secure = shouldUseSecureCookie(requestUrl, env) || sameSite === 'None';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    `SameSite=${sameSite}`,
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}
