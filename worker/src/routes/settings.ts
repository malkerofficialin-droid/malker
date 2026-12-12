import { Hono } from 'hono';
import { businessSettingsSchema, updateUserCredentialsSchema } from '@bizops/shared';
import type { AppContextEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { hashPassword } from '../lib/crypto';
import { buildAuditStatement } from '../lib/audit';
import { parsePositiveIntId } from '../lib/validation';

export const settingsRoutes = new Hono<AppContextEnv>();

settingsRoutes.use('*', requireAuth);

settingsRoutes.get('/invoice-defaults', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT key, value FROM app_settings
     WHERE key IN ('business_name', 'default_tax_rate_bps', 'invoice_prefix', 'allow_admin_negative_stock')`,
  ).all<{ key: string; value: string }>();

  const map: Record<string, string> = {};
  for (const r of results) map[r.key] = r.value;

  return c.json({
    business_name: map.business_name ?? 'BizOps Enterprise',
    default_tax_rate_bps: Number(map.default_tax_rate_bps ?? '0') || 0,
    invoice_prefix: map.invoice_prefix ?? 'INV',
    allow_admin_negative_stock: map.allow_admin_negative_stock === '1',
  });
});

settingsRoutes.get('/', requireRole('owner'), async (c) => {
  const [settingsRes, usersRes] = await Promise.all([
    c.env.DB.prepare('SELECT key, value FROM app_settings').all<{ key: string; value: string }>(),
    c.env.DB.prepare(
      `SELECT id, username, display_name, role, is_active, failed_login_attempts,
              locked_until, last_login_at, password_updated_at, created_at, updated_at
       FROM users
       ORDER BY id ASC`,
    ).all(),
  ]);

  const settings: Record<string, string> = {};
  for (const r of settingsRes.results) {
    settings[r.key] = r.value;
  }

  return c.json({
    business: {
      business_name: settings.business_name ?? 'BizOps Enterprise',
      business_address: settings.business_address ?? '',
      business_phone: settings.business_phone ?? '',
      business_email: settings.business_email ?? '',
      business_gstin: settings.business_gstin ?? '',
      default_tax_rate_bps: Number(settings.default_tax_rate_bps ?? '0') || 0,
      invoice_prefix: settings.invoice_prefix ?? 'INV',
      allow_admin_negative_stock: settings.allow_admin_negative_stock === '1',
      equal_access_mode: settings.equal_access_mode !== '0',
    },
    users: usersRes.results,
  });
});

settingsRoutes.put('/business', requireRole('owner'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = businessSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid settings' }, 400);
  }

  const user = c.get('user');
  const ip = c.get('clientIp');
  const nowIso = new Date().toISOString();
  const d = parsed.data;

  const entries: Array<[string, string]> = [
    ['business_name', d.business_name],
    ['business_address', d.business_address],
    ['business_phone', d.business_phone],
    ['business_email', d.business_email],
    ['business_gstin', d.business_gstin],
    ['default_tax_rate_bps', String(d.default_tax_rate_bps)],
    ['invoice_prefix', d.invoice_prefix.toUpperCase()],
    ['allow_admin_negative_stock', d.allow_admin_negative_stock ? '1' : '0'],
    ['equal_access_mode', d.equal_access_mode ? '1' : '0'],
  ];

  const stmts: D1PreparedStatement[] = entries.map(([k, v]) =>
    c.env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_by, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
    ).bind(k, v, user.id, nowIso),
  );

  stmts.push(
    buildAuditStatement(c.env.DB, {
      userId: user.id,
      username: user.username,
      action: 'BUSINESS_SETTINGS_UPDATED',
      entityType: 'app_settings',
      details: {
        business_name: d.business_name,
        default_tax_rate_bps: d.default_tax_rate_bps,
        invoice_prefix: d.invoice_prefix.toUpperCase(),
        allow_admin_negative_stock: d.allow_admin_negative_stock,
        equal_access_mode: d.equal_access_mode,
      },
      ipAddress: ip,
    }),
  );

  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

settingsRoutes.put('/users/:id', requireRole('owner'), async (c) => {
  const id = parsePositiveIntId(c.req.param('id'));
  if (!id || ![1, 2, 3].includes(id)) {
    return c.json({ error: 'Invalid predefined account ID (must be 1, 2, or 3)' }, 400);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = updateUserCredentialsSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid user update' }, 400);
  }

  const currentAdmin = c.get('user');
  const ip = c.get('clientIp');
  const d = parsed.data;
  const nowIso = new Date().toISOString();

  const target = await c.env.DB.prepare(
    'SELECT id, username, display_name, role, is_active, password_hash, password_updated_at, failed_login_attempts, locked_until FROM users WHERE id = ?1',
  )
    .bind(id)
    .first<{
      id: number;
      username: string;
      display_name: string;
      role: string;
      is_active: number;
      password_hash: string;
      password_updated_at: string;
      failed_login_attempts: number;
      locked_until: string | null;
    }>();

  if (!target) return c.json({ error: 'User account not found' }, 404);

  if ((target.id === currentAdmin.id || target.role === 'owner') && d.is_active === false) {
    return c.json({ error: 'You cannot deactivate the primary Owner account or yourself' }, 400);
  }

  let newPasswordHash = target.password_hash;
  let passwordUpdatedAt = target.password_updated_at;
  let revokeSessions = false;

  if (d.new_password) {
    newPasswordHash = await hashPassword(d.new_password);
    passwordUpdatedAt = nowIso;
    revokeSessions = true;
  }

  if (d.is_active === false) {
    revokeSessions = true;
  }

  const nextUsername = d.username ?? target.username;
  const nextDisplayName = d.display_name ?? target.display_name;
  const nextActive = d.is_active !== undefined ? (d.is_active ? 1 : 0) : target.is_active;
  const nextFailures = d.unlock_account ? 0 : target.failed_login_attempts;
  const nextLockedUntil = d.unlock_account ? null : target.locked_until;

  try {
    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `UPDATE users
         SET username = ?1,
             display_name = ?2,
             is_active = ?3,
             password_hash = ?4,
             password_updated_at = ?5,
             failed_login_attempts = ?6,
             locked_until = ?7,
             updated_at = ?8
         WHERE id = ?9`,
      ).bind(
        nextUsername,
        nextDisplayName,
        nextActive,
        newPasswordHash,
        passwordUpdatedAt,
        nextFailures,
        nextLockedUntil,
        nowIso,
        id,
      ),
    ];

    if (revokeSessions) {
      stmts.push(
        c.env.DB.prepare(
          'UPDATE sessions SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL',
        ).bind(nowIso, id),
      );
    }

    stmts.push(
      buildAuditStatement(c.env.DB, {
        userId: currentAdmin.id,
        username: currentAdmin.username,
        action: 'USER_CREDENTIALS_UPDATED',
        entityType: 'user',
        entityId: id,
        details: {
          target_role: target.role,
          username_changed: nextUsername !== target.username,
          password_changed: Boolean(d.new_password),
          unlocked: Boolean(d.unlock_account),
          is_active: nextActive === 1,
        },
        ipAddress: ip,
      }),
    );

    await c.env.DB.batch(stmts);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'Username is already taken by another account' }, 409);
    }
    throw err;
  }

  const updated = await c.env.DB.prepare(
    `SELECT id, username, display_name, role, is_active, failed_login_attempts,
            locked_until, last_login_at, password_updated_at, created_at, updated_at
     FROM users WHERE id = ?1`,
  )
    .bind(id)
    .first();

  return c.json({ user: updated });
});
