import { Hono } from 'hono';
import { loginSchema } from '@bizops/shared';
import type { AppContextEnv, UserRow } from '../types';
import {
  generateRandomToken,
  hashPassword,
  sha256Hex,
  timingSafeEqualStrings,
  verifyPassword,
} from '../lib/crypto';
import { buildClearSessionCookie, buildSessionCookie } from '../lib/cookies';
import { buildAuditStatement, recordAuditLog } from '../lib/audit';
import { ensureThreeUsersInitialized, SetupConfigError } from '../lib/bootstrap';
import { getClientIp, isEqualAccessEnabled, requireAuth } from '../middleware/auth';

const MAX_IP_ATTEMPTS = 12;
const IP_WINDOW_MS = 15 * 60 * 1000;
const MAX_USER_ATTEMPTS = 5;
const USER_LOCKOUT_MS = 15 * 60 * 1000;

// Precomputed valid-format PBKDF2 dummy hash for constant-time missing-user verification
let dummyHashPromise: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword('DummyConstantTimePassword#2026!');
  }
  return dummyHashPromise;
}

export const authRoutes = new Hono<AppContextEnv>();

authRoutes.post('/bootstrap', async (c) => {
  const setupSecret = c.env.SETUP_SECRET;
  const provided = c.req.header('X-Setup-Secret');
  if (!setupSecret || !provided || !timingSafeEqualStrings(provided, setupSecret)) {
    return c.json({ error: 'Unauthorized setup request' }, 403);
  }

  let forceReset = false;
  try {
    const body = (await c.req.json().catch(() => ({}))) as { forceReset?: boolean };
    forceReset = body.forceReset === true;
  } catch {
    forceReset = false;
  }

  const result = await ensureThreeUsersInitialized(c.env, forceReset);
  return c.json(result);
});

