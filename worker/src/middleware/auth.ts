import { createMiddleware } from 'hono/factory';
import type { Role } from '@bizops/shared';
import type { AppContextEnv } from '../types';
import { parseCookies, SESSION_COOKIE_NAME, buildClearSessionCookie } from '../lib/cookies';
import { sha256Hex, timingSafeEqualStrings } from '../lib/crypto';

export function getClientIp(req: Request): string {
  const cfIp = req.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim().slice(0, 64);
  const xff = req.headers.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim().slice(0, 64);
  return '127.0.0.1';
}

export function getAllowedOrigins(allowedOriginEnv: string | undefined): string[] {
  if (!allowedOriginEnv) return ['http://localhost:5173'];
  return allowedOriginEnv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function isEqualAccessEnabled(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare("SELECT value FROM app_settings WHERE key = 'equal_access_mode'")
    .first<{ value: string }>()
    .catch(() => null);
  return row ? row.value !== '0' : true;
}

export const requireAuth = createMiddleware<AppContextEnv>(async (c, next) => {
  const cookies = parseCookies(c.req.header('Cookie'));
  const rawToken = cookies[SESSION_COOKIE_NAME];

  if (!rawToken || rawToken.length < 16) {
    return c.json({ error: 'Authentication required', code: 'UNAUTHORIZED' }, 401);
  }

  const sessionHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();

  const row = await c.env.DB.prepare(
    `SELECT
       s.id AS session_id,
       s.csrf_token,
       s.expires_at,
       s.revoked_at,
       u.id AS user_id,
       u.username,
       u.display_name,
       u.role,
       u.is_active,
       u.last_login_at
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.id = ?1`,
  )
    .bind(sessionHash)
    .first<{
      session_id: string;
      csrf_token: string;
      expires_at: string;
      revoked_at: string | null;
      user_id: number;
      username: string;
      display_name: string;
      role: Role;
      is_active: number;
      last_login_at: string | null;
    }>();

  if (!row || row.revoked_at !== null || row.expires_at <= nowIso || row.is_active !== 1) {
    c.header('Set-Cookie', buildClearSessionCookie(c.req.url, c.env));
    return c.json({ error: 'Session expired or invalid', code: 'SESSION_EXPIRED' }, 401);
  }

  const method = c.req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const csrfHeader = c.req.header('X-CSRF-Token');
    if (!csrfHeader || !timingSafeEqualStrings(csrfHeader, row.csrf_token)) {
      return c.json({ error: 'Invalid or missing CSRF token', code: 'CSRF_INVALID' }, 403);
    }
  }

  const equalAccessMode = await isEqualAccessEnabled(c.env.DB);
  const effectiveRole: Role = equalAccessMode ? 'owner' : row.role;

  c.set('user', {
    id: row.user_id,
    username: row.username,
    display_name: row.display_name,
    role: effectiveRole,
    account_role: row.role,
    equal_access_mode: equalAccessMode,
    is_active: row.is_active === 1,
    last_login_at: row.last_login_at,
  });
  c.set('sessionId', row.session_id);
  c.set('csrfToken', row.csrf_token);
  c.set('clientIp', getClientIp(c.req.raw));

  await next();
});

export function requireRole(...allowedRoles: Role[]) {
  return createMiddleware<AppContextEnv>(async (c, next) => {
    const user = c.get('user');
    if (!user || !allowedRoles.includes(user.role)) {
      return c.json(
        { error: 'You do not have permission to perform this action', code: 'FORBIDDEN' },
        403,
      );
    }
    await next();
  });
}