authRoutes.post('/login', async (c) => {
  const ip = getClientIp(c.req.raw);
  const now = new Date();
  const nowIso = now.toISOString();

  // Auto-initialize the 3 predefined accounts from server secrets if DB is empty
  try {
    await ensureThreeUsersInitialized(c.env, false);
  } catch (err) {
    if (err instanceof SetupConfigError) {
      return c.json({ error: err.message, code: 'SETUP_REQUIRED' }, 503);
    }
    throw err;
  }

  const rawBody = await c.req.json().catch(() => null);
  const parsed = loginSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid login credentials', code: 'VALIDATION_ERROR' },
      400,
    );
  }

  const { username, password } = parsed.data;
  const rateKey = `login:ip:${ip}`;

  // Check IP rate limit
  const rateRow = await c.env.DB.prepare(
    'SELECT key, attempts, window_start, blocked_until FROM rate_limits WHERE key = ?1',
  )
    .bind(rateKey)
    .first<{
      key: string;
      attempts: number;
      window_start: string;
      blocked_until: string | null;
    }>();

  if (rateRow?.blocked_until && rateRow.blocked_until > nowIso) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((new Date(rateRow.blocked_until).getTime() - now.getTime()) / 1000),
    );
    await recordAuditLog(c.env.DB, {
      userId: null,
      username,
      action: 'LOGIN_RATE_LIMITED',
      entityType: 'auth',
      details: { ip, retryAfterSec },
      ipAddress: ip,
    });
    c.header('Retry-After', String(retryAfterSec));
    return c.json(
      { error: `Too many login attempts. Try again in ${Math.ceil(retryAfterSec / 60)} minute(s).` },
      429,
    );
  }

  const user = await c.env.DB.prepare('SELECT * FROM users WHERE username = ?1 COLLATE NOCASE')
    .bind(username)
    .first<UserRow>();

  if (!user) {
    const dummy = await getDummyHash();
    await verifyPassword(password, dummy);

    const windowExpired =
      !rateRow || now.getTime() - new Date(rateRow.window_start).getTime() > IP_WINDOW_MS;
    const nextAttempts = windowExpired ? 1 : rateRow.attempts + 1;
    const nextWindowStart = windowExpired ? nowIso : rateRow.window_start;
    const blockedUntil =
      nextAttempts >= MAX_IP_ATTEMPTS ? new Date(now.getTime() + IP_WINDOW_MS).toISOString() : null;

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO rate_limits (key, attempts, window_start, blocked_until, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(key) DO UPDATE SET
           attempts = excluded.attempts,
           window_start = excluded.window_start,
           blocked_until = excluded.blocked_until,
           updated_at = excluded.updated_at`,
      ).bind(rateKey, nextAttempts, nextWindowStart, blockedUntil, nowIso),
      buildAuditStatement(c.env.DB, {
        userId: null,
        username,
        action: 'LOGIN_FAILED',
        entityType: 'auth',
        details: { reason: 'unknown_username' },
        ipAddress: ip,
      }),
    ]);

    return c.json({ error: 'Invalid username or password' }, 401);
  }

  if (user.is_active !== 1) {
    await recordAuditLog(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'LOGIN_FAILED',
      entityType: 'auth',
      entityId: user.id,
      details: { reason: 'account_disabled' },
      ipAddress: ip,
    });
    return c.json({ error: 'Account is disabled. Contact the business owner.' }, 403);
  }

  if (user.locked_until && user.locked_until > nowIso) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((new Date(user.locked_until).getTime() - now.getTime()) / 1000),
    );
    await recordAuditLog(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'LOGIN_LOCKED',
      entityType: 'auth',
      entityId: user.id,
      details: { retryAfterSec },
      ipAddress: ip,
    });
    c.header('Retry-After', String(retryAfterSec));
    return c.json(
      {
        error: `Account temporarily locked due to repeated failed attempts. Try again in ${Math.ceil(retryAfterSec / 60)} minute(s).`,
      },
      423,
    );
  }

  const validPassword = await verifyPassword(password, user.password_hash);

  if (!validPassword) {
    const nextUserFailures = user.failed_login_attempts + 1;
    const lockUntil =
      nextUserFailures >= MAX_USER_ATTEMPTS
        ? new Date(now.getTime() + USER_LOCKOUT_MS).toISOString()
        : null;

    const windowExpired =
      !rateRow || now.getTime() - new Date(rateRow.window_start).getTime() > IP_WINDOW_MS;
    const nextIpAttempts = windowExpired ? 1 : rateRow.attempts + 1;
    const nextWindowStart = windowExpired ? nowIso : rateRow.window_start;
    const ipBlockedUntil =
      nextIpAttempts >= MAX_IP_ATTEMPTS ? new Date(now.getTime() + IP_WINDOW_MS).toISOString() : null;

    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE users
         SET failed_login_attempts = ?1, locked_until = ?2, updated_at = ?3
         WHERE id = ?4`,
      ).bind(nextUserFailures, lockUntil, nowIso, user.id),
      c.env.DB.prepare(
        `INSERT INTO rate_limits (key, attempts, window_start, blocked_until, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(key) DO UPDATE SET
           attempts = excluded.attempts,
           window_start = excluded.window_start,
           blocked_until = excluded.blocked_until,
           updated_at = excluded.updated_at`,
      ).bind(rateKey, nextIpAttempts, nextWindowStart, ipBlockedUntil, nowIso),
      buildAuditStatement(c.env.DB, {
        userId: user.id,
        username: user.username,
        action: lockUntil ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
        entityType: 'auth',
        entityId: user.id,
        details: {
          reason: 'invalid_password',
          failedAttempts: nextUserFailures,
          lockedUntil: lockUntil,
        },
        ipAddress: ip,
      }),
    ]);

    if (lockUntil) {
      return c.json(
        { error: 'Too many failed login attempts. Account locked for 15 minutes.' },
        423,
      );
    }

    return c.json({ error: 'Invalid username or password' }, 401);
  }

  // Successful authentication
  const ttlHours = Math.min(72, Math.max(1, Number(c.env.SESSION_TTL_HOURS ?? '12') || 12));
  const ttlSeconds = ttlHours * 3600;
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();

  const rawSessionToken = generateRandomToken(32);
  const sessionHash = await sha256Hex(rawSessionToken);
  const csrfToken = generateRandomToken(24);
  const userAgent = (c.req.header('User-Agent') ?? '').slice(0, 250);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO sessions (id, user_id, csrf_token, ip_address, user_agent, expires_at, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    ).bind(sessionHash, user.id, csrfToken, ip, userAgent, expiresAt, nowIso),
    c.env.DB.prepare(
      `UPDATE users
       SET failed_login_attempts = 0, locked_until = NULL, last_login_at = ?1, updated_at = ?1
       WHERE id = ?2`,
    ).bind(nowIso, user.id),
    c.env.DB.prepare('DELETE FROM rate_limits WHERE key = ?1').bind(rateKey),
    c.env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?1 OR revoked_at IS NOT NULL').bind(
      nowIso,
    ),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'LOGIN_SUCCESS',
      entityType: 'auth',
      entityId: user.id,
      details: { role: user.role },
      ipAddress: ip,
    }),
  ]);

  const equalAccessMode = await isEqualAccessEnabled(c.env.DB);
  const effectiveRole = equalAccessMode ? 'owner' : user.role;

  c.header('Set-Cookie', buildSessionCookie(rawSessionToken, ttlSeconds, c.req.url, c.env));
  return c.json({
    user: {
      id: user.id,
      username: user.username,
      display_name: user.display_name,
      role: effectiveRole,
      account_role: user.role,
      equal_access_mode: equalAccessMode,
      is_active: true,
      last_login_at: nowIso,
    },
    csrfToken,
    expiresAt,
  });
});

authRoutes.post('/logout', requireAuth, async (c) => {
  const user = c.get('user');
  const sessionId = c.get('sessionId');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();

  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE sessions SET revoked_at = ?1 WHERE id = ?2').bind(nowIso, sessionId),
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'LOGOUT',
      entityType: 'auth',
      entityId: user.id,
      ipAddress: ip,
    }),
  ]);

  c.header('Set-Cookie', buildClearSessionCookie(c.req.url, c.env));
  return c.json({ ok: true });
});

authRoutes.get('/me', requireAuth, (c) => {
  return c.json({
    user: c.get('user'),
    csrfToken: c.get('csrfToken'),
  });
});
